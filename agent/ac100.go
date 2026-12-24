package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"homelab-agent/internal/auth"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type acConfig struct {
	Address, Username, Password string
}

// Owned by the single background prober. Never log an HTTP error containing the session URL.
type acCollector struct {
	cfg      acConfig
	client   *http.Client
	token    string
	retry    time.Time
	rejected bool
}

var (
	acToken       = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
	acConflict    = errors.New("controller in use")
	acRejected    = errors.New("login rejected")
	acUnavailable = errors.New("controller unavailable")
	acExpired     = errors.New("controller session expired")
)

type acResponse struct {
	Code   json.Number `json:"error_code"`
	Result json.RawMessage
	Others struct{ TotalNum *int }
}

func (c *acCollector) request(ctx context.Context, path string, data any) (acResponse, error) {
	var result acResponse
	raw, err := json.Marshal(data)
	if err != nil {
		return result, err
	}
	base := "http://" + c.cfg.Address
	endpoint := base + "/cgi-bin/luci/;stok=" + c.token + path
	body := url.Values{"data": {string(raw)}}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(body))
	if err != nil {
		return result, acUnavailable
	}
	page := "index"
	if c.token == "" {
		page = "login"
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
	req.Header.Set("X-Requested-With", "XMLHttpRequest")
	req.Header.Set("Referer", base+"/webpages/"+page+".html")
	req.Header.Set("Origin", base)
	resp, err := c.client.Do(req)
	if err != nil {
		return result, acUnavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode == 401 || resp.StatusCode == 403 {
		if c.token == "" {
			return result, acRejected
		}
		return result, acExpired
	}
	if c.token != "" && (resp.StatusCode == 302 || resp.StatusCode == 404) {
		return result, acExpired
	}
	if resp.StatusCode != 200 {
		return result, fmt.Errorf("controller HTTP %d", resp.StatusCode)
	}
	raw, err = io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return result, acUnavailable
	}
	if json.Unmarshal(raw, &result) != nil {
		if c.token != "" && strings.Contains(string(raw), "login.html") {
			return result, acExpired
		}
		return result, acUnavailable
	}
	switch result.Code {
	case "0":
		return result, nil
	case "710":
		return result, acConflict
	case "700":
		return result, acRejected
	default:
		if c.token != "" {
			return result, acExpired
		}
		return result, fmt.Errorf("controller login code %s", result.Code)
	}
}

func (c *acCollector) login(ctx context.Context) error {
	const login = "/login?form=login"
	jar, _ := cookiejar.New(nil)
	c.client.Jar = jar
	reply, err := c.request(ctx, login, map[string]string{"method": "get"})
	if err != nil {
		return err
	}
	var challenge struct{ Password []string }
	if json.Unmarshal(reply.Result, &challenge) != nil || len(challenge.Password) != 2 {
		return acUnavailable
	}
	modulus := challenge.Password[0]
	if len(modulus) != 256 || challenge.Password[1] != "010001" {
		return errors.New("unsupported AC100 login key")
	}
	n, ok := new(big.Int).SetString(modulus, 16)
	if !ok || n.Sign() <= 0 || n.BitLen() != 1024 || n.Bit(0) == 0 {
		return errors.New("invalid AC100 login key")
	}
	// AC100 v3 expects an ASCII password followed by zeros in a 128-byte block.
	var block [128]byte
	copy(block[:], c.cfg.Password)
	encrypted := new(big.Int).Exp(new(big.Int).SetBytes(block[:]), big.NewInt(65537), n)
	reply, err = c.request(ctx, login, map[string]any{"method": "login", "params": map[string]string{
		"username": c.cfg.Username, "password": fmt.Sprintf("%0256x", encrypted),
	}})
	if err != nil {
		return err
	}
	var session struct{ Stok string }
	if json.Unmarshal(reply.Result, &session) != nil || !acToken.MatchString(session.Stok) {
		return errors.New("invalid AC100 session response")
	}
	c.token = session.Stok
	return nil
}

type acAP struct {
	APName         string `json:"ap_name"`
	MAC, IP, Model string
	Link           int `json:"link_status"`
	Radios         []struct {
		Radio   string
		Channel int
		Count   int `json:"sta_num"`
	} `json:"radio_info_ret"`
}

type acStation struct {
	MAC, SSID, RSSI string
	AP              string `json:"ap_name"`
	Frequency       string `json:"freq_name"`
	Since           string `json:"acs_time"`
}

func acList[T any](ctx context.Context, c *acCollector, path string, group any) ([]T, error) {
	var rows []T
	for page := 0; page < 100; page++ {
		r, err := c.request(ctx, path, map[string]any{"method": "get", "params": map[string]any{"pageNo": page, "group_id": group}})
		if err != nil {
			return nil, err
		}
		var batch []T
		if json.Unmarshal(r.Result, &batch) != nil || batch == nil || r.Others.TotalNum == nil {
			return nil, errors.New("invalid AC100 list")
		}
		rows = append(rows, batch...)
		if len(rows) == *r.Others.TotalNum {
			return rows, nil
		}
		if len(batch) == 0 || len(rows) > *r.Others.TotalNum {
			break
		}
	}
	return nil, errors.New("incomplete AC100 list")
}

