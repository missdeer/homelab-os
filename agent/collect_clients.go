package main

import (
	"cmp"
	"net"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"homelab-agent/internal/config"
	"homelab-agent/internal/store"
)

func readStaticDHCPMACs() map[string]string {
	res := make(map[string]string)
	out, err := cmdOutputTimeout(4*time.Second, "uci", "show", "dhcp")
	if err != nil {
		return res
	}
	names := make(map[string]string)
	macs := make(map[string]string)
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSpace(line)
		parts := strings.SplitN(line, "=", 2)
		if len(parts) != 2 {
			continue
		}
		k := parts[0]
		v := strings.Trim(parts[1], `"'`)
		segs := strings.Split(k, ".")
		if len(segs) == 3 {
			sec, opt := segs[1], segs[2]
			if opt == "name" {
				names[sec] = v
			} else if opt == "mac" {
				macs[sec] = strings.ToUpper(v)
			}
		}
	}
	for sec, mac := range macs {
		res[mac] = names[sec]
	}
	return res
}

func (a *Agent) readClients(connsByIP map[string]int) []ClientTelemetry {
	var staticMACs map[string]string
	var leases []byte
	remote := a.cache.gateway.Load()
	if a.life.cfg.GatewaySSH != "" {
		if remote == nil {
			return nil
		}
		leases = []byte(remote.Leases)
	} else {
		staticMACs = readStaticDHCPMACs()
		leases, _ = os.ReadFile("/tmp/dhcp.leases")
	}
	apSnapshot := snapshotAPClients(a)

	byMAC, hasDhcpLease := readDHCPLeases(leases, staticMACs, apSnapshot, connsByIP)
	var neighReachable, neighFailed map[string]bool
	if remote == nil {
		neighReachable, neighFailed = mergeIPv4Neighbors(byMAC, staticMACs, apSnapshot, connsByIP, a.siteConfig())
	} else {
		neighReachable, neighFailed = parseIPv4Neighbors([]byte(remote.Neighbors), byMAC, staticMACs, apSnapshot, connsByIP, a.siteConfig())
		cameras := a.cameraSources()
		for mac, c := range byMAC {
			if !a.siteConfig().IsLANHostIP(net.ParseIP(c.IP)) {
				delete(byMAC, mac)
				continue
			}
			c.Interface, c.Band, c.UplinkNode = remote.LAN, "", ""
			if b := remote.bindings[mac]; b.name != "" {
				c.BindingName = b.name
				c.FixedIP = b.ip == c.IP
				c.CameraStream = c.FixedIP && cameras[c.IP] != ""
			}
		}
	}
	bestByIP := selectBestClientsByIP(byMAC, apSnapshot, hasDhcpLease, neighReachable, neighFailed)

	if remote != nil {
		// Keep associated stations even when the gateway has no reliable address.
		for mac, ap := range apSnapshot {
			if c := byMAC[mac]; ap.Online && (c == nil || bestByIP[c.IP] != mac) {
				byMAC[mac] = &ClientTelemetry{MAC: mac, BindingName: remote.bindings[mac].name, Interface: remote.LAN}
			}
		}
	}
	list, nextIPToName, nextIPToMac, nextMacToIPv4 := buildClientsAndIPv4Maps(a, byMAC, bestByIP, apSnapshot, neighReachable)
	if remote == nil {
		populateRouterLocalIPs(nextIPToName, a.siteConfig().RouterDisplayName())
	} else {
		nextIPToName[remote.System.LanIP] = a.siteConfig().RouterDisplayName()
	}
	applyIPv6NeighborsAndSwap(a, byMAC, nextIPToName, nextIPToMac, nextMacToIPv4)

	sort.Slice(list, func(i, j int) bool {
		if list[i].Online != list[j].Online {
			return list[i].Online
		}
		if list[i].FixedIP != list[j].FixedIP {
			return list[i].FixedIP
		}
		return ipToUint32(list[i].IP) < ipToUint32(list[j].IP)
	})
	return list
}

func snapshotAPClients(a *Agent) map[string]apClientInfo {
	a.wireless.mu.Lock()
	defer a.wireless.mu.Unlock()
	apSnapshot := make(map[string]apClientInfo, len(a.wireless.apClients))
	for k, v := range a.wireless.apClients {
		apSnapshot[k] = v
	}
	return apSnapshot
}

