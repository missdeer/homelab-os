package auth

import (
	"bufio"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"homelab-agent/internal/config"
	"homelab-agent/internal/httpx"
)

// Deps provides host callbacks for authentication evaluation and HTTP routes.
type Deps struct {
	SiteConfig func() *config.SiteConfig
	// LookupMAC replaces the kernel neighbour table in tests. Never back it with DHCP
	// leases: any LAN device can take over the address of a trusted one that is offline.
	LookupMAC   func(ip string) string
	RecordAudit func(category, level, summary string, fields map[string]string)
}

// Decision describes the evaluated authentication state for an HTTP request.
type Decision struct {
	Authenticated bool
	AuthEnabled   bool
	Method        string
	Label         string
}

func (d Deps) site() *config.SiteConfig {
	if d.SiteConfig != nil {
		if s := d.SiteConfig(); s != nil {
			return s
		}
	}
	return config.Default()
}

func (d Deps) audit(category, level, summary string, fields map[string]string) {
	if d.RecordAudit != nil {
		d.RecordAudit(category, level, summary, fields)
	}
}

func (m *Manager) VerifyProxyHeader(cfg *ParsedConfig, r *http.Request) bool {
	if cfg == nil || len(cfg.proxySecret) == 0 {
		// Fail-closed: never trust X-Forwarded-For unless a shared proxy secret is configured and matched.
		return false
	}
	gotHex := strings.TrimSpace(r.Header.Get(ProxyHeaderName))
	got, err := hex.DecodeString(gotHex)
	if err != nil || len(got) != len(cfg.proxySecret) {
		return false
	}
	return subtle.ConstantTimeCompare(got, cfg.proxySecret) == 1
}

// RateLimitClientKey returns the trusted client IP for login rate limiting.
// When X-HL-Proxy is absent or invalid, ignores spoofable X-Forwarded-For and buckets by direct peer IP.
func (m *Manager) RateLimitClientKey(cfg *ParsedConfig, r *http.Request) string {
	ip, isDirectLoopback := httpx.ClientIPHop(r)
	if !isDirectLoopback && m.VerifyProxyHeader(cfg, r) && ip != "" {
		return ip
	}
	if peer, _ := httpx.DirectPeerIP(r); peer != "" {
		return peer
	}
	return "127.0.0.1"
}

func (m *Manager) SignSessionToken(cfg *ParsedConfig, now time.Time, ttl time.Duration) (string, error) {
	nonce := make([]byte, 16)
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	if ttl <= 0 {
		ttl = cfg.EffectiveSessionTTL(false)
	}
	issued := now.Unix()
	exp := now.Add(ttl).Unix()
	payload := fmt.Sprintf("v%d.%d.%d.%s", cfg.sessionVersion, issued, exp, hex.EncodeToString(nonce))
	mac := hmac.New(sha256.New, cfg.sessionSecret)
	_, _ = mac.Write([]byte(payload))
	sig := hex.EncodeToString(mac.Sum(nil))
	return payload + "." + sig, nil
}

func (m *Manager) VerifySessionToken(cfg *ParsedConfig, token string, now time.Time) bool {
	if cfg == nil || !cfg.enabled || cfg.failClosed || len(cfg.sessionSecret) == 0 || token == "" {
		return false
	}
	parts := strings.Split(token, ".")
	if len(parts) != 5 {
		return false
	}
	verStr, ok := strings.CutPrefix(parts[0], "v")
	if !ok {
		return false
	}
	ver, err0 := strconv.Atoi(verStr)
	issued, err1 := strconv.ParseInt(parts[1], 10, 64)
	exp, err2 := strconv.ParseInt(parts[2], 10, 64)
	if err0 != nil || err1 != nil || err2 != nil || ver != cfg.sessionVersion || len(parts[3]) != 32 || len(parts[4]) != 64 {
		return false
	}
	if now.Unix() > exp || issued > now.Unix()+300 {
		return false
	}
	payload := parts[0] + "." + parts[1] + "." + parts[2] + "." + parts[3]
	mac := hmac.New(sha256.New, cfg.sessionSecret)
	_, _ = mac.Write([]byte(payload))
	expected := mac.Sum(nil)
	got, err := hex.DecodeString(parts[4])
	if err != nil || len(got) != len(expected) {
		return false
	}
	return subtle.ConstantTimeCompare(got, expected) == 1
}

