package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestAC100SessionErrors(t *testing.T) {
	for code, want := range map[string]error{"700": acRejected, "710": acConflict, "403": acExpired} {
		t.Run(code, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				fmt.Fprintf(w, `{"error_code":"%s"}`, code)
			}))
			defer srv.Close()
			c := acCollector{cfg: acConfig{Address: strings.TrimPrefix(srv.URL, "http://")}, client: srv.Client(), token: "dummy"}
			if _, _, err := c.poll(context.Background()); err != want {
				t.Fatalf("got %v, want %v", err, want)
			}
		})
	}
}

func TestAC100(t *testing.T) {
	installTestSite(t)
	// Interop fixture from the vendor login form using a synthetic key and "fixture-42".
	const modulus = "e06d380bac940f0dc19e463776e22ca24ef305127a6cc17d183025c18f5d5d03ca7a6bbd20ed8491f64dad053d6a1962dd1d4f26b443503e53ed592f0cabe6ea92f9635f821be814f14d373fa3d9844bef66401a75fbc7d61fefcb6fa2e3ea483aad105d521260c84d5663a3f379f7177cca652cb89bff4174d7aae87e51a2d5"
	const encoded = "c0ef71ab416225bb0cc6f40ecaa6798cefb3b49a5d43209516643b6ac415ef542e549880570b9c90ecf6ecd9cf0cd6e1d89ed8e04004b1b434a66dc564fa60562cb94b1ca4956fa87a016ddc2a4f1e72f830aa4c332c4b861143c4dd202ef5217f6bf22a91580573662efc4271509c98cfb0166d7683952df6f43eb26ead62c0"
	logins := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Method string
			Params struct {
				PageNo             int
				Username, Password string
			}
		}
		if r.Method != "POST" || r.Header.Get("X-Requested-With") != "XMLHttpRequest" || json.Unmarshal([]byte(r.FormValue("data")), &req) != nil {
			t.Error("bad controller request")
			http.Error(w, "bad request", 400)
			return
		}
		if r.URL.Query().Get("form") == "login" {
			if req.Method == "get" {
				fmt.Fprintf(w, `{"error_code":"0","result":{"password":["%s","010001"]}}`, modulus)
				return
			}
			if req.Method != "login" || req.Params.Username != "fixture" || req.Params.Password != encoded {
				t.Error("unexpected login")
			}
			logins++
			http.SetCookie(w, &http.Cookie{Name: "test", Value: "session", Path: "/"})
			fmt.Fprint(w, `{"error_code":"0","result":{"stok":"sample"}}`)
			return
		}
		if !strings.HasPrefix(r.URL.Path, "/cgi-bin/luci/;stok=sample/admin/") || r.Header.Get("Cookie") != "test=session" || req.Method != "get" {
			t.Error("missing session or unexpected operation")
		}
		switch r.URL.Query().Get("form") {
		case "ap_list":
			fmt.Fprint(w, `{"error_code":"0","others":{"totalNum":1},"result":[{"ap_name":"Lab","model":"Test AP","mac":"02-00-00-00-00-AA","link_status":1,"radio_info_ret":[{"radio":"1(2.4GHz)","channel":6,"sta_num":1},{"radio":"2(5.0GHz)","channel":44,"sta_num":1}]}]}`)
		case "wsta_list":
			if req.Params.PageNo == 0 {
				fmt.Fprint(w, `{"error_code":0,"others":{"totalNum":2},"result":[{"mac":"02-00-00-00-00-AB","ap_name":"Lab","freq_name":"5.0GHz","rssi":"-59","ssid":"Lab WiFi"}]}`)
			} else {
				fmt.Fprint(w, `{"error_code":"0","others":{"totalNum":2},"result":[{"mac":"02:00:00:00:00:ac","ap_name":"Lab","freq_name":"2.4GHz","rssi":"--"}]}`)
			}
		default:
			t.Error("unexpected endpoint")
		}
	}))
	defer srv.Close()
	c := acCollector{cfg: acConfig{Address: strings.TrimPrefix(srv.URL, "http://"), Username: "fixture", Password: "fixture-42"}, client: srv.Client()}
	for range 2 {
		nodes, stations, err := c.poll(context.Background())
		if err != nil || len(nodes) != 1 || nodes[0].Channel5g != "CH 44" || nodes[0].Clients24g != 1 || len(stations) != 2 {
			t.Fatalf("AC snapshot: %+v %+v %v", nodes, stations, err)
		}
		a := &Agent{}
		a.life.cfg.GatewaySSH = "gateway"
		a.cache.gateway.Store(&gatewaySample{Leases: "0 02:00:00:00:00:ab 192.0.2.5 host *", Neighbors: "192.0.2.5 lladdr 02:00:00:00:00:ab STALE"})
		a.wireless.apClients = stations
		a.wireless.apLastOk = time.Now()
		got := a.readClients(nil)
		if len(got) != 2 || !got[0].Online || got[0].UplinkNode != nodes[0].ID || got[0].SignalDbm != -59 || got[0].Band != "5g" || got[1].IP != "" || got[1].SignalDbm != 0 {
			t.Fatalf("association: %+v", got)
		}
	}
	srv.Close()
	if logins != 1 {
		t.Fatalf("got %d logins", logins)
	}
}
