package ops

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"io"
	"log"
	"maps"
	"net"
	"net/http"
	"net/textproto"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"homelab-agent/internal/sysx"
)

// Keep the mDNS address and target to detect stale answers after an IP changes hands.
type Identity struct {
	Name, Model, Kind, Source string
	IP, Host                  string
	Seen                      time.Time
}

const identityTTL = 24 * time.Hour

type Discovery struct {
	snapshot atomic.Pointer[map[string]Identity]
}

func (d *Discovery) Lookup(mac string) Identity {
	if entries := d.snapshot.Load(); entries != nil {
		v := (*entries)[mac]
		if age := time.Since(v.Seen); age >= 0 && age < identityTTL {
			return v
		}
	}
	return Identity{}
}

func deviceText(value string) string {
	value = strings.TrimSpace(value)
	if len(value) > 128 || !utf8.ValidString(value) || strings.IndexFunc(value, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) }) >= 0 || net.ParseIP(value) != nil {
		return ""
	}
	return value
}

// Parse individual answers before any service-name grouping: different hosts may use the same name.
func mdnsIdentity(fields []string) Identity {
	id := Identity{Source: "mDNS", IP: fields[7], Host: deviceText(fields[6])}
	switch fields[4] {
	case "_ipp._tcp", "_ipps._tcp", "_pdl-datastream._tcp":
		id.Kind = "printer"
	case "_androidtvremote2._tcp":
		id.Kind = "tv"
	case "_airplay._tcp", "_googlecast._tcp", "_hap._tcp", "_device-info._tcp", "_smb._tcp":
	default:
		return Identity{}
	}
	id.Name = deviceText(unescapeAvahi(fields[3]))
	if len(fields) == 10 {
		for _, kv := range strings.Split(strings.Trim(fields[9], `"`), `" "`) {
			key, value, _ := strings.Cut(kv, "=")
			if v := deviceText(unescapeAvahi(value)); v != "" {
				switch key {
				case "fn":
					if fields[4] == "_googlecast._tcp" {
						id.Name = v
					}
				case "model", "md", "ty":
					id.Model = v
				}
			}
		}
	}
	if id.Name == "" || id.Name == "*" || id.Host == "" {
		return Identity{}
	}
	return id
}

func reassignedHosts(cache map[string]Identity, after map[string]string) map[string]bool {
	conflicts := map[string]bool{}
	for mac, old := range cache {
		if now := after[old.IP]; old.Source == "mDNS" && now != "" && now != mac {
			conflicts[old.IP+"\x00"+strings.ToLower(old.Host)] = true
		}
	}
	return conflicts
}

func mdnsClients(out, iface string, local map[string]bool, before, after map[string]string, cache map[string]Identity) map[string]Identity {
	best := map[string]Identity{}
	conflicts := reassignedHosts(cache, after)
	for line := range strings.SplitSeq(out, "\n") {
		f := strings.SplitN(line, ";", 10)
		if len(f) < 9 || f[0] != "=" || f[1] != iface || f[2] != "IPv4" || f[5] != "local" || local[f[7]] {
			continue
		}
		mac := before[f[7]]
		if mac == "" || mac != after[f[7]] {
			continue
		}
		id := mdnsIdentity(f)
		if id.Name == "" || conflicts[id.IP+"\x00"+strings.ToLower(id.Host)] {
			continue
		}
		// A bridge may advertise several accessories. Never splice their identities.
		if prev, ok := best[mac]; ok {
			if prev.Host != id.Host || prev.Name != id.Name ||
				prev.Model != "" && id.Model != "" && prev.Model != id.Model ||
				prev.Kind != "" && id.Kind != "" && prev.Kind != id.Kind {
				best[mac] = Identity{}
				continue
			}
			if id.Kind == "" {
				id.Kind = prev.Kind
			}
			if id.Model == "" {
				id.Model = prev.Model
			}
		}
		best[mac] = id
	}
	return best
}

var localHost = regexp.MustCompile(`(?i)^([a-z0-9][a-z0-9-]{0,62})\.local$`)