func readDHCPLeases(
	b []byte,
	staticMACs map[string]string,
	apSnapshot map[string]apClientInfo,
	connsByIP map[string]int,
) (map[string]*ClientTelemetry, map[string]bool) {
	byMAC := make(map[string]*ClientTelemetry)
	hasDhcpLease := make(map[string]bool)
	nowUnix := time.Now().Unix()

	for _, line := range strings.Split(string(b), "\n") {
		f := strings.Fields(line)
		if len(f) < 4 {
			continue
		}
		exp, _ := strconv.ParseInt(f[0], 10, 64)
		if exp > 0 && exp < nowUnix {
			continue
		}
		mac := strings.ToUpper(f[1])
		hasDhcpLease[mac] = true
		host := f[3]
		source := "DHCP"
		if host == "*" || host == "" {
			source = ""
			if sn := staticMACs[mac]; sn != "" {
				host = sn
			} else if ap, ok := apSnapshot[mac]; ok && ap.Hostname != "" {
				host = ap.Hostname
			} else {
				host = f[2]
			}
		}
		_, isFixed := staticMACs[mac]
		byMAC[mac] = &ClientTelemetry{
			MAC:        mac,
			IP:         f[2],
			Hostname:   host,
			NameSource: source,
			FixedIP:    isFixed,
			Online:     connsByIP[f[2]] > 0, // Lease alone is identity; live evidence sets Online=true
			Interface:  "br-lan",
			Band:       "wired",
			UplinkNode: "router",
			Conns:      connsByIP[f[2]],
		}
	}
	return byMAC, hasDhcpLease
}

func mergeIPv4Neighbors(
	byMAC map[string]*ClientTelemetry,
	staticMACs map[string]string,
	apSnapshot map[string]apClientInfo,
	connsByIP map[string]int,
	site *config.SiteConfig,
) (map[string]bool, map[string]bool) {
	out, _ := cmdOutputTimeout(3*time.Second, "ip", "-4", "neigh", "show", "dev", "br-lan")
	return parseIPv4Neighbors(out, byMAC, staticMACs, apSnapshot, connsByIP, site)
}

func activeNeighbor(state string) bool {
	return state == "REACHABLE" || state == "DELAY" || state == "PROBE"
}

func parseIPv4Neighbors(out []byte, byMAC map[string]*ClientTelemetry, staticMACs map[string]string, apSnapshot map[string]apClientInfo, connsByIP map[string]int, site *config.SiteConfig) (map[string]bool, map[string]bool) {
	neighReachable := make(map[string]bool)
	neighFailed := make(map[string]bool)
	neighFailedIP := make(map[string]bool)
	leaseless := make(map[string]leaselessNeighbor)
	for _, line := range strings.Split(string(out), "\n") {
		f := strings.Fields(line)
		if len(f) < 2 {
			continue
		}
		ip := f[0]
		var mac string
		for i := 1; i < len(f); i++ {
			if f[i] == "lladdr" && i+1 < len(f) {
				mac = strings.ToUpper(f[i+1])
			}
		}
		state := f[len(f)-1]
		if state == "FAILED" || state == "INCOMPLETE" {
			neighFailedIP[ip] = true
			if mac != "" {
				neighFailed[mac] = true
				if c, ok := byMAC[mac]; ok {
					c.Online = false
				}
			} else {
				for _, c := range byMAC {
					if c.IP == ip {
						c.Online = false
					}
				}
			}
			continue
		}
		if mac == "" {
			continue
		}
		activeReach := activeNeighbor(state)
		if activeReach {
			neighReachable[mac] = true
		}
		if c, ok := byMAC[mac]; ok {
			if activeReach || (c.Conns > 0 && !neighFailedIP[c.IP]) {
				c.Online = true
			}
			c.Conns = connsByIP[c.IP]
		} else if isLANClientIP(ip, site) {
			ap, known := apSnapshot[mac]
			next := leaselessNeighbor{ip: ip, conns: connsByIP[ip], rank: leaselessRank(activeReach, ap.Online, known, connsByIP[ip])}
			if prev := leaseless[mac]; next.rank > 0 && next.betterThan(prev) {
				leaseless[mac] = next
			}
		}
	}
	for mac, n := range leaseless {
		host := n.ip
		_, isFixed := staticMACs[mac]
		if sn := staticMACs[mac]; sn != "" {
			host = sn
		} else if ap, ok := apSnapshot[mac]; ok && ap.Hostname != "" {
			host = ap.Hostname
		}
		byMAC[mac] = &ClientTelemetry{
			MAC:        mac,
			IP:         n.ip,
			Hostname:   host,
			FixedIP:    isFixed,
			Online:     true,
			Interface:  "br-lan",
			Band:       "wired",
			UplinkNode: "router",
			Conns:      n.conns,
		}
	}
	return neighReachable, neighFailed
}

