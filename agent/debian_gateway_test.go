package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestGatewayBindings(t *testing.T) {
	installTestSite(t)
	a := &Agent{}
	a.life.cfg.GatewaySSH = "gateway"
	s := &gatewaySample{
		Leases:    "0 02:00:00:00:00:ab 192.0.2.11 laptop *\n0 02:00:00:00:00:ac 192.0.2.12 * *",
		Neighbors: "192.0.2.13 lladdr 02:00:00:00:00:ad REACHABLE",
		bindings: a.parseGatewayBindings(`02:00:00:00:00:AB - 192.0.2.11  - Work PC - LAN
02:00:00:00:00:ee - 192.0.2.12 - Previous owner
02:00:00:00:00:ad - 192.0.2.14 - Test Tablet
02:00:00:00:00:ac - 198.51.100.1 - Other network
02:00:00:00:00:af - 192.0.2.15 - One
02:00:00:00:00:af - 192.0.2.16 - Two
malformed`),
	}
	a.cache.gateway.Store(s)
	check := func(want string) {
		t.Helper()
		got := a.readClients(nil)
		if len(got) != 3 || got[0].Alias != "Test Tablet" || !got[0].Online || got[0].FixedIP || got[0].IP != "192.0.2.13" ||
			got[1].Alias != want || got[1].Hostname != "laptop" || !got[1].FixedIP || got[1].Online ||
			got[2].Alias != "" || got[2].FixedIP || a.clients.ipToName["192.0.2.11"] != want {
			t.Fatalf("unexpected bindings: %+v", got)
		}
	}
	if s.bindings["02:00:00:00:00:AF"].name != "" {
		t.Fatal("conflicting MAC accepted")
	}
	check("Work PC - LAN")
	a.clients.aliases = map[string]string{"02:00:00:00:00:AB": "Manual"}
	check("Manual")
}

func TestRemoteGateway(t *testing.T) {
	installTestSite(t)
	a := &Agent{}
	a.life.cfg.GatewaySSH = "gateway"
	a.rates.prevPortSamples = make(map[string]prevPortState)
	var s gatewaySample
	err := json.Unmarshal([]byte(`{
		"system":{"lanIp":"192.0.2.1"}, "lan":"enp3s0",
		"leases":"0 02:00:00:00:00:71 192.0.2.71 laptop *",
		"neighbors":"192.0.2.71 lladdr 02:00:00:00:00:71 REACHABLE",
		"ports":[{"name":"eth0","role":"LAN","state":"up","rx":0,"tx":0},
		         {"name":"enp1s0","role":"WAN1","state":"up","rx":0,"tx":0}]
	}`), &s)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	a.acceptGateway(&s, now)
	if clients := a.readClients(nil); len(clients) != 1 || !clients[0].Online || clients[0].Hostname != "laptop" || clients[0].Band != "" {
		t.Fatalf("unexpected remote clients: %+v", clients)
	}
	*s.Ports[1].RX = 250000
	a.acceptGateway(&s, now.Add(2*time.Second))
	if rates := a.rates.wanRates; len(rates) != 1 || rates[0].Down != 125000 || rates[0].Up != 0 {
		t.Fatalf("wrong WAN counters: %+v", rates)
	}
	a.acceptGateway(nil, now.Add(3*time.Second))
	if len(a.readPorts()) != 0 || len(a.readClients(nil)) != 0 {
		t.Fatal("disconnected gateway exposed stale or local data")
	}
	a.acceptGateway(&s, now.Add(4*time.Second))
	if a.readPorts()[1].RatesValid {
		t.Fatal("reconnection needs a new baseline")
	}
	mux := http.NewServeMux()
	a.registerRoutes(mux)
	for _, path := range []string{"/api/v1/system/reboot", "/api/v1/control/device", "/api/v1/dhcp/static", "/api/v1/proxy-speedtest"} {
		if _, pattern := mux.Handler(httptest.NewRequest("POST", path, nil)); pattern != "/" {
			t.Errorf("remote mode registered %s", pattern)
		}
	}
}
