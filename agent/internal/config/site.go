package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// DefaultSpeedNodeLabel is the neutral fallback label when site.json omits speedNodeLabel.
const DefaultSpeedNodeLabel = "外网测速节点"

// DefaultRouterLabel is the neutral fallback display label for the gateway host.
const DefaultRouterLabel = "主路由本机"

// DefaultRescuePort is the default TLS port for the LAN rescue endpoint.
const DefaultRescuePort = 4443

// APRadioRule maps a wireless AP interface name or prefix to an uplink node, band, and SSID label.
type APRadioRule struct {
	Ifname       string `json:"ifname,omitempty"`
	IfnamePrefix string `json:"ifnamePrefix,omitempty"`
	UplinkNode   string `json:"uplinkNode,omitempty"`
	Band         string `json:"band,omitempty"`
	SSID         string `json:"ssid,omitempty"`
}

// APNode describes a wireless access point or mesh satellite managed by this site.
type APNode struct {
	ID             string        `json:"id"`
	Name           string        `json:"name"`
	Model          string        `json:"model,omitempty"`
	IP             string        `json:"ip,omitempty"`
	MAC            string        `json:"mac,omitempty"`
	SSHHost        string        `json:"sshHost,omitempty"`
	SSHUser        string        `json:"sshUser,omitempty"`
	SSHKeyPath     string        `json:"sshKeyPath,omitempty"`
	IsMesh         bool          `json:"isMesh,omitempty"`
	Location       string        `json:"location,omitempty"`
	RadioMACPrefix string        `json:"radioMacPrefix,omitempty"`
	UplinkNode     string        `json:"uplinkNode,omitempty"`
	UplinkBand     string        `json:"uplinkBand,omitempty"`
	UplinkSSID     string        `json:"uplinkSsid,omitempty"`
	Radios         []APRadioRule `json:"radios,omitempty"`
}

// RoomMapping maps a Home Assistant entity or area identifier/keyword to a floorplan room.
type RoomMapping struct {
	RoomID   string `json:"roomId"`
	RoomName string `json:"roomName"`
	Order    int    `json:"order,omitempty"`
}

// SiteConfig holds all deployment-specific network, hardware, and room topology settings.
// Loaded from <DataDir>/site.json; defaults are strictly neutral and fail-closed with zero private values.
type SiteConfig struct {
	HostName         string                 `json:"hostName,omitempty"`
	RouterLabel      string                 `json:"routerLabel,omitempty"`
	GatewayIP        string                 `json:"gatewayIp,omitempty"`
	LANSubnet        string                 `json:"lanSubnet,omitempty"`
	ModemIP          string                 `json:"modemIp,omitempty"`
	RescuePort       int                    `json:"rescuePort,omitempty"`
	AllowedHosts     []string               `json:"allowedHosts,omitempty"`
	SpeedHosts       []string               `json:"speedHosts,omitempty"`
	PrivateDomains   []string               `json:"privateDomains,omitempty"`
	ProtectedDomains []string               `json:"protectedDomains,omitempty"`
	APNodes          []APNode               `json:"apNodes,omitempty"`
	InfraMACs        []string               `json:"infraMacs,omitempty"`
	InfraMACMasks    [][2]string            `json:"infraMacMasks,omitempty"`
	RoomPresence     map[string]RoomMapping `json:"roomPresence,omitempty"`
	DriveRoots       []DriveRoot            `json:"driveRoots,omitempty"`
	StorageMounts    StorageMountsConfig    `json:"storageMounts,omitempty"`
	HARecorderDB     string                 `json:"haRecorderDb,omitempty"`
	HAStorage        string                 `json:"haStorageDir,omitempty"`
	ProbeTargets     ProbeTargets           `json:"probeTargets,omitempty"`
	SpeedNodeLabel   string                 `json:"speedNodeLabel,omitempty"`

	// Additional VPN client addresses per HTTPS console host, outside the device LAN.
	HTTPSProxyClients map[string][]string `json:"httpsProxyClients,omitempty"`
	// For these hosts the listed subnets replace all default and extra clients.
	HTTPSProxySubnets map[string][]netip.Prefix `json:"httpsProxySubnets,omitempty"`

	// EscapeInterface is an out-of-band management port that device restrictions never cover.
	EscapeInterface string                   `json:"escapeInterface,omitempty"`
	Containers      map[string]ContainerInfo `json:"containers,omitempty"`
	Autopilot       AutopilotConfig          `json:"autopilot,omitempty"`
	SpeedTest       SpeedTestConfig          `json:"speedTest,omitempty"`
	ProxyView       ProxyViewConfig          `json:"proxyView,omitempty"`

	// Fail-closed corruption markers populated when site.json exists on disk
	// but fails to read or parse. Never serialized.
	Corrupt       bool   `json:"-"`
	CorruptReason string `json:"-"`

	// Precomputed lookup state populated by normalize().
	lanNet         *net.IPNet
	allowedHostSet map[string]bool
	speedHostSet   map[string]bool
	privateDomSet  map[string]bool
	apByMAC        map[string]APNode
	infraMACSet    map[string]bool
	roomOrderByID  map[string]int
	roomKeysSorted []string
}