// A device can answer address lookups without advertising any DNS-SD service.
func resolveMDNS(ctx context.Context, owners func() map[string]string, local map[string]bool, cache, services map[string]Identity, run ToolExecFn) map[string]Identity {
	before := owners()
	var ips []string
	for ip, mac := range before {
		_, advertised := services[mac]
		old := cache[mac]
		if mac == "" || local[ip] || advertised || old.Model != "" || old.Kind != "" || time.Since(old.Seen) < time.Hour {
			continue
		}
		ips = append(ips, ip)
		if len(ips) == 16 {
			break
		}
	}
	if len(ips) == 0 {
		return nil
	}
	lookup := func(mode string, values []string) map[string]string {
		cmd := ToolCmd{Class: "probe", Name: "avahi-resolve", Args: append([]string{"-4", mode, "--"}, values...), Timeout: 7 * time.Second, MaxOut: 16 << 10}
		out, err := run(ctx, cmd)
		// avahi-resolve exits nonzero when only some addresses answered.
		if err == ErrToolOverflow || ctx.Err() != nil {
			return nil
		}
		result := map[string]string{}
		for line := range strings.SplitSeq(string(out), "\n") {
			if f := strings.Fields(line); len(f) == 2 {
				key := strings.ToLower(f[0])
				if prev, ok := result[key]; ok && prev != f[1] {
					result[key] = ""
				} else {
					result[key] = f[1]
				}
			}
		}
		return result
	}
	reverse := lookup("-a", ips)
	var hosts []string
	for _, ip := range ips {
		if host := reverse[ip]; localHost.MatchString(host) {
			hosts = append(hosts, host)
		}
	}
	if len(hosts) == 0 {
		return nil
	}
	forward := lookup("-n", hosts)
	after := owners()
	conflicts := reassignedHosts(cache, after)
	found := map[string]Identity{}
	for _, ip := range ips {
		mac, host := before[ip], reverse[ip]
		label := localHost.FindStringSubmatch(host)
		if label == nil || after[ip] != mac || forward[strings.ToLower(host)] != ip || conflicts[ip+"\x00"+strings.ToLower(host)] {
			continue
		}
		found[mac] = Identity{Source: "mDNS", IP: ip, Host: host, Name: label[1]}
	}
	return found
}

func ssdpLocation(packet []byte, sender net.IP) (string, string) {
	if !bytes.HasPrefix(packet, []byte("NOTIFY * HTTP/1.1\r\n")) {
		return "", ""
	}
	headers, err := textproto.NewReader(bufio.NewReader(bytes.NewReader(packet[len("NOTIFY * HTTP/1.1\r\n"):]))).ReadMIMEHeader()
	if err != nil || headers.Get("Nts") != "ssdp:alive" || headers.Get("Nt") != "upnp:rootdevice" {
		return "", ""
	}
	udn, ok := strings.CutSuffix(headers.Get("Usn"), "::upnp:rootdevice")
	location := headers.Get("Location")
	u, err := url.Parse(location)
	if !ok || !strings.HasPrefix(udn, "uuid:") || len(udn) <= 5 || err != nil ||
		u.Scheme != "http" || u.Hostname() != sender.String() || u.User != nil ||
		u.RawQuery != "" || u.Fragment != "" || strings.Contains(u.Path, "..") || !strings.HasSuffix(strings.ToLower(u.Path), ".xml") {
		return "", ""
	}
	return location, udn
}

var descriptionClient = http.Client{
	Timeout:       2 * time.Second,
	Transport:     &http.Transport{DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 8192},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func readDescription(ctx context.Context, location, udn string) Identity {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, location, nil)
	if err != nil {
		return Identity{}
	}
	res, err := descriptionClient.Do(req)
	if err != nil {
		return Identity{}
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return Identity{}
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, 65537))
	var doc struct {
		XMLName xml.Name `xml:"root"`
		Name    string   `xml:"device>friendlyName"`
		Model   string   `xml:"device>modelName"`
		UDN     string   `xml:"device>UDN"`
	}
	if err != nil || len(data) > 65536 || xml.Unmarshal(data, &doc) != nil || doc.UDN != udn {
		return Identity{}
	}
	return Identity{Name: deviceText(doc.Name), Model: deviceText(doc.Model), Source: "SSDP"}
}

// Select the LAN by the route to the configured gateway. UDP connect sends no packets.
func discoveryLAN(gateway string) (string, map[string]bool) {
	local := map[string]bool{}
	conn, err := net.DialUDP("udp4", nil, &net.UDPAddr{IP: net.ParseIP(gateway), Port: 1900})
	if err != nil {
		return "", local
	}
	defer conn.Close()
	src := conn.LocalAddr().(*net.UDPAddr).IP
	var name string
	interfaces, _ := net.Interfaces()
	for _, iface := range interfaces {
		addrs, _ := iface.Addrs()
		for _, a := range addrs {
			if addr, ok := a.(*net.IPNet); ok {
				local[addr.IP.String()] = true
				if src.Equal(addr.IP) {
					name = iface.Name
				}
			}
		}
	}
	return name, local
}

