package traffic

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"homelab-agent/internal/model"
)

const AuditRetentionDays = 90

// ClientEvent records a physical device connectivity or roaming transition.
type ClientEvent struct {
	Ts          int64  `json:"ts"`
	Time        string `json:"time"`
	MAC         string `json:"mac"`
	IP          string `json:"ip,omitempty"`
	Name        string `json:"name"`
	Kind        string `json:"kind"` // online | offline | roam | ip_change
	Detail      string `json:"detail"`
	Uplink      string `json:"uplink,omitempty"`
	SSID        string `json:"ssid,omitempty"`
	Band        string `json:"band,omitempty"`
	RSSIDbm     int    `json:"rssiDbm,omitempty"`
	DurationSec int64  `json:"durationSec,omitempty"`
}

type ClientLiveTrack struct {
	Online              bool
	OnlineSince         int64
	LastSeen            int64
	FirstSeen           int64
	PendingOfflineSince int64
	PendingRoamSSID     string
	PendingRoamSince    int64
	IP                  string
	Name                string
	Uplink              string
	SSID                string
	Band                string
	LastRSSI            int
}

type ClientAuditMeta struct {
	FirstSeen   int64 `json:"firstSeen"`
	LastSeen    int64 `json:"lastSeen"`
	OnlineSince int64 `json:"onlineSince"`
}

// ClientAuditStore persists 90 days of debounced online/offline/roam/IP-change events on NVMe.
// ClientEventsInRAM bounds the in-memory log; the disk keeps the full 90 days.
const ClientEventsInRAM = 4000

type ClientAuditStore struct {
	path      string
	startedAt time.Time

	Mu             sync.RWMutex
	initialized    bool
	lastPrune      time.Time
	Tracks         map[string]*ClientLiveTrack
	Events         []ClientEvent // newest at end, capped in RAM to last 4000 events (full 90d on disk)
	OnEvents       func([]ClientEvent)
	BeforeLocked   func()
	OnChangeLocked func()
}

func NewClientAuditStoreWithMode(dataDir string, sqliteOnly bool) *ClientAuditStore {
	s := &ClientAuditStore{
		path:      filepath.Join(dataDir, "client-events.ndjson"),
		startedAt: time.Now(),
		Tracks:    make(map[string]*ClientLiveTrack, 48),
		Events:    make([]ClientEvent, 0, 256),
	}
	if !sqliteOnly {
		s.loadFromDisk()
	}
	return s
}

func (s *ClientAuditStore) Attach(onChange, beforeLocked func()) {
	s.OnChangeLocked = onChange
	s.BeforeLocked = beforeLocked
}

func (s *ClientAuditStore) syncIn() {
	if s != nil && s.BeforeLocked != nil {
		s.Mu.Lock()
		s.BeforeLocked()
		s.Mu.Unlock()
	}
}

func (s *ClientAuditStore) notifyLocked() {
	if s.OnChangeLocked != nil {
		s.OnChangeLocked()
	}
}

func formatDurationBrief(sec int64) string {
	if sec < 60 {
		return fmt.Sprintf("%ds", sec)
	}
	m := sec / 60
	if m < 60 {
		return fmt.Sprintf("%dm", m)
	}
	h := m / 60
	rm := m % 60
	if h < 24 {
		if rm == 0 {
			return fmt.Sprintf("%dh", h)
		}
		return fmt.Sprintf("%dh %dm", h, rm)
	}
	d := h / 24
	rh := h % 24
	return fmt.Sprintf("%dd %dh", d, rh)
}

func (s *ClientAuditStore) loadFromDisk() {
	f, err := os.Open(s.path)
	if err != nil {
		return
	}
	defer f.Close()

	cutoff := time.Now().Add(-time.Duration(AuditRetentionDays) * 24 * time.Hour).Unix()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64*1024), 512*1024)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var ev ClientEvent
		if json.Unmarshal([]byte(line), &ev) != nil || ev.Ts < cutoff || ev.MAC == "" {
			continue
		}
		s.Events = append(s.Events, ev)
		if len(s.Events) > 4096 {
			s.Events = s.Events[len(s.Events)-ClientEventsInRAM:]
		}
		if len(s.Tracks) > 512 {
			s.pruneTracks(time.Now().Unix())
		}
		mac := strings.ToUpper(ev.MAC)
		tr, ok := s.Tracks[mac]
		if !ok {
			tr = &ClientLiveTrack{FirstSeen: ev.Ts, LastSeen: ev.Ts}
			s.Tracks[mac] = tr
		}
		if tr.FirstSeen == 0 || ev.Ts < tr.FirstSeen {
			tr.FirstSeen = ev.Ts
		}
		if ev.Ts > tr.LastSeen {
			tr.LastSeen = ev.Ts
		}
	}
	if len(s.Events) > ClientEventsInRAM {
		s.Events = append([]ClientEvent(nil), s.Events[len(s.Events)-ClientEventsInRAM:]...)
	}
	s.pruneTracks(time.Now().Unix())
	s.lastPrune = time.Now()
}