var tailscaleCGNATNet = func() *net.IPNet {
	_, ipNet, err := net.ParseCIDR("100.64.0.0/10")
	if err != nil {
		panic(err)
	}
	return ipNet
}()

// IsCorrupt reports whether site.json existed on disk but could not be read or parsed.
func (s *SiteConfig) IsCorrupt() bool {
	return s != nil && s.Corrupt
}

// Default returns a neutral SiteConfig containing no deployment-specific IPs, MACs, domains, or rooms.
func Default() *SiteConfig {
	s := &SiteConfig{
		RouterLabel:    DefaultRouterLabel,
		RescuePort:     DefaultRescuePort,
		SpeedNodeLabel: DefaultSpeedNodeLabel,
		ProbeTargets: ProbeTargets{
			LocalDNS: "127.0.0.1:53",
		},
	}
	s.normalize()
	return s
}

// Load reads <dataDir>/site.json.
// When dataDir is empty or site.json does not exist, it logs a warning and returns a
// fail-closed neutral Default() trusting only loopback and Tailscale CGNAT (100.64.0.0/10).
// When site.json exists on disk but fails to read or parse, it logs the error and returns
// a fail-closed SiteConfig with Corrupt=true and CorruptReason set.
func Load(dataDir string) *SiteConfig {
	if strings.TrimSpace(dataDir) == "" {
		return Default()
	}
	path := filepath.Join(dataDir, "site.json")
	cfg, err := LoadFromFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			log.Printf("site config %s missing; using fail-closed defaults (loopback and Tailscale 100.64.0.0/10 only)", path)
			return Default()
		}
		log.Printf("site config %s invalid (%v); failing closed (Corrupt=true)", path, err)
		bad := Default()
		bad.Corrupt = true
		bad.CorruptReason = err.Error()
		return bad
	}
	if cfg.lanNet == nil {
		log.Printf("site config %s has no lanSubnet configured; trusting loopback and Tailscale 100.64.0.0/10 only", path)
	}
	return cfg
}

// LoadFromFile loads and normalizes a SiteConfig from an explicit JSON file path.
func LoadFromFile(path string) (*SiteConfig, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	cfg := Default()
	if err := json.Unmarshal(raw, cfg); err != nil {
		return nil, err
	}
	cfg.normalize()
	return cfg, nil
}

// Normalize prepares derived lookup structures. Safe to call after constructing a SiteConfig in tests.
func (s *SiteConfig) Normalize() {
	if s == nil {
		return
	}
	s.normalize()
}