// leaselessNeighbor is a device in the neighbor table without a DHCP lease.
type leaselessNeighbor struct {
	ip          string
	conns, rank int
}

// leaselessRank says how sure it is that the device is here, 0 for not at all.
// An idle neighbor entry turns stale within a minute, so being reachable alone
// would drop quiet devices that never left.
func leaselessRank(reachable, onWiFi, knownToAP bool, conns int) int {
	switch {
	case reachable:
		return 3
	case onWiFi:
		return 2
	case !knownToAP && conns > 0:
		return 1
	}
	return 0
}

// betterThan picks one address for a device that has several.
func (n leaselessNeighbor) betterThan(o leaselessNeighbor) bool {
	if n.rank != o.rank {
		return n.rank > o.rank
	}
	if n.conns != o.conns {
		return n.conns > o.conns // a former address only has leftovers
	}
	return ipToUint32(n.ip) < ipToUint32(o.ip)
}

// selectBestClientsByIP deduplicates by IP, prioritizing live reachability & AP association above static reservation.
func selectBestClientsByIP(
	byMAC map[string]*ClientTelemetry,
	apSnapshot map[string]apClientInfo,
	hasDhcpLease, neighReachable, neighFailed map[string]bool,
) map[string]string {
	scoreClient := func(mac string, c *ClientTelemetry) int {
		s := 0
		if neighReachable[mac] {
			s += 8
		}
		if ap, ok := apSnapshot[mac]; ok && ap.Online {
			s += 6
		}
		if hasDhcpLease[mac] {
			s += 4
		}
		if c.FixedIP {
			s += 3
		}
		if c.Conns > 0 {
			s += 2
		}
		if neighFailed[mac] {
			s -= 4
		}
		return s
	}
	bestByIP := make(map[string]string)
	for mac, c := range byMAC {
		if prevMAC, exists := bestByIP[c.IP]; exists {
			if scoreClient(mac, c) > scoreClient(prevMAC, byMAC[prevMAC]) {
				bestByIP[c.IP] = mac
			}
		} else {
			bestByIP[c.IP] = mac
		}
	}
	return bestByIP
}

func buildClientsAndIPv4Maps(
	a *Agent,
	byMAC map[string]*ClientTelemetry,
	bestByIP map[string]string,
	apSnapshot map[string]apClientInfo,
	neighReachable map[string]bool,
) ([]ClientTelemetry, map[string]string, map[string]string, map[string]string) {
	a.clients.mu.Lock()
	defer a.clients.mu.Unlock()

	var list []ClientTelemetry
	nextIPToName := make(map[string]string, len(byMAC)*2)
	nextIPToMac := make(map[string]string, len(byMAC)*2)
	nextMacToIPv4 := make(map[string]string, len(byMAC))

	for mac, c := range byMAC {
		if c.IP != "" && bestByIP[c.IP] != mac {
			continue
		}
		c.Model = a.clients.clientModels[mac]
		c.Alias = cmp.Or(a.clients.aliases[mac], c.BindingName)
		if a.life.cfg.GatewaySSH != "" && c.BindingName == "" {
			id := a.clients.discovery.Lookup(mac)
			if id.Name != "" {
				c.DiscoveredName, c.NameSource = id.Name, id.Source
			}
			if c.Model == "" {
				c.Model, c.DiscoveredKind = id.Model, id.Kind
			}
		}
		if ap, ok := apSnapshot[mac]; ok {
			c.UplinkNode = ap.UplinkNode
			c.Band = ap.Band
			c.SSID = ap.SSID
			c.SignalDbm = ap.SignalDbm
			c.SNR = ap.SNR
			c.LinkSpeedMbps = ap.LinkSpeedMbps
			c.RxMbps = ap.RxMbps
			c.TxMbps = ap.TxMbps
			c.TotalRxGB = ap.TotalRxGB
			c.TotalTxGB = ap.TotalTxGB
			c.UptimeSec = ap.UptimeSec
			if ap.Online {
				c.Online = true
			} else if !neighReachable[mac] && c.Conns == 0 {
				c.Online = false
			}
		} else if c.Band == "wired" {
			c.SSID = "有线直连 (ETH)"
		}
		if apNode, ok := a.siteConfig().APByMAC(mac); ok {
			if apNode.UplinkNode != "" {
				c.UplinkNode = apNode.UplinkNode
			}
			if apNode.UplinkBand != "" {
				c.Band = apNode.UplinkBand
			}
			if apNode.UplinkSSID != "" {
				c.SSID = apNode.UplinkSSID
			}
		}
		if c.IP != "" {
			if name := cmp.Or(c.Alias, c.DiscoveredName, c.Hostname); name != "" {
				nextIPToName[c.IP] = name
			}
			nextIPToMac[c.IP] = mac
			nextMacToIPv4[mac] = c.IP
		}
		if sp, ok := a.clients.clientSparklines[store.CanonicalClientKey(mac, c.IP)]; ok {
			c.HistoryRx = sp.Rx
			c.HistoryTx = sp.Tx
		}
		list = append(list, *c)
	}
	return list, nextIPToName, nextIPToMac, nextMacToIPv4
}