func (c *acCollector) poll(ctx context.Context) ([]APNodeTelemetry, map[string]apClientInfo, error) {
	if c.token == "" {
		if err := c.login(ctx); err != nil {
			return nil, nil, err
		}
	}
	aps, err := acList[acAP](ctx, c, "/admin/ap_status?form=ap_list", 0)
	if err != nil {
		return nil, nil, err
	}
	stations, err := acList[acStation](ctx, c, "/admin/ac_wstation?form=wsta_list", "0")
	if err != nil {
		return nil, nil, err
	}
	return acSnapshot(aps, stations, time.Now())
}

func acSnapshot(aps []acAP, stations []acStation, now time.Time) ([]APNodeTelemetry, map[string]apClientInfo, error) {
	nodes := make([]APNodeTelemetry, 0, len(aps))
	ids := make(map[string]string)
	for _, ap := range aps {
		mac := auth.NormalizeMAC(ap.MAC)
		if mac == "" || ap.APName == "" {
			return nil, nil, errors.New("invalid AC100 AP")
		}
		n := APNodeTelemetry{ID: "ap-" + strings.ReplaceAll(strings.ToLower(mac), ":", "-"), MAC: mac, IP: ap.IP, Name: ap.APName, Model: ap.Model, Online: ap.Link == 1}
		if _, dup := ids[ap.APName]; dup {
			ids[ap.APName] = "" // Station rows identify their AP only by name.
		} else {
			ids[ap.APName] = n.ID
		}
		for _, radio := range ap.Radios {
			label := formatRadioChannelLabel(RadioTelemetry{Channel: radio.Channel})
			switch {
			case strings.Contains(radio.Radio, "2.4GHz"):
				n.Channel24g, n.Clients24g = label, radio.Count
			case strings.Contains(radio.Radio, "5.0GHz"), strings.Contains(radio.Radio, "(5GHz)"):
				n.Channel5g, n.Clients5g = label, radio.Count
			}
		}
		nodes = append(nodes, n)
	}
	clients := make(map[string]apClientInfo, len(stations))
	for _, s := range stations {
		mac := auth.NormalizeMAC(s.MAC)
		if mac == "" {
			continue
		}
		v := apClientInfo{Online: true, SSID: s.SSID, UplinkNode: ids[s.AP]}
		switch s.Frequency {
		case "2.4GHz":
			v.Band = "2.4g"
		case "5.0GHz", "5GHz":
			v.Band = "5g"
		}
		if dbm, err := strconv.Atoi(s.RSSI); err == nil && dbm < 0 && dbm >= -127 {
			v.SignalDbm = dbm
		}
		if since, err := time.ParseInLocation(time.DateTime, s.Since, cstZone); err == nil && since.Before(now) {
			v.UptimeSec = int64(now.Sub(since).Seconds())
		}
		clients[mac] = v
	}
	return nodes, clients, nil
}

func (a *Agent) refreshAC100() {
	c := &a.wireless.ac
	path := filepath.Join(a.life.cfg.DataDir, "ac100.json")
	var cfg acConfig
	info, err := os.Lstat(path)
	if err == nil {
		if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 || info.Size() > 4096 {
			err = errors.New("ac100.json must be a private file")
		} else {
			b, readErr := os.ReadFile(path)
			if readErr != nil || json.Unmarshal(b, &cfg) != nil || cfg.Username == "" || len(cfg.Username) > 15 ||
				len(cfg.Password) < 6 || len(cfg.Password) > 15 || strings.IndexFunc(cfg.Password, func(r rune) bool { return r < 32 || r > 126 }) >= 0 ||
				!net.ParseIP(cfg.Address).IsPrivate() || !a.siteConfig().IsLANHostIP(net.ParseIP(cfg.Address)) {
				err = errors.New("invalid ac100.json")
			}
		}
	}
	if os.IsNotExist(err) && c.client == nil {
		return
	}
	if err != nil || cfg != c.cfg || c.client == nil {
		*c = acCollector{cfg: cfg, client: &http.Client{
			Transport:     &http.Transport{DisableKeepAlives: true},
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		}}
	}
	var nodes []APNodeTelemetry
	var clients map[string]apClientInfo
	state := "online"
	if os.IsNotExist(err) {
		*c = acCollector{}
		state = ""
	} else if err != nil {
		state = "config"
	} else {
		if c.rejected || time.Now().Before(c.retry) {
			return
		}
		ctx, cancel := context.WithTimeout(a.life.ctx, 8*time.Second)
		defer cancel()
		nodes, clients, err = c.poll(ctx)
		if err != nil {
			state = "unavailable"
			switch err {
			case acRejected:
				c.rejected = true
				state = "login"
			case acConflict:
				c.token = ""
				state = "busy"
				c.retry = time.Now().Add(time.Minute)
			case acExpired:
				c.token = ""
			default:
				c.retry = time.Now().Add(30 * time.Second)
			}
		}
	}
	a.wireless.mu.Lock()
	changed := a.wireless.acState != state
	a.wireless.acState, a.wireless.acNodes, a.wireless.apClients = state, nodes, clients
	if err == nil {
		a.wireless.apLastOk = time.Now()
	} else {
		a.wireless.apLastOk = time.Time{}
	}
	a.wireless.mu.Unlock()
	if changed && err != nil && state != "" {
		log.Printf("AC100: %v", err)
	}
	if changed || a.uiActive() {
		a.triggerTelemetryRefresh()
	}
}