func (s *SiteConfig) normalize() {
	s.HostName = strings.TrimSpace(s.HostName)
	s.RouterLabel = strings.TrimSpace(s.RouterLabel)
	if s.RouterLabel == "" {
		s.RouterLabel = DefaultRouterLabel
	}
	s.GatewayIP = strings.TrimSpace(s.GatewayIP)
	s.LANSubnet = strings.TrimSpace(s.LANSubnet)
	s.ModemIP = strings.TrimSpace(s.ModemIP)
	if s.RescuePort <= 0 || s.RescuePort > 65535 {
		s.RescuePort = DefaultRescuePort
	}
	s.SpeedNodeLabel = strings.TrimSpace(s.SpeedNodeLabel)
	if s.SpeedNodeLabel == "" {
		s.SpeedNodeLabel = DefaultSpeedNodeLabel
	}
	if strings.TrimSpace(s.ProbeTargets.LocalDNS) == "" {
		s.ProbeTargets.LocalDNS = "127.0.0.1:53"
	}

	s.lanNet = nil
	if s.LANSubnet != "" {
		if _, ipNet, err := net.ParseCIDR(s.LANSubnet); err == nil {
			s.lanNet = ipNet
		}
	}

	s.allowedHostSet = make(map[string]bool, len(s.AllowedHosts)+len(s.SpeedHosts)+5)
	for _, h := range s.AllowedHosts {
		if norm := NormalizeHost(h); norm != "" {
			s.allowedHostSet[norm] = true
		}
	}
	s.speedHostSet = make(map[string]bool, len(s.SpeedHosts))
	for _, h := range s.SpeedHosts {
		if norm := NormalizeHost(h); norm != "" {
			s.speedHostSet[norm] = true
			s.allowedHostSet[norm] = true
		}
	}
	if s.GatewayIP != "" {
		s.allowedHostSet[strings.ToLower(s.GatewayIP)] = true
	}

	s.privateDomSet = make(map[string]bool, len(s.PrivateDomains))
	for _, d := range s.PrivateDomains {
		if norm := normalizeDomain(d); norm != "" {
			s.privateDomSet[norm] = true
		}
	}

	s.apByMAC = make(map[string]APNode, len(s.APNodes))
	s.infraMACSet = make(map[string]bool, len(s.InfraMACs)+len(s.APNodes))
	for _, m := range s.InfraMACs {
		if norm := normalizeMAC(m); norm != "" {
			s.infraMACSet[norm] = true
		}
	}
	for i := range s.APNodes {
		ap := &s.APNodes[i]
		ap.ID = strings.TrimSpace(ap.ID)
		ap.Name = strings.TrimSpace(ap.Name)
		ap.Model = strings.TrimSpace(ap.Model)
		ap.IP = strings.TrimSpace(ap.IP)
		ap.SSHHost = strings.TrimSpace(ap.SSHHost)
		ap.SSHUser = strings.TrimSpace(ap.SSHUser)
		ap.SSHKeyPath = strings.TrimSpace(ap.SSHKeyPath)
		ap.Location = strings.TrimSpace(ap.Location)
		ap.RadioMACPrefix = strings.ToLower(strings.TrimSpace(ap.RadioMACPrefix))
		if norm := normalizeMAC(ap.MAC); norm != "" {
			ap.MAC = norm
			s.apByMAC[norm] = *ap
			s.infraMACSet[norm] = true
		}
	}

	s.roomOrderByID = make(map[string]int, len(s.RoomPresence))
	s.roomKeysSorted = make([]string, 0, len(s.RoomPresence))
	for k, v := range s.RoomPresence {
		if strings.TrimSpace(k) == "" {
			continue
		}
		s.roomKeysSorted = append(s.roomKeysSorted, k)
		if v.RoomID != "" && v.Order > 0 {
			if prev, exists := s.roomOrderByID[v.RoomID]; !exists || v.Order < prev {
				s.roomOrderByID[v.RoomID] = v.Order
			}
		}
	}
	s.normalizeStorage()
	// Longer keys match before shorter substrings (e.g. "master-bath" before "master").
	sort.Slice(s.roomKeysSorted, func(i, j int) bool {
		if len(s.roomKeysSorted[i]) != len(s.roomKeysSorted[j]) {
			return len(s.roomKeysSorted[i]) > len(s.roomKeysSorted[j])
		}
		return s.roomKeysSorted[i] < s.roomKeysSorted[j]
	})
}