func (d *Discovery) Run(ctx context.Context, dir, gateway string, owners, nameOwners func() map[string]string) {
	path := filepath.Join(dir, "client-discovery.json")
	entries := map[string]Identity{}
	if f, err := os.Open(path); err == nil {
		data, err := io.ReadAll(io.LimitReader(f, 1<<20))
		f.Close()
		if err != nil || json.Unmarshal(data, &entries) != nil || entries == nil || len(entries) > 512 {
			entries = map[string]Identity{}
		}
	}
	dirty := false
	publish := func() {
		snapshot := maps.Clone(entries)
		d.snapshot.Store(&snapshot)
	}
	save := func() {
		if !dirty || dir == "" {
			return
		}
		data, err := json.Marshal(entries)
		if err == nil {
			err = sysx.Replace(path, data, 0600, false)
		}
		if err != nil {
			log.Printf("client discovery cache: %v", err)
			return
		}
		dirty = false
	}
	defer save()
	remember := func(mac string, id Identity) {
		if mac == "" || id.Name == "" {
			return
		}
		old, ok := entries[mac]
		if !ok && len(entries) >= 512 {
			return
		}
		age := time.Since(old.Seen)
		if old.Source == "mDNS" && id.Source == "SSDP" && age < time.Hour {
			return
		}
		id.Seen = old.Seen
		if old == id && age < time.Hour {
			return
		}
		id.Seen = time.Now()
		entries[mac] = id
		dirty = true
	}
	for ctx.Err() == nil {
		for mac, id := range entries {
			if age := time.Since(id.Seen); age < 0 || age >= identityTTL || (id.Source != "mDNS" && id.Source != "SSDP") ||
				id.Name == "" || deviceText(id.Name) != id.Name || deviceText(id.Model) != id.Model {
				delete(entries, mac)
				dirty = true
			}
		}
		publish()
		before := owners()
		if before == nil {
			select {
			case <-ctx.Done():
				return
			case <-time.After(5 * time.Second):
				continue
			}
		}
		iface, local := discoveryLAN(gateway)
		run := func(ctx context.Context, cmd ToolCmd) ([]byte, error) { return RunToolCmd(ctx, cmd, ToolRunHooks{}) }
		out, err := run(ctx, avahiBrowse)
		var services map[string]Identity
		if err == nil || err == ErrToolTimeout {
			services = mdnsClients(string(out), iface, local, before, owners(), entries)
			for mac, id := range services {
				if id.Name == "" {
					if entries[mac].Source == "mDNS" {
						delete(entries, mac)
						dirty = true
					}
					continue
				}
				remember(mac, id)
			}
		}
		for mac, id := range resolveMDNS(ctx, nameOwners, local, entries, services, run) {
			remember(mac, id)
		}
		publish()
		save()
		deadline := time.Now().Add(2 * time.Minute)
		listenSSDP(ctx, deadline, iface, local, owners, func(mac string, id Identity) {
			remember(mac, id)
			publish()
		})
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Until(deadline)):
		}
	}
}

func listenSSDP(ctx context.Context, deadline time.Time, iface string, local map[string]bool, owners func() map[string]string, record func(string, Identity)) {
	lan, err := net.InterfaceByName(iface)
	if err != nil {
		return
	}
	conn, err := net.ListenMulticastUDP("udp4", lan, &net.UDPAddr{IP: net.IPv4(239, 255, 255, 250), Port: 1900})
	if err != nil {
		return
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	if conn.SetReadDeadline(deadline) != nil {
		return
	}
	var packet [8192]byte
	tried := map[string]bool{}
	for i := 0; i < 2048 && ctx.Err() == nil && len(tried) < 16; i++ {
		n, addr, readErr := conn.ReadFromUDP(packet[:])
		if readErr != nil {
			break
		}
		ip := addr.IP.String()
		if !addr.IP.IsPrivate() || local[ip] || tried[ip] || n == len(packet) {
			continue
		}
		mac := owners()[ip]
		if mac == "" {
			continue
		}
		location, udn := ssdpLocation(packet[:n], addr.IP)
		if location == "" {
			continue
		}
		tried[ip] = true
		id := readDescription(ctx, location, udn)
		if id.Name != "" && owners()[ip] == mac {
			record(mac, id)
		}
	}
}
