package main

import (
	"bytes"
	"compress/gzip"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"homelab-agent/internal/config"
	"homelab-agent/internal/httpx"
)

var tailscaleCGNAT = func() *net.IPNet {
	_, ipNet, err := net.ParseCIDR("100.64.0.0/10")
	if err != nil {
		panic(err)
	}
	return ipNet
}()

func gzipBytes(raw []byte) []byte {
	var buf bytes.Buffer
	gz := telemetryGzipPool.Get().(*gzip.Writer)
	gz.Reset(&buf)
	_, _ = gz.Write(raw)
	_ = gz.Close()
	gz.Reset(io.Discard)
	telemetryGzipPool.Put(gz)
	return buf.Bytes()
}

// isLANClientIP reports whether ipStr is inside the configured site LANSubnet
// (or any RFC1918 private IPv4 block when LANSubnet is unconfigured).
func isLANClientIP(ipStr string, site *config.SiteConfig) bool {
	ip := net.ParseIP(strings.TrimSpace(ipStr))
	if ip == nil {
		return false
	}
	return site.ContainsLANIP(ip)
}

// isPrivateClientIPForSite reports whether ipStr is loopback, inside the site LANSubnet
// (or RFC1918 fallback), or inside Tailscale CGNAT (100.64.0.0/10).
func isPrivateClientIPForSite(ipStr string, site *config.SiteConfig) bool {
	ip := net.ParseIP(strings.TrimSpace(ipStr))
	if ip == nil {
		return false
	}
	if ip.IsLoopback() {
		return true
	}
	if site.ContainsLANIP(ip) {
		return true
	}
	if ip4 := ip.To4(); ip4 != nil && tailscaleCGNAT.Contains(ip4) {
		return true
	}
	return false
}

func isSameOrigin(rawOrigin string, r *http.Request) bool {
	if rawOrigin == "" {
		return false
	}
	u, err := url.Parse(rawOrigin)
	if err != nil || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery {
		return false
	}
	expectedProto := "http"
	if strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") || r.TLS != nil {
		expectedProto = "https"
	}
	if !strings.EqualFold(u.Scheme, expectedProto) {
		return false
	}
	return strings.EqualFold(u.Host, r.Host)
}

func isSpeedHostAllowed(method, p string) bool {
	if !strings.HasPrefix(p, "/api/") {
		return method == http.MethodGet || method == http.MethodHead
	}
	if method == http.MethodGet || method == http.MethodHead {
		return p == "/api/v1/health" ||
			p == "/api/v1/lan-speed/ping" ||
			p == "/api/v1/lan-speed/down" ||
			p == "/api/v1/speedtest" ||
			p == "/api/v1/speedtest/stream" ||
			p == "/api/v1/speed-history" ||
			p == "/api/v1/floorplan/pins"
	}
	if method == http.MethodPost {
		return p == "/api/v1/lan-speed/up" || p == "/api/v1/speedtest"
	}
	return false
}

const (
	speedHostRateWindow      = 60 * time.Second
	speedHostGlobalBurst     = 2
	speedHostPerClientWindow = 60 * time.Second
)

type speedHostLimiter struct {
	mu           sync.Mutex
	perClient    map[string]time.Time
	globalEvents map[string][]time.Time
}

func newSpeedHostLimiter() *speedHostLimiter {
	return &speedHostLimiter{
		perClient:    make(map[string]time.Time),
		globalEvents: make(map[string][]time.Time),
	}
}