// NormalizeHost uses the same host key for console and proxy access checks.
func NormalizeHost(raw string) string {
	h := strings.ToLower(strings.TrimSpace(raw))
	if host, _, err := net.SplitHostPort(h); err == nil {
		h = host
	}
	return strings.Trim(h, "[]")
}

func normalizeDomain(raw string) string {
	return strings.ToLower(strings.TrimSuffix(strings.TrimSpace(raw), "."))
}

func normalizeMAC(raw string) string {
	s := strings.ToUpper(strings.TrimSpace(strings.ReplaceAll(raw, "-", ":")))
	if _, err := net.ParseMAC(s); err != nil || len(s) != 17 {
		return ""
	}
	return s
}

func isLoopbackOrTailscale(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if ip.IsLoopback() {
		return true
	}
	if ip4 := ip.To4(); ip4 != nil {
		return tailscaleCGNATNet.Contains(ip4)
	}
	return false
}

// LANNet returns the parsed LAN CIDR network, or nil if unconfigured.
func (s *SiteConfig) LANNet() *net.IPNet {
	if s == nil {
		return nil
	}
	return s.lanNet
}

// ContainsLANIP reports whether ip falls inside the configured LANSubnet.
// When LANSubnet is unset (missing/neutral site.json), it trusts ONLY loopback
// (127.0.0.0/8, ::1/128) and Tailscale CGNAT (100.64.0.0/10), never wildcard RFC1918.
// When the config is corrupt, it fails closed and returns false.
func (s *SiteConfig) ContainsLANIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if s != nil && s.Corrupt {
		return false
	}
	if s != nil && s.lanNet != nil {
		return s.lanNet.Contains(ip)
	}
	return isLoopbackOrTailscale(ip)
}

// IsLANHostIP reports whether ip is a usable IPv4 host address inside the configured LAN
// (excluding network address, broadcast address, and gateway IP).
// Fails closed (returns false) when LANSubnet is unconfigured or the config is corrupt.
func (s *SiteConfig) IsLANHostIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if s != nil && s.Corrupt {
		return false
	}
	ip4 := ip.To4()
	if ip4 == nil {
		return false
	}
	if s != nil && s.GatewayIP != "" {
		if gw := net.ParseIP(s.GatewayIP).To4(); gw != nil && ip4.Equal(gw) {
			return false
		}
	}
	if s != nil && s.lanNet != nil {
		if !s.lanNet.Contains(ip4) {
			return false
		}
		netIP := s.lanNet.IP.To4()
		mask := s.lanNet.Mask
		if netIP != nil && len(mask) == 4 {
			if ip4.Equal(netIP) {
				return false
			}
			bcast := make(net.IP, 4)
			for i := 0; i < 4; i++ {
				bcast[i] = netIP[i] | ^mask[i]
			}
			if ip4.Equal(bcast) {
				return false
			}
		}
		return true
	}
	return false
}

// LANBroadcastIPv4 derives the directed IPv4 broadcast address of LANSubnet, or "" if unavailable.
func (s *SiteConfig) LANBroadcastIPv4() string {
	if s == nil || s.lanNet == nil {
		return ""
	}
	netIP := s.lanNet.IP.To4()
	if netIP == nil || len(s.lanNet.Mask) != 4 {
		return ""
	}
	bcast := make(net.IP, 4)
	for i := 0; i < 4; i++ {
		bcast[i] = netIP[i] | ^s.lanNet.Mask[i]
	}
	return bcast.String()
}

// IsAllowedHost reports whether host (with or without port) is permitted to access the console.
// When AllowedHosts/SpeedHosts/GatewayIP are empty (or config is corrupt), ONLY loopback
// (localhost, 127.0.0.1, ::1) is permitted to prevent DNS rebinding.
func (s *SiteConfig) IsAllowedHost(host string) bool {
	h := NormalizeHost(host)
	if h == "" {
		return false
	}
	switch h {
	case "127.0.0.1", "localhost", "::1":
		return true
	}
	if s == nil || s.Corrupt || len(s.allowedHostSet) == 0 {
		return false
	}
	return s.allowedHostSet[h]
}

