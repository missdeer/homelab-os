package main

import (
	"bufio"
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"homelab-agent/internal/sysx"
	"log"
	"maps"
	"net"
	"net/netip"
	"os"
	"strconv"
	"strings"
	"time"
)

//go:embed debian_gateway.py
var gatewayProbe string

type gatewaySample struct {
	System                 SystemTelemetry
	LAN, Leases, Neighbors string
	MacIP                  string
	BindingsDay            int
	bindings               map[string]gatewayBinding
	owners                 map[string]string
	stale                  map[string]string
	Ports                  []struct {
		Name, Role, State, Duplex string
		Speed                     int
		RX, TX, CRC               *uint64
	}
}

type gatewayBinding struct {
	ip, name string
}

func (a *Agent) parseGatewayBindings(raw string) map[string]gatewayBinding {
	bindings := make(map[string]gatewayBinding)
	for line := range strings.SplitSeq(raw, "\n") {
		fields := strings.SplitN(line, " - ", 3)
		if len(fields) != 3 {
			continue
		}
		hw, err := net.ParseMAC(strings.TrimSpace(fields[0]))
		ip := net.ParseIP(strings.TrimSpace(fields[1]))
		name := strings.TrimSpace(fields[2])
		if err != nil || len(hw) != 6 || hw[0]&1 != 0 || hw.String() == "00:00:00:00:00:00" ||
			!a.siteConfig().IsLANHostIP(ip) || name == "" || len(name) > 256 {
			continue
		}
		mac := strings.ToUpper(hw.String())
		entry := gatewayBinding{ip.String(), name}
		if prev, ok := bindings[mac]; ok && prev != entry {
			entry = gatewayBinding{} // Conflicting records cannot identify this device.
		}
		bindings[mac] = entry
	}
	return bindings
}

// A quiet device may still answer mDNS. Require an independent, current lease
// for a STALE neighbor, without treating it as online or allowing SSDP fetches.
func (c *agentTelemetryCaches) nameOwners() map[string]string {
	s := c.gateway.Load()
	if s == nil {
		return nil
	}
	owners := maps.Clone(s.owners)
	leases := make(map[string]string)
	now := time.Now().Unix()
	for line := range strings.SplitSeq(s.Leases, "\n") {
		f := strings.Fields(line)
		if len(f) < 4 {
			continue
		}
		exp, err := strconv.ParseInt(f[0], 10, 64)
		if err != nil || exp != 0 && exp <= now {
			continue
		}
		ip, mac := f[2], strings.ToUpper(f[1])
		if prev, ok := leases[ip]; ok && prev != mac {
			mac = ""
		}
		leases[ip] = mac
	}
	for ip, mac := range leases {
		if owners[ip] != "" && owners[ip] != mac {
			delete(owners, ip)
		} else if mac != "" && s.stale[ip] == mac {
			owners[ip] = mac
		}
	}
	// DHCP churn can leave both addresses resolvable for the same MAC.
	byMAC := make(map[string]string)
	for ip, mac := range owners {
		if mac == "" {
			continue
		}
		if other, duplicate := byMAC[mac]; duplicate {
			delete(owners, other)
			delete(owners, ip)
		} else {
			byMAC[mac] = ip
		}
	}
	return owners
}

func (a *Agent) acceptGateway(sample *gatewaySample, at time.Time) {
	var reads []rawPortRead
	present := make(map[string]bool)
	if sample != nil {
		sample.System.RemoteGateway = true
		sample.owners = make(map[string]string)
		sample.stale = make(map[string]string)
		for line := range strings.SplitSeq(sample.Neighbors, "\n") {
			f := strings.Fields(line)
			if len(f) < 4 || f[1] != "lladdr" || !a.siteConfig().IsLANHostIP(net.ParseIP(f[0])) {
				continue
			}
			hw, err := net.ParseMAC(f[2])
			if err != nil || len(hw) != 6 || hw[0]&1 != 0 || hw.String() == "00:00:00:00:00:00" {
				continue
			}
			ip, mac := f[0], strings.ToUpper(hw.String())
			state := f[len(f)-1]
			if _, duplicate := sample.owners[ip]; duplicate || sample.bindings[mac].name != "" {
				delete(sample.stale, ip)
				mac = ""
			} else if !activeNeighbor(state) {
				if state == "STALE" {
					sample.stale[ip] = mac
				}
				mac = ""
			}
			sample.owners[ip] = mac
		}
		for _, p := range sample.Ports {
			if p.Name == "" || present[p.Name] || p.State == "" {
				continue
			}
			present[p.Name] = true
			rd := rawPortRead{name: p.Name, role: p.Role, state: p.State, speed: p.Speed, speedOK: p.Speed > 0, duplex: p.Duplex, sampleAt: at}
			if p.RX != nil {
				rd.rxB, rd.rxOK = *p.RX, true
			}
			if p.TX != nil {
				rd.txB, rd.txOK = *p.TX, true
			}
			if p.CRC != nil {
				rd.crc, rd.crcOK = *p.CRC, true
			}
			reads = append(reads, rd)
		}
	}
	a.recordPorts(reads, present)
	previous := a.cache.gateway.Swap(sample)
	if previous == nil || sample == nil {
		a.cache.cachedTelem.Store(nil)
		a.triggerTelemetryRefresh()
	}
}

type dailyBindings struct {
	day     int
	entries map[string]gatewayBinding
}

func (a *Agent) streamGateway(cache *dailyBindings) error {
	ip, err := netip.ParseAddr(a.siteConfig().GatewayIP)
	if err != nil || !ip.Is4() || a.siteConfig().Corrupt {
		return fmt.Errorf("site.json requires a valid gatewayIp")
	}
	ctx, cancel := context.WithCancel(a.life.ctx)
	defer cancel()
	cmd := sysx.Command(ctx, "ssh", "-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes", "-oClearAllForwardings=yes",
		"-oConnectTimeout=5", "--", a.life.cfg.GatewaySSH, "python3", "-B", "-u", "-", ip.String(), strconv.Itoa(cache.day))
	cmd.Stdin = strings.NewReader(gatewayProbe)
	cmd.Stderr = os.Stderr
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	defer func() {
		cancel()
		_ = cmd.Wait()
	}()
	timeout := time.AfterFunc(8*time.Second, cancel)
	defer timeout.Stop()
	sc := bufio.NewScanner(out)
	sc.Buffer(nil, 1<<20)
	for sc.Scan() {
		var sample gatewaySample
		if err := json.Unmarshal(sc.Bytes(), &sample); err != nil {
			return err
		}
		if sample.System.LanIP != ip.String() || sample.LAN == "" {
			return fmt.Errorf("gateway LAN mismatch")
		}
		if sample.BindingsDay != 0 {
			cache.entries = a.parseGatewayBindings(sample.MacIP)
			cache.day = sample.BindingsDay
		}
		sample.bindings = cache.entries
		timeout.Reset(6 * time.Second)
		a.acceptGateway(&sample, time.Now())
	}
	if err := sc.Err(); err != nil {
		return err
	}
	return fmt.Errorf("SSH stream ended")
}

func (a *Agent) gatewaySampler() {
	var cache dailyBindings // Keep the day's bindings across SSH reconnects.
	for a.life.ctx.Err() == nil {
		err := a.streamGateway(&cache)
		a.acceptGateway(nil, time.Now())
		if a.life.ctx.Err() == nil {
			log.Printf("gateway: %v, retrying in 10s", err)
		}
		select {
		case <-a.life.ctx.Done():
			return
		case <-time.After(10 * time.Second):
		}
	}
}