func (l *speedHostLimiter) allow(endpoint, clientIP string, now time.Time) (bool, int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	key := endpoint + "|" + clientIP
	if last, ok := l.perClient[key]; ok {
		if rem := speedHostPerClientWindow - now.Sub(last); rem > 0 {
			sec := int(rem.Seconds()) + 1
			if sec < 1 {
				sec = 1
			}
			return false, sec
		}
	}
	cutoff := now.Add(-speedHostRateWindow)
	events := l.globalEvents[endpoint]
	kept := events[:0]
	for _, ts := range events {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= speedHostGlobalBurst {
		l.globalEvents[endpoint] = kept
		rem := speedHostRateWindow - now.Sub(kept[0])
		sec := int(rem.Seconds()) + 1
		if sec < 1 {
			sec = 1
		}
		return false, sec
	}
	if len(l.perClient) > 256 {
		for k, ts := range l.perClient {
			if now.Sub(ts) > speedHostPerClientWindow {
				delete(l.perClient, k)
			}
		}
	}
	l.perClient[key] = now
	l.globalEvents[endpoint] = append(kept, now)
	return true, 0
}

// clientIPHop returns the canonical validated client IP and whether the request
// arrived directly from loopback without a valid X-Forwarded-For hop.
func clientIPHop(r *http.Request) (string, bool) {
	return httpx.ClientIPHop(r)
}

// clientIP is the single canonical validated client IP extractor.
func clientIP(r *http.Request) string {
	return httpx.ClientIP(r)
}

// requestClientIP delegates to clientIP for existing route call sites.
func requestClientIP(r *http.Request) string {
	return httpx.ClientIP(r)
}

// siteConfigCorrupt reports whether activeSite() failed to parse and must fail closed.
func siteConfigCorrupt(site *config.SiteConfig) bool {
	return site != nil && site.IsCorrupt()
}

func securityMiddleware(next http.Handler) http.Handler {
	speedLimiter := newSpeedHostLimiter()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		site := activeSite()
		ip, direct := clientIPHop(r)
		host := config.NormalizeHost(r.Host)
		// A local TLS terminator must append its actual peer to X-Forwarded-For.
		// Extra VPN addresses grant access only to this host, never LAN membership.
		allowed := isPrivateClientIPForSite(ip, site)
		clients, extra := site.HTTPSProxyClients[host]
		subnets, restricted := site.HTTPSProxySubnets[host]
		if (extra || restricted) && !site.IsCorrupt() {
			_, peer := httpx.DirectPeerIP(r)
			if !peer.IsLoopback() || direct {
				writeAPIError(w, http.StatusForbidden, httpx.CodeForbidden, "local proxy required")
				return
			}
			if proto := r.Header.Get("X-Forwarded-Proto"); proto != "" && !strings.EqualFold(proto, "https") {
				writeAPIError(w, http.StatusForbidden, httpx.CodeForbidden, "HTTPS required")
				return
			}
			// Pin the public scheme for exact Origin checks and Secure cookies.
			r.Header.Set("X-Forwarded-Proto", "https")
			if restricted {
				addr, _ := netip.ParseAddr(ip)
				allowed = addr.IsPrivate() && slices.ContainsFunc(subnets, func(p netip.Prefix) bool {
					return p == p.Masked() && p.Addr().IsPrivate() && p.Contains(addr)
				})
			} else {
				allowed = allowed || net.ParseIP(ip).IsPrivate() && slices.Contains(clients, ip)
			}
		}
		if !allowed {
			if restricted {
				writeAPIError(w, http.StatusForbidden, httpx.CodeForbidden, "client outside allowed console subnets")
				return
			}
			writeAPIError(w, http.StatusForbidden, httpx.CodeForbidden, "access restricted to home LAN and Tailscale")
			return
		}
		// 1b. Fail closed when site.json is corrupt: refuse all /api/v1/ management requests except GET/HEAD /api/v1/health.
		if siteConfigCorrupt(site) && strings.HasPrefix(r.URL.Path, "/api/v1/") {
			if r.URL.Path == "/api/v1/health" && (r.Method == http.MethodGet || r.Method == http.MethodHead) {
				next.ServeHTTP(w, r)
				return
			}
			writeAPIError(w, http.StatusServiceUnavailable, httpx.CodeSiteConfigCorrupt, "站点配置文件损坏，已拒绝访问")
			return
		}
		// Bound non-upload mutating request bodies to 4 MiB to protect router RAM
		if strings.HasPrefix(r.URL.Path, "/api/") && r.URL.Path != "/api/v1/lan-speed/up" && r.URL.Path != "/api/v1/files/upload" &&
			(r.Method == http.MethodPost || r.Method == http.MethodPut || r.Method == http.MethodPatch) {
			r.Body = http.MaxBytesReader(w, r.Body, 4<<20)
		}

		// 2. Scope speedtest hosts strictly to LAN speedtest + read-only history (zero admin, write-history, or proxy-mutating surface)
		if !site.IsAllowedHost(r.Host) {
			writeAPIError(w, http.StatusForbidden, httpx.CodeForbidden, "unrecognized console host")
			return
		}
		isSpeedHost := site.IsSpeedHost(r.Host)
		if isSpeedHost && !isSpeedHostAllowed(r.Method, r.URL.Path) {
			writeAPIError(w, http.StatusForbidden, httpx.CodeForbidden, "forbidden on speedtest host")
			return
		}

		// 3. Exact same-origin CSRF protection for all mutating API requests AND side-effecting SSE triggers
		isSideEffect := strings.HasPrefix(r.URL.Path, "/api/") && (r.Method != http.MethodGet && r.Method != http.MethodHead || strings.HasSuffix(r.URL.Path, "/stream"))
		if isSideEffect {
			origin := r.Header.Get("Origin")
			if !(origin == "" && r.Method == http.MethodGet && r.Header.Get("Sec-Fetch-Site") == "same-origin") && !isSameOrigin(origin, r) {
				writeAPIError(w, http.StatusForbidden, httpx.CodeForbidden, "cross-origin request blocked")
				return
			}
			secFetch := r.Header.Get("Sec-Fetch-Site")
			if secFetch != "" && secFetch != "same-origin" && secFetch != "none" {
				writeAPIError(w, http.StatusForbidden, httpx.CodeForbidden, "cross-site request blocked")
				return
			}
		}

		// 4. Rate-limit unauthenticated WAN speedtest triggers on speed host so WAN uplink cannot be saturated
		if isSpeedHost && ((r.Method == http.MethodPost && r.URL.Path == "/api/v1/speedtest") ||
			(r.Method == http.MethodGet && r.URL.Path == "/api/v1/speedtest/stream")) {
			if ok, retrySec := speedLimiter.allow(r.Method+" "+r.URL.Path, ip, time.Now()); !ok {
				w.Header().Set("Retry-After", strconv.Itoa(retrySec))
				writeJSONStatus(w, http.StatusTooManyRequests, map[string]any{
					"ok":            false,
					"error":         "外网测速过于频繁，请稍后再试",
					"retryAfterSec": retrySec,
				})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSONStatus(w http.ResponseWriter, status int, v any) {
	httpx.WriteJSONStatus(w, status, v)
}

func writeAPIError(w http.ResponseWriter, status int, code, msg string) {
	httpx.WriteAPIError(w, status, code, msg)
}

func decodeJSONBody(w http.ResponseWriter, r *http.Request, dst any, maxBytes int64) error {
	return httpx.DecodeJSONBody(w, r, dst, maxBytes)
}

func writeJSON(w http.ResponseWriter, v any) {
	httpx.WriteJSON(w, v)
}

type gzipResponseWriter struct {
	io.Writer
	http.ResponseWriter
}

func (g gzipResponseWriter) Write(b []byte) (int, error) { return g.Writer.Write(b) }

func gzipMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Never double-gzip pre-compressed telemetry, binary speedtest streams, SSE live streams, backup downloads, or raw file streams
		if r.URL.Path == "/api/v1/telemetry" ||
			strings.HasPrefix(r.URL.Path, "/api/v1/lan-speed/") ||
			strings.HasSuffix(r.URL.Path, "/stream") ||
			r.URL.Path == "/api/v1/system/backup" ||
			r.URL.Path == "/api/v1/files/raw" {
			next.ServeHTTP(w, r)
			return
		}
		// Skip gzip for HEAD and Range requests (avoids 206 Content-Length / Content-Range protocol mismatch)
		if r.Method == http.MethodHead || r.Header.Get("Range") != "" {
			w.Header().Add("Vary", "Accept-Encoding")
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Add("Vary", "Accept-Encoding")
		if !acceptsGzip(r) {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Content-Encoding", "gzip")
		gz := gzip.NewWriter(w)
		defer gz.Close()
		next.ServeHTTP(gzipResponseWriter{Writer: gz, ResponseWriter: w}, r)
	})
}