// IsSpeedHost reports whether host is a dedicated speedtest host.
func (s *SiteConfig) IsSpeedHost(host string) bool {
	h := NormalizeHost(host)
	if h == "" {
		return false
	}
	if s != nil && s.speedHostSet[h] {
		return true
	}
	return strings.HasPrefix(h, "speed.")
}

// IsPrivateDomain reports whether domain matches any configured PrivateDomains (exact or subdomain).
func (s *SiteConfig) IsPrivateDomain(domain string) bool {
	if s == nil || len(s.privateDomSet) == 0 {
		return false
	}
	cur := normalizeDomain(domain)
	if cur == "" {
		return false
	}
	for {
		if s.privateDomSet[cur] {
			return true
		}
		dot := strings.IndexByte(cur, '.')
		if dot < 0 || dot+1 >= len(cur) {
			break
		}
		cur = cur[dot+1:]
	}
	return false
}

// ProtectedRewriteDomains returns the deduplicated list of domains protected from DNS rewrites.
func (s *SiteConfig) ProtectedRewriteDomains() []string {
	base := []string{"homeassistant.local", "localhost", "local"}
	seen := make(map[string]bool)
	var out []string
	add := func(raw string) {
		d := normalizeDomain(raw)
		if d == "" || seen[d] {
			return
		}
		if net.ParseIP(d) != nil {
			return
		}
		seen[d] = true
		out = append(out, d)
	}
	if s != nil {
		for _, d := range s.ProtectedDomains {
			add(d)
		}
		for _, h := range s.AllowedHosts {
			add(NormalizeHost(h))
		}
		for _, h := range s.SpeedHosts {
			add(NormalizeHost(h))
		}
	}
	for _, d := range base {
		add(d)
	}
	return out
}

// PrimaryAP returns the primary non-mesh AP node (or the first AP with an SSH host/IP).
func (s *SiteConfig) PrimaryAP() (APNode, bool) {
	if s == nil || len(s.APNodes) == 0 {
		return APNode{}, false
	}
	for _, ap := range s.APNodes {
		if !ap.IsMesh && (ap.SSHHost != "" || ap.IP != "") {
			return ap, true
		}
	}
	for _, ap := range s.APNodes {
		if ap.SSHHost != "" || ap.IP != "" {
			return ap, true
		}
	}
	return s.APNodes[0], true
}

// PrimaryAPSSHTarget returns "user@host" for the primary AP, or "" if unconfigured.
func (s *SiteConfig) PrimaryAPSSHTarget() string {
	ap, ok := s.PrimaryAP()
	if !ok {
		return ""
	}
	host := ap.SSHHost
	if host == "" {
		host = ap.IP
	}
	if host == "" {
		return ""
	}
	user := ap.SSHUser
	if user == "" {
		user = "root"
	}
	return user + "@" + host
}

// PrimaryAPSourceLabel returns a human-readable source string for /api/v1/radios.
func (s *SiteConfig) PrimaryAPSourceLabel() string {
	ap, ok := s.PrimaryAP()
	if !ok {
		return "AP / iwinfo"
	}
	label := ap.Model
	if label == "" {
		label = ap.Name
	}
	if label == "" {
		label = "AP"
	}
	if ap.IP != "" {
		return fmt.Sprintf("%s (%s) / iwinfo", label, ap.IP)
	}
	return label + " / iwinfo"
}

// APByMAC looks up an AP node by MAC address (case-insensitive).
func (s *SiteConfig) APByMAC(mac string) (APNode, bool) {
	if s == nil {
		return APNode{}, false
	}
	ap, ok := s.apByMAC[normalizeMAC(mac)]
	return ap, ok
}