func (m *Manager) CheckRateLimit(ip string, now time.Time) (blocked bool, retryAfterSec int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.rateBuckets[ip]
	if !ok {
		return false, 0
	}
	if now.Before(b.lockedUntil) {
		rem := int(b.lockedUntil.Sub(now).Seconds()) + 1
		if rem < 1 {
			rem = 1
		}
		return true, rem
	}
	return false, 0
}

func (m *Manager) RecordLoginFailure(ip string, now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.rateBuckets) > 256 {
		for k, v := range m.rateBuckets {
			if now.After(v.lockedUntil) && (len(v.fails) == 0 || now.Sub(v.fails[len(v.fails)-1]) > RateLimitWindow) {
				delete(m.rateBuckets, k)
			}
		}
	}
	b := m.rateBuckets[ip]
	if b == nil {
		b = &rateBucket{}
		m.rateBuckets[ip] = b
	}
	cutoff := now.Add(-RateLimitWindow)
	kept := b.fails[:0]
	for _, ts := range b.fails {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	kept = append(kept, now)
	b.fails = kept
	if len(b.fails) >= RateLimitMaxFails {
		b.lockedUntil = now.Add(RateLimitCooldown)
		b.fails = nil
	}
}

func (m *Manager) ClearLoginFailures(ip string) {
	m.mu.Lock()
	delete(m.rateBuckets, ip)
	m.mu.Unlock()
}

