package ops

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDiscoveryAvahi(t *testing.T) {
	raw := `=;lan;IPv4;Lab\032Printer;_ipp._tcp;local;pr.local;192.0.2.11;631;"ty=Laser 5" "secret=never"
=;lan;IPv4;Lab\032Printer;_ipp._tcp;local;pr.local;192.0.2.12;631;"ty=Laser 6"
=;lan;IPv4;TV;_googlecast._tcp;local;tv.local;192.0.2.13;8009;"fn=测试屏" "md=TV 4K"
=;lan;IPv4;测试屏;_androidtvremote2._tcp;local;tv.local;192.0.2.13;6466;
=;lan;IPv4;Old;_airplay._tcp;local;old.local;192.0.2.14;7000;
=;wan;IPv4;Bad;_airplay._tcp;local;bad.local;192.0.2.15;7000;
=;lan;IPv4;Bad\010Name;_airplay._tcp;local;bad.local;192.0.2.15;7000;`
	before := map[string]string{"192.0.2.11": "a", "192.0.2.12": "b", "192.0.2.13": "c", "192.0.2.14": "d", "192.0.2.15": "e"}
	after := map[string]string{"192.0.2.11": "a", "192.0.2.12": "b", "192.0.2.13": "c", "192.0.2.14": "f", "192.0.2.15": "e"}
	got := mdnsClients(raw, "lan", nil, before, after, nil)
	if len(got) != 3 || got["a"].Name != "Lab Printer" || got["a"].Kind != "printer" || got["a"].Model != "Laser 5" || got["b"].Model != "Laser 6" || got["c"].Name != "测试屏" || got["c"].Kind != "tv" {
		t.Fatalf("bad answers: %+v", got)
	}
	if len(mdnsClients(raw, "lan", nil, before, nil, nil)) != 0 {
		t.Fatal("accepted after disconnect")
	}
	after["192.0.2.11"] = "new"
	if mdnsClients(raw, "lan", nil, after, after, got)["new"].Name != "" {
		t.Fatal("reused a stale answer")
	}
	for _, conflict := range []string{"Other", "测试屏"} {
		withBridge := raw + "\n=;lan;IPv4;" + conflict + ";_hap._tcp;local;tv.local;192.0.2.13;80;\"md=Other model\""
		if mdnsClients(withBridge, "lan", nil, before, after, nil)["c"].Name != "" {
			t.Fatal("bridge ambiguity")
		}
	}
}

func TestDiscoveryAddressLookup(t *testing.T) {
	before := map[string]string{"192.0.2.1": "a", "192.0.2.2": "b", "192.0.2.3": "c", "192.0.2.4": "d", "192.0.2.5": "e", "192.0.2.6": "f", "192.0.2.7": "g", "192.0.2.8": "h", "192.0.2.9": "i"}
	after := map[string]string{"192.0.2.1": "a", "192.0.2.2": "b", "192.0.2.3": "new", "192.0.2.4": "d", "192.0.2.5": "e", "192.0.2.6": "f"}
	first := true
	owners := func() map[string]string {
		if first {
			first = false
			return before
		}
		return after
	}
	cache := map[string]Identity{"old": {IP: "192.0.2.5", Host: "OLD.local", Source: "mDNS"}, "h": {Name: "Recent", Seen: time.Now()}}
	run := func(_ context.Context, cmd ToolCmd) ([]byte, error) {
		if cmd.Name != "avahi-resolve" || cmd.Args[2] != "--" {
			t.Fatal(cmd)
		}
		if cmd.Args[1] == "-a" {
			if len(cmd.Args) != 9 {
				t.Fatalf("queried local, cached or advertised hosts: %v", cmd)
			}
			return []byte("192.0.2.1\tLab-iPad.local\n192.0.2.2 Other.local\n192.0.2.3 Changed.local\n192.0.2.4 bad.invalid\n192.0.2.5 old.local\n192.0.2.6 -bad.local\n"), errors.New("partial response")
		}
		if cmd.Args[1] != "-n" || len(cmd.Args) != 7 || strings.Contains(strings.Join(cmd.Args, " "), "bad") {
			t.Fatal(cmd)
		}
		return []byte("lab-ipad.local 192.0.2.1\nOther.local 192.0.2.22\nChanged.local 192.0.2.3\nold.local 192.0.2.5\n"), nil
	}
	got := resolveMDNS(t.Context(), owners, map[string]bool{"192.0.2.7": true}, cache, map[string]Identity{"i": {}}, run)
	if len(got) != 1 || got["a"].Name != "Lab-iPad" || got["a"].Source != "mDNS" || got["a"].Model != "" {
		t.Fatal(got)
	}
}

func TestDiscoverySSDP(t *testing.T) {
	packet := func(loc string) []byte {
		return []byte("NOTIFY * HTTP/1.1\r\nNT: upnp:rootdevice\r\nNTS: ssdp:alive\r\nUSN: uuid:abc::upnp:rootdevice\r\nLOCATION: " + loc + "\r\n\r\n")
	}
	sender := net.ParseIP("192.0.2.9")
	valid := "http://192.0.2.9:9000/root.xml"
	if loc, udn := ssdpLocation(packet(valid), sender); loc != valid || udn != "uuid:abc" {
		t.Fatal(loc, udn)
	}
	for _, bad := range []string{"http://192.0.2.8/a.xml", "http://localhost/a.xml", "http://a@192.0.2.9/a.xml", valid + "?cmd=1", "http://192.0.2.9/%2e%2e/x.xml", "https://192.0.2.9/root.xml"} {
		if loc, _ := ssdpLocation(packet(bad), sender); loc != "" {
			t.Fatal(loc)
		}
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/redirect":
			http.Redirect(w, r, "/", 302)
		case "/large":
			w.Write([]byte(strings.Repeat(" ", 65537)))
		default:
			w.Write([]byte("<root><device><UDN>uuid:abc</UDN><friendlyName>Studio</friendlyName><modelName>Speaker 2</modelName></device></root>"))
		}
	}))
	defer srv.Close()
	if id := readDescription(t.Context(), srv.URL, "uuid:abc"); id.Name != "Studio" || id.Model != "Speaker 2" || id.Source != "SSDP" {
		t.Fatal(id)
	}
	for _, path := range []string{"/redirect", "/large"} {
		if readDescription(t.Context(), srv.URL+path, "uuid:abc").Name != "" {
			t.Fatal(path)
		}
	}
	if readDescription(t.Context(), srv.URL, "uuid:xyz").Name != "" {
		t.Fatal("wrong UDN")
	}
}

func TestDiscoveryRestoreAndExpire(t *testing.T) {
	dir := t.TempDir()
	when := time.Now().UTC().Format(time.RFC3339)
	data := `{"02:00:00:00:00:01":{"Source":"mDNS","Name":"Lab","Seen":"` + when + `"},"02:00:00:00:00:02":{"Source":"SSDP","Name":"Old","Seen":"2020-01-01T00:00:00Z"}}`
	path := filepath.Join(dir, "client-discovery.json")
	if err := os.WriteFile(path, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	var d Discovery
	d.Run(ctx, dir, "192.0.2.1", func() map[string]string { cancel(); return nil }, nil)
	if d.Lookup("02:00:00:00:00:01").Name != "Lab" || d.Lookup("02:00:00:00:00:02").Name != "" {
		t.Fatal("cache expiry")
	}
	if out, err := os.ReadFile(path); err != nil || strings.Contains(string(out), "Old") {
		t.Fatal("stale record persisted")
	}
}