// ClassifyRadioIface maps a wireless interface name using APNodes radio rules.
func (s *SiteConfig) ClassifyRadioIface(ifname string) (uplink, band, ssid string, matched bool) {
	if s != nil {
		for _, ap := range s.APNodes {
			for _, r := range ap.Radios {
				if r.Ifname != "" && r.Ifname == ifname {
					return r.UplinkNode, r.Band, r.SSID, true
				}
			}
		}
		for _, ap := range s.APNodes {
			for _, r := range ap.Radios {
				if r.IfnamePrefix != "" && strings.HasPrefix(ifname, r.IfnamePrefix) {
					return r.UplinkNode, r.Band, r.SSID, true
				}
			}
		}
	}
	if ap, ok := s.PrimaryAP(); ok && ap.ID != "" {
		return ap.ID, "wired", "LAN", false
	}
	return "ap-main", "wired", "LAN", false
}

// FindRadioIfaceBySSID returns the configured radio ifname for an SSID, if any.
func (s *SiteConfig) FindRadioIfaceBySSID(ssid string) string {
	if s == nil || ssid == "" {
		return ""
	}
	for _, ap := range s.APNodes {
		for _, r := range ap.Radios {
			if r.Ifname != "" && r.SSID == ssid {
				return r.Ifname
			}
		}
	}
	return ""
}

// ResolveMeshBackhaulAP returns the mesh APNode whose RadioMACPrefix matches mac.
func (s *SiteConfig) ResolveMeshBackhaulAP(mac string) (APNode, bool) {
	if s == nil {
		return APNode{}, false
	}
	lower := strings.ToLower(strings.TrimSpace(mac))
	for _, ap := range s.APNodes {
		if ap.IsMesh && ap.RadioMACPrefix != "" && strings.Contains(lower, ap.RadioMACPrefix) {
			return ap, true
		}
	}
	return APNode{}, false
}

// IsMeshUplinkNode reports whether an uplinkNode ID belongs to a mesh satellite AP.
func (s *SiteConfig) IsMeshUplinkNode(uplinkNode string) bool {
	if s == nil || uplinkNode == "" {
		return false
	}
	for _, ap := range s.APNodes {
		if ap.IsMesh && ap.ID == uplinkNode {
			return true
		}
	}
	return false
}

// AllInfraMACs returns a deduplicated sorted list of all infrastructure MAC addresses.
func (s *SiteConfig) AllInfraMACs() []string {
	if s == nil || len(s.infraMACSet) == 0 {
		return nil
	}
	out := make([]string, 0, len(s.infraMACSet))
	for m := range s.infraMACSet {
		out = append(out, m)
	}
	sort.Strings(out)
	return out
}

// IsInfraMAC reports whether mac is a configured infrastructure/AP MAC or matches InfraMACMasks.
func (s *SiteConfig) IsInfraMAC(mac string) bool {
	if s == nil {
		return false
	}
	norm := normalizeMAC(mac)
	if norm == "" {
		return false
	}
	if s.infraMACSet[norm] {
		return true
	}
	hw, err := net.ParseMAC(norm)
	if err != nil || len(hw) != 6 {
		return false
	}
	for _, pair := range s.InfraMACMasks {
		mask, _ := net.ParseMAC(pair[0])
		want, _ := net.ParseMAC(pair[1])
		if len(mask) != 6 || len(want) != 6 {
			continue
		}
		match := true
		for i := range hw {
			if hw[i]&mask[i] != want[i] {
				match = false
				break
			}
		}
		if match {
			return true
		}
	}
	return false
}

// IsOwnRadioBSSID reports whether a scanned wireless BSSID belongs to this site's own APs.
func (s *SiteConfig) IsOwnRadioBSSID(mac string) bool {
	if s == nil {
		return false
	}
	m := strings.ToLower(strings.TrimSpace(mac))
	if idx := strings.IndexByte(m, '('); idx != -1 {
		m = m[:idx]
	}
	for _, ap := range s.APNodes {
		if ap.RadioMACPrefix != "" && strings.Contains(m, ap.RadioMACPrefix) {
			return true
		}
	}
	return s.IsInfraMAC(m)
}
