package ops

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/netip"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"homelab-agent/internal/httpx"
)

var (
	traceHostRe = regexp.MustCompile(`^[a-zA-Z0-9]([a-zA-Z0-9-]{0,62})(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,62}))*$`)
	MDNSArgs    = []string{"-a", "-r", "-t", "-p", "-k"}
)

type TraceHop struct {
	TTL   int      `json:"ttl"`
	IP    string   `json:"ip,omitempty"`
	Ms    *float64 `json:"ms,omitempty"`
	Scope string   `json:"scope,omitempty"` // lan | cgnat | public
	Lost  bool     `json:"lost,omitempty"`
}

func TraceArgs(target string, v6 bool) []string {
	fam := "-4"
	if v6 {
		fam = "-6"
	}
	return []string{fam, "-n", "-q", "1", "-w", "1", "-m", "24", target}
}

func ParseTraceHop(line string) (TraceHop, bool) {
	f := strings.Fields(line)
	if len(f) < 2 {
		return TraceHop{}, false
	}
	ttl, err := strconv.Atoi(f[0])
	if err != nil || ttl < 1 || ttl > 64 {
		return TraceHop{}, false
	}
	hop := TraceHop{TTL: ttl}
	if f[1] == "*" {
		hop.Lost = true
		return hop, true
	}
	addr, err := netip.ParseAddr(f[1])
	if err != nil {
		return TraceHop{}, false
	}
	hop.IP = addr.String()
	switch {
	case addr.IsPrivate() || addr.IsLinkLocalUnicast() || addr.IsLoopback():
		hop.Scope = "lan"
	case notifyCGNATPrefix.Contains(addr):
		hop.Scope = "cgnat"
	default:
		hop.Scope = "public"
	}
	if len(f) >= 4 && f[3] == "ms" {
		if ms, err := strconv.ParseFloat(f[2], 64); err == nil {
			hop.Ms = &ms
		}
	}
	return hop, true
}

func HandleTraceroute(w http.ResponseWriter, r *http.Request, slot chan struct{}, run ToolExecFn) {
	if r.Method != http.MethodGet {
		httpx.WriteAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
		return
	}
	flusher, ok := w.(http.Flusher)
	target := strings.TrimSpace(r.URL.Query().Get("target"))
	addr, ipErr := netip.ParseAddr(target)
	if !ok || len(target) > 253 || ipErr != nil && !traceHostRe.MatchString(target) {
		httpx.WriteAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "目标需为域名或 IP 地址")
		return
	}
	if !TrySlot(slot) {
		WriteBusy(w, "已有路由追踪在进行")
		return
	}
	defer func() { <-slot }()
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	send := func(v any) {
		b, _ := json.Marshal(v)
		_, _ = fmt.Fprintf(w, "data: %s\n\n", b)
		flusher.Flush()
	}
	send(map[string]any{"start": target})
	hops := 0
	_, err := run(r.Context(), ToolCmd{
		Class: "probe", Name: "traceroute", Args: TraceArgs(target, ipErr == nil && addr.Is6()),
		Timeout: 35 * time.Second, MaxOut: 16 << 10, OnLine: func(line string) {
			if hop, ok := ParseTraceHop(line); ok && hops < 32 {
				hops++
				send(map[string]any{"hop": hop})
			}
		},
	})
	if r.Context().Err() != nil {
		return
	}
	end := map[string]any{"end": "done", "hops": hops}
	switch {
	case err == ErrToolBusy:
		end["end"] = "busy"
	case err == ErrToolTimeout:
		end["end"] = "timeout"
	case err != nil && hops == 0:
		end["end"] = "failed"
	}
	send(end)
}

type MDNSService struct {
	Name    string   `json:"name"`
	Type    string   `json:"type"`
	Host    string   `json:"host,omitempty"`
	Addrs   []string `json:"addrs"`
	Port    int      `json:"port,omitempty"`
	Iface   string   `json:"iface,omitempty"`
	TXTKeys []string `json:"txtKeys,omitempty"`
}

func unescapeAvahi(s string) string {
	if !strings.Contains(s, `\`) {
		return s
	}
	var b []byte
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+3 < len(s) {
			if n, err := strconv.Atoi(s[i+1 : i+4]); err == nil && n < 256 {
				b = append(b, byte(n))
				i += 3
				continue
			}
		}
		b = append(b, s[i])
	}
	return strings.ToValidUTF8(string(b), "")
}

func ParseAvahiBrowse(out string) []MDNSService {
	byKey := map[string]*MDNSService{}
	var order []string
	for _, line := range strings.Split(out, "\n") {
		f := strings.SplitN(line, ";", 10)
		if len(f) < 9 || f[0] != "=" {
			continue
		}
		name, typ := ClipText(unescapeAvahi(f[3]), 96), ClipText(f[4], 64)
		key := name + "|" + typ
		svc := byKey[key]
		if svc == nil {
			if len(byKey) >= 300 {
				continue
			}
			svc = &MDNSService{Name: name, Type: typ, Host: ClipText(f[6], 96), Iface: ClipText(f[1], 16), Addrs: []string{}}
			svc.Port, _ = strconv.Atoi(f[8])
			if len(f) > 9 {
				for _, kv := range strings.Split(f[9], `" "`) {
					k, _, _ := strings.Cut(strings.Trim(kv, `" `), "=")
					if k = ClipText(k, 32); k != "" && len(svc.TXTKeys) < 16 {
						svc.TXTKeys = append(svc.TXTKeys, k)
					}
				}
			}
			byKey[key] = svc
			order = append(order, key)
		}
		if addr, err := netip.ParseAddr(f[7]); err == nil && len(svc.Addrs) < 4 {
			dup := false
			for _, have := range svc.Addrs {
				dup = dup || have == addr.String()
			}
			if !dup {
				svc.Addrs = append(svc.Addrs, addr.String())
			}
		}
	}
	out2 := make([]MDNSService, 0, len(order))
	for _, k := range order {
		out2 = append(out2, *byKey[k])
	}
	sort.SliceStable(out2, func(i, j int) bool {
		if out2[i].Type != out2[j].Type {
			return out2[i].Type < out2[j].Type
		}
		return out2[i].Name < out2[j].Name
	})
	return out2
}

var avahiBrowse = ToolCmd{Class: "probe", Name: "avahi-browse", Args: MDNSArgs, Timeout: 8 * time.Second, MaxOut: 512 << 10}

func HandleMDNS(w http.ResponseWriter, r *http.Request, slot chan struct{}, run ToolExecFn, lookupNames func([]string) map[string]string) {
	if r.Method != http.MethodGet {
		httpx.WriteAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
		return
	}
	if !TrySlot(slot) {
		WriteBusy(w, "已有检测在进行")
		return
	}
	defer func() { <-slot }()
	out, err := run(r.Context(), avahiBrowse)
	if r.Context().Err() != nil {
		return
	}
	services := ParseAvahiBrowse(string(out))
	if err != nil && err != ErrToolTimeout && len(services) == 0 {
		if err == ErrToolBusy {
			WriteBusy(w, "已有检测在进行")
			return
		}
		httpx.WriteAPIError(w, http.StatusBadGateway, httpx.CodeBadGateway, "mDNS 浏览不可用")
		return
	}
	var ips []string
	for _, s := range services {
		ips = append(ips, s.Addrs...)
	}
	names := map[string]string{}
	if lookupNames != nil {
		for ip, n := range lookupNames(ips) {
			if n != "" {
				names[ip] = n
			}
		}
	}
	httpx.WriteJSON(w, map[string]any{"services": services, "names": names, "scannedAt": time.Now().UnixMilli()})
}