// populateRouterLocalIPs labels all router-owned local/WAN interface IPs (PPPoE WAN public IP, LAN gateway, loopback, Docker, Tailscale).
func populateRouterLocalIPs(nextIPToName map[string]string, routerLabel string) {
	if addrs, err := net.InterfaceAddrs(); err == nil {
		for _, addr := range addrs {
			if ipNet, ok := addr.(*net.IPNet); ok && ipNet.IP != nil {
				ipStr := ipNet.IP.String()
				if ipStr != "" && nextIPToName[ipStr] == "" {
					nextIPToName[ipStr] = routerLabel
				}
			}
		}
	}
	nextIPToName["router"] = routerLabel
}

// applyIPv6NeighborsAndSwap maps IPv6 neighbor addresses -> real Chinese device alias + MAC, then atomically swaps fresh maps.
func applyIPv6NeighborsAndSwap(
	a *Agent,
	byMAC map[string]*ClientTelemetry,
	nextIPToName, nextIPToMac, nextMacToIPv4 map[string]string,
) {
	var n6Out []byte
	var err error
	if a.life.cfg.GatewaySSH == "" {
		n6Out, err = cmdOutputTimeout(3*time.Second, "ip", "-6", "neigh", "show", "dev", "br-lan")
	}
	a.clients.mu.Lock()
	defer a.clients.mu.Unlock()

	if err == nil {
		for _, line := range strings.Split(string(n6Out), "\n") {
			fs := strings.Fields(line)
			if len(fs) < 4 || strings.Contains(line, "FAILED") || strings.Contains(line, "INCOMPLETE") {
				continue
			}
			ip6 := canonicalIPString(fs[0])
			if !strings.Contains(ip6, ":") || strings.HasPrefix(strings.ToLower(ip6), "fe80:") {
				continue
			}
			var mac6 string
			for i := 1; i+1 < len(fs); i++ {
				if fs[i] == "lladdr" {
					mac6 = strings.ToUpper(fs[i+1])
					break
				}
			}
			if _, err := net.ParseMAC(mac6); err != nil || len(mac6) != 17 || mac6 == "00:00:00:00:00:00" {
				continue
			}
			nextIPToMac[ip6] = mac6
			if alias, ok := a.clients.aliases[mac6]; ok && alias != "" {
				nextIPToName[ip6] = alias
			} else if c, ok := byMAC[mac6]; ok && c.Hostname != "" {
				nextIPToName[ip6] = c.Hostname
			}
		}
		a.clients.lastIPv6OK = time.Now()
	} else if time.Since(a.clients.lastIPv6OK) <= 35*time.Second {
		for ip, mac := range a.clients.ipToMac {
			if strings.Contains(ip, ":") {
				nextIPToMac[ip] = mac
				nextIPToName[ip] = a.clients.ipToName[ip]
			}
		}
	}

	a.clients.ipToName = nextIPToName
	a.clients.ipToMac = nextIPToMac
	a.clients.macToIPv4 = nextMacToIPv4
}

func ipToUint32(s string) uint32 {
	ip := net.ParseIP(s).To4()
	if ip == nil {
		return 0xffffffff
	}
	return uint32(ip[0])<<24 | uint32(ip[1])<<16 | uint32(ip[2])<<8 | uint32(ip[3])
}