func lookupARPMAC(ipStr string) string {
	f, err := os.Open("/proc/net/arp")
	if err != nil {
		return ""
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	if !sc.Scan() {
		return ""
	}
	for sc.Scan() {
		fields := strings.Fields(sc.Text())
		if len(fields) < 4 || fields[0] != ipStr || fields[2] == "0x0" {
			continue
		}
		if mac := NormalizeMAC(fields[3]); mac != "" && mac != "00:00:00:00:00:00" {
			return mac
		}
	}
	return ""
}

func resolveClientMAC(ip string, deps Deps) string {
	parsed := net.ParseIP(strings.TrimSpace(ip))
	if parsed == nil || !deps.site().ContainsLANIP(parsed) {
		return ""
	}
	if deps.LookupMAC != nil {
		return NormalizeMAC(deps.LookupMAC(ip))
	}
	return lookupARPMAC(ip)
}

func (m *Manager) matchWhitelist(cfg *ParsedConfig, r *http.Request, deps Deps) (bool, string, string) {
	if cfg == nil || !cfg.enabled || cfg.failClosed {
		return false, "", ""
	}
	// Never trust loopback blindly (host-network containers share 127.0.0.1).
	// Only trust X-Forwarded-For from reverse proxy when X-HL-Proxy matches.
	ip, isDirectLoopback := httpx.ClientIPHop(r)
	if isDirectLoopback || !m.VerifyProxyHeader(cfg, r) {
		return false, "", ""
	}
	if tsIP := NormalizeTailscaleIP(ip); tsIP != "" {
		if label, ok := cfg.whitelistTailscale[tsIP]; ok {
			return true, "whitelist_tailscale", label
		}
	}
	if mac := resolveClientMAC(ip, deps); mac != "" {
		if label, ok := cfg.whitelist[mac]; ok {
			return true, "whitelist", label
		}
	}
	return false, "", ""
}

func (m *Manager) Evaluate(r *http.Request, deps Deps) Decision {
	if m == nil {
		return Decision{Authenticated: true, AuthEnabled: false, Method: "disabled"}
	}
	now := time.Now()
	cfg := m.CurrentConfig(now)
	if cfg == nil || !cfg.enabled {
		return Decision{Authenticated: true, AuthEnabled: false, Method: "disabled"}
	}
	if cfg.failClosed {
		return Decision{Authenticated: false, AuthEnabled: true, Method: "none"}
	}
	if ok, method, label := m.matchWhitelist(cfg, r, deps); ok {
		return Decision{Authenticated: true, AuthEnabled: true, Method: method, Label: label}
	}
	if ck, err := r.Cookie(SessionCookieName); err == nil && m.VerifySessionToken(cfg, ck.Value, now) {
		return Decision{Authenticated: true, AuthEnabled: true, Method: "cookie"}
	}
	return Decision{Authenticated: false, AuthEnabled: true, Method: "none"}
}

func IsExemptPath(p string) bool {
	if !strings.HasPrefix(p, "/api/") {
		return true
	}
	switch p {
	case "/api/v1/health", "/api/v1/auth/status", "/api/v1/auth/login", "/api/v1/auth/logout":
		return true
	}
	return false
}

func isHTTPSRequest(r *http.Request) bool {
	return strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") || r.TLS != nil
}

func clearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   isHTTPSRequest(r),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

func (m *Manager) Middleware(next http.Handler, deps Deps) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if deps.site().IsSpeedHost(r.Host) || IsExemptPath(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		dec := m.Evaluate(r, deps)
		if !dec.Authenticated {
			httpx.WriteJSONStatus(w, http.StatusUnauthorized, map[string]any{
				"ok":           false,
				"error":        "unauthorized",
				"authRequired": true,
			})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (m *Manager) RegisterRoutes(mux *http.ServeMux, deps Deps) {
	mux.HandleFunc("/api/v1/auth/status", func(w http.ResponseWriter, r *http.Request) {
		m.HandleStatus(w, r, deps)
	})
	mux.HandleFunc("/api/v1/auth/login", func(w http.ResponseWriter, r *http.Request) {
		m.HandleLogin(w, r, deps)
	})
	mux.HandleFunc("/api/v1/auth/logout", func(w http.ResponseWriter, r *http.Request) {
		m.HandleLogout(w, r, deps)
	})
	mux.HandleFunc("/api/v1/auth/password", func(w http.ResponseWriter, r *http.Request) {
		m.HandlePassword(w, r, deps)
	})
}

func (m *Manager) HandleStatus(w http.ResponseWriter, r *http.Request, deps Deps) {
	if r.Method != http.MethodGet {
		httpx.WriteAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
		return
	}
	dec := m.Evaluate(r, deps)
	resp := map[string]any{
		"ok":            true,
		"authenticated": dec.Authenticated,
		"authEnabled":   dec.AuthEnabled,
		"method":        dec.Method,
	}
	if dec.Authenticated && dec.Label != "" {
		resp["label"] = dec.Label
	}
	httpx.WriteJSON(w, resp)
}

func (m *Manager) HandleLogin(w http.ResponseWriter, r *http.Request, deps Deps) {
	if r.Method != http.MethodPost {
		httpx.WriteAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
		return
	}
	now := time.Now()
	if m == nil {
		httpx.WriteJSON(w, map[string]any{"ok": true, "authenticated": true, "method": "disabled"})
		return
	}
	cfg := m.CurrentConfig(now)
	if cfg == nil || !cfg.enabled {
		httpx.WriteJSON(w, map[string]any{"ok": true, "authenticated": true, "method": "disabled"})
		return
	}
	if cfg.failClosed {
		msg := "鉴权配置异常，请检查路由器 auth.json"
		if cfg.needsSetup {
			msg = "尚未设置管理密码，请在路由器执行 homelab-agent --init-auth"
		}
		httpx.WriteJSONStatus(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": msg})
		return
	}
	clientIP := m.RateLimitClientKey(cfg, r)
	if blocked, retryAfter := m.CheckRateLimit(clientIP, now); blocked {
		w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
		httpx.WriteJSONStatus(w, http.StatusTooManyRequests, map[string]any{
			"ok":            false,
			"error":         fmt.Sprintf("尝试次数过多，请 %d 秒后再试", retryAfter),
			"retryAfterSec": retryAfter,
		})
		return
	}
	var body struct {
		Password string `json:"password"`
	}
	if err := httpx.DecodeJSONBody(w, r, &body, 4096); err != nil {
		httpx.WriteAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "请求格式错误")
		return
	}
	// Bound concurrent PBKDF2 hashing so a flood cannot saturate the cgroup CPU budget.
	select {
	case m.loginSem <- struct{}{}:
		defer func() { <-m.loginSem }()
	default:
		w.Header().Set("Retry-After", "2")
		httpx.WriteJSONStatus(w, http.StatusTooManyRequests, map[string]any{"ok": false, "error": "登录验证繁忙，请稍后再试"})
		return
	}
	if !m.VerifyPassword(cfg, body.Password) {
		m.RecordLoginFailure(clientIP, now)
		time.Sleep(150 * time.Millisecond)
		httpx.WriteJSONStatus(w, http.StatusUnauthorized, map[string]any{"ok": false, "error": "密码错误"})
		return
	}
	m.ClearLoginFailures(clientIP)
	isWhitelisted, _, _ := m.matchWhitelist(cfg, r, deps)
	ttl := cfg.EffectiveSessionTTL(isWhitelisted)
	token, err := m.SignSessionToken(cfg, now, ttl)
	if err != nil {
		httpx.WriteJSONStatus(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "签发会话失败"})
		return
	}
	maxAge := int(ttl.Seconds())
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   isHTTPSRequest(r),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   maxAge,
	})
	httpx.WriteJSON(w, map[string]any{
		"ok":            true,
		"authenticated": true,
		"method":        "cookie",
		"sessionTtlSec": maxAge,
	})
}