// appendEventsLocked appends events to the in-memory ring.
// When SQLite persistence (OnEvents) is active, returns a copy for lock-free DB sync
// and skips legacy client-events.ndjson writes completely.
func (s *ClientAuditStore) appendEventsLocked(evs []ClientEvent) ([]ClientEvent, func([]ClientEvent)) {
	if len(evs) == 0 {
		return nil, nil
	}
	s.Events = append(s.Events, evs...)
	if len(s.Events) > ClientEventsInRAM {
		s.Events = append([]ClientEvent(nil), s.Events[len(s.Events)-ClientEventsInRAM:]...)
	}
	s.notifyLocked()
	if s.OnEvents != nil {
		return append([]ClientEvent(nil), evs...), s.OnEvents
	}
	_ = os.MkdirAll(filepath.Dir(s.path), 0o755)
	f, err := os.OpenFile(s.path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return nil, nil
	}
	for _, ev := range evs {
		if b, err := json.Marshal(ev); err == nil {
			_, _ = f.Write(b)
			_, _ = f.Write([]byte{'\n'})
		}
	}
	_ = f.Close()
	if time.Since(s.lastPrune) > 24*time.Hour {
		s.pruneDiskLocked()
		s.lastPrune = time.Now()
	}
	return nil, nil
}

func (s *ClientAuditStore) pruneTracks(now int64) {
	for mac, tr := range s.Tracks {
		if !tr.Online && max(tr.LastSeen, tr.FirstSeen) < now-30*86400 {
			delete(s.Tracks, mac)
		}
	}
	if len(s.Tracks) <= 512 {
		return
	}
	keys := make([]string, 0, len(s.Tracks))
	for k := range s.Tracks {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		a, b := s.Tracks[keys[i]], s.Tracks[keys[j]]
		if a.Online != b.Online {
			return a.Online
		}
		if a.LastSeen != b.LastSeen {
			return a.LastSeen > b.LastSeen
		}
		return keys[i] < keys[j]
	})
	for _, k := range keys[512:] {
		delete(s.Tracks, k)
	}
}

// Stream to a sibling file. Never replace a valid archive with a short write.
func DurableReplace(path string, write func(io.Writer) error) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, "*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err = f.Chmod(0644); err == nil {
		err = write(f)
	}
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err = os.Rename(f.Name(), path); err != nil {
		return err
	}
	d, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}

func (s *ClientAuditStore) pruneDiskLocked() {
	cutoff := time.Now().Add(-AuditRetentionDays * 24 * time.Hour).Unix()
	f, err := os.Open(s.path)
	if err != nil {
		return
	}
	defer f.Close()
	err = DurableReplace(s.path, func(w io.Writer) error {
		out := bufio.NewWriter(w)
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 64<<10), 512<<10)
		for sc.Scan() {
			var ev ClientEvent
			if json.Unmarshal(sc.Bytes(), &ev) == nil && ev.Ts >= cutoff {
				if _, err := out.Write(sc.Bytes()); err != nil {
					return err
				}
				if err := out.WriteByte('\n'); err != nil {
					return err
				}
			}
		}
		if err := sc.Err(); err != nil {
			return err
		}
		return out.Flush()
	})
	if err != nil {
		log.Printf("client audit prune failed: %v", err)
	}
}

func isWiredFallbackSSID(ssid string) bool {
	return strings.Contains(ssid, "有线直连")
}

func ClientDisplayName(c model.ClientTelemetry) string {
	if s := strings.TrimSpace(c.Alias); s != "" {
		return s
	}
	if s := strings.TrimSpace(c.DiscoveredName); s != "" {
		return s
	}
	if s := strings.TrimSpace(c.Hostname); s != "" {
		return s
	}
	if s := strings.TrimSpace(c.IP); s != "" {
		return s
	}
	return c.MAC
}

func (s *ClientAuditStore) QueryEvents(mac, ip string, sinceUnix int64, limit int) ([]ClientEvent, ClientAuditMeta) {
	s.syncIn()
	normMAC := strings.ToUpper(strings.TrimSpace(mac))
	normIP := strings.TrimSpace(ip)
	if limit <= 0 {
		limit = 150
	}

	s.Mu.RLock()
	defer s.Mu.RUnlock()

	var meta ClientAuditMeta
	if normMAC != "" {
		if tr, ok := s.Tracks[normMAC]; ok {
			meta = ClientAuditMeta{
				FirstSeen:   tr.FirstSeen,
				LastSeen:    tr.LastSeen,
				OnlineSince: tr.OnlineSince,
			}
		}
	}

	out := make([]ClientEvent, 0, 32)
	for i := len(s.Events) - 1; i >= 0 && len(out) < limit; i-- {
		ev := s.Events[i]
		if ev.Ts < sinceUnix {
			break
		}
		if normMAC != "" && strings.ToUpper(ev.MAC) != normMAC {
			continue
		}
		if normMAC == "" && normIP != "" && ev.IP != normIP {
			continue
		}
		out = append(out, ev)
	}
	return out, meta
}

// EventsBetween returns every event in [sinceUnix, untilUnix] still held in RAM,
// newest first, for one MAC or for all of them. full reports that older events
// were pushed out of RAM; oldest is then the first second still covered.
func (s *ClientAuditStore) EventsBetween(mac string, sinceUnix, untilUnix int64) (out []ClientEvent, full bool, oldest int64) {
	s.syncIn()
	mac = strings.ToUpper(strings.TrimSpace(mac))
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	for i := len(s.Events) - 1; i >= 0; i-- {
		ev := s.Events[i]
		if ev.Ts < sinceUnix || ev.Ts > untilUnix || mac != "" && strings.ToUpper(ev.MAC) != mac {
			continue
		}
		out = append(out, ev)
	}
	if len(s.Events) >= ClientEventsInRAM {
		return out, true, s.Events[0].Ts
	}
	return out, false, 0
}

func (s *ClientAuditStore) StorageBytes() int64 {
	if fi, err := os.Stat(s.path); err == nil {
		return fi.Size()
	}
	return 0
}