func (m *Manager) HandleLogout(w http.ResponseWriter, r *http.Request, deps Deps) {
	if r.Method != http.MethodPost {
		httpx.WriteAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
		return
	}
	if dec := m.Evaluate(r, deps); dec.Authenticated && dec.AuthEnabled && m != nil {
		if err := m.BumpSessionVersion(); err != nil {
			httpx.WriteAPIError(w, http.StatusInternalServerError, httpx.CodeLogoutFailed, "会话注销失败")
			return
		}
		deps.audit("security", "info", "管理会话注销并失效旧令牌", map[string]string{
			"client": httpx.ClientIP(r),
		})
	}
	clearSessionCookie(w, r)
	httpx.WriteJSON(w, map[string]any{"ok": true})
}

func (m *Manager) HandlePassword(w http.ResponseWriter, r *http.Request, deps Deps) {
	if r.Method != http.MethodPost {
		httpx.WriteAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
		return
	}
	if m == nil {
		httpx.WriteAPIError(w, http.StatusServiceUnavailable, httpx.CodeServiceUnavailable, "鉴权模块未就绪")
		return
	}
	now := time.Now()
	cfg := m.CurrentConfig(now)
	clientIP := m.RateLimitClientKey(cfg, r)
	if blocked, retryAfter := m.CheckRateLimit(clientIP, now); blocked {
		w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
		httpx.WriteJSONStatus(w, http.StatusTooManyRequests, map[string]any{
			"ok":            false,
			"code":          httpx.CodeRateLimited,
			"error":         fmt.Sprintf("尝试次数过多，请 %d 秒后再试", retryAfter),
			"retryAfterSec": retryAfter,
		})
		return
	}
	var body struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}
	if err := httpx.DecodeJSONBody(w, r, &body, 4096); err != nil {
		httpx.WriteAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "请求格式错误")
		return
	}
	select {
	case m.loginSem <- struct{}{}:
		defer func() { <-m.loginSem }()
	default:
		w.Header().Set("Retry-After", "2")
		httpx.WriteAPIError(w, http.StatusTooManyRequests, httpx.CodeBusy, "密码校验繁忙，请稍后再试")
		return
	}
	if err := m.ChangePassword(body.CurrentPassword, body.NewPassword); err != nil {
		log.Printf("auth password change failed: %v", err)
		switch {
		case errors.Is(err, ErrWrongPassword):
			m.RecordLoginFailure(clientIP, now)
			httpx.WriteAPIError(w, http.StatusBadRequest, httpx.CodePasswordChangeFailed, "当前密码错误")
		case errors.Is(err, ErrEmptyPassword):
			m.ClearLoginFailures(clientIP)
			httpx.WriteAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "新密码不能为空")
		case errors.Is(err, ErrPasswordTooShort):
			m.ClearLoginFailures(clientIP)
			httpx.WriteAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "新密码长度至少 8 位")
		case errors.Is(err, ErrDisabled):
			httpx.WriteAPIError(w, http.StatusBadRequest, httpx.CodePasswordChangeFailed, "鉴权未启用或配置异常")
		case errors.Is(err, ErrConflict):
			httpx.WriteAPIError(w, http.StatusConflict, httpx.CodeConflict, "鉴权配置已被并发修改，请重试")
		case errors.Is(err, ErrUnavailable):
			httpx.WriteAPIError(w, http.StatusServiceUnavailable, httpx.CodeServiceUnavailable, "鉴权配置不可用")
		default:
			httpx.WriteAPIError(w, http.StatusInternalServerError, httpx.CodeInternalError, "修改密码失败，请稍后重试")
		}
		return
	}
	m.ClearLoginFailures(clientIP)
	deps.audit("security", "notice", "已修改管理密码并失效旧会话", map[string]string{
		"client": httpx.ClientIP(r),
	})
	clearSessionCookie(w, r)
	httpx.WriteJSON(w, map[string]any{"ok": true})
}
