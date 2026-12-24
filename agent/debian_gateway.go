package main

import (
	"bufio"
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"homelab-agent/internal/sysx"
	"log"
	"net"
	"net/netip"
	"os"
	"strconv"
	"strings"
	"time"
)

//go:embed debian_gateway.py
var gatewayProbe string

type gatewaySample struct {
	System                 SystemTelemetry
	LAN, Leases, Neighbors string
	MacIP                  string
	BindingsDay            int
	bindings               map[string]gatewayBinding
	Ports                  []struct {
		Name, Role, State, Duplex string
		Speed                     int
		RX, TX, CRC               *uint64
	}
}

type gatewayBinding struct {
	ip, name string
}

func (a *Agent) parseGatewayBindings(raw string) map[string]gatewayBinding {
	bindings := make(map[string]gatewayBinding)
	for line := range strings.SplitSeq(raw, "\n") {
		fields := strings.SplitN(line, " - ", 3)
		if len(fields) != 3 {
			continue
		}
		hw, err := net.ParseMAC(strings.TrimSpace(fields[0]))
		ip := net.ParseIP(strings.TrimSpace(fields[1]))
		name := strings.TrimSpace(fields[2])
		if err != nil || len(hw) != 6 || hw[0]&1 != 0 || hw.String() == "00:00:00:00:00:00" ||
			!a.siteConfig().IsLANHostIP(ip) || name == "" || len(name) > 256 {
			continue
		}
		mac := strings.ToUpper(hw.String())
		entry := gatewayBinding{ip.String(), name}
		if prev, ok := bindings[mac]; ok && prev != entry {
			entry = gatewayBinding{} // Conflicting records cannot identify this device.
		}
		bindings[mac] = entry
	}
	return bindings
}

func (a *Agent) acceptGateway(sample *gatewaySample, at time.Time) {
	var reads []rawPortRead
	present := make(map[string]bool)
	if sample != nil {
		sample.System.RemoteGateway = true
		for _, p := range sample.Ports {
			if p.Name == "" || present[p.Name] || p.State == "" {
				continue
			}
			present[p.Name] = true
			rd := rawPortRead{name: p.Name, role: p.Role, state: p.State, speed: p.Speed, speedOK: p.Speed > 0, duplex: p.Duplex, sampleAt: at}
			if p.RX != nil {
				rd.rxB, rd.rxOK = *p.RX, true
			}
			if p.TX != nil {
				rd.txB, rd.txOK = *p.TX, true
			}
			if p.CRC != nil {
				rd.crc, rd.crcOK = *p.CRC, true
			}
			reads = append(reads, rd)
		}
	}
	a.recordPorts(reads, present)
	previous := a.cache.gateway.Swap(sample)
	if previous == nil || sample == nil {
		a.cache.cachedTelem.Store(nil)
		a.triggerTelemetryRefresh()
	}
}

type dailyBindings struct {
	day     int
	entries map[string]gatewayBinding
}

func (a *Agent) streamGateway(cache *dailyBindings) error {
	ip, err := netip.ParseAddr(a.siteConfig().GatewayIP)
	if err != nil || !ip.Is4() || a.siteConfig().Corrupt {
		return fmt.Errorf("site.json requires a valid gatewayIp")
	}
	ctx, cancel := context.WithCancel(a.life.ctx)
	defer cancel()
	cmd := sysx.Command(ctx, "ssh", "-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes", "-oClearAllForwardings=yes",
		"-oConnectTimeout=5", "--", a.life.cfg.GatewaySSH, "python3", "-B", "-u", "-", ip.String(), strconv.Itoa(cache.day))
	cmd.Stdin = strings.NewReader(gatewayProbe)
	cmd.Stderr = os.Stderr
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	defer func() {
		cancel()
		_ = cmd.Wait()
	}()
	timeout := time.AfterFunc(8*time.Second, cancel)
	defer timeout.Stop()
	sc := bufio.NewScanner(out)
	sc.Buffer(nil, 1<<20)
	for sc.Scan() {
		var sample gatewaySample
		if err := json.Unmarshal(sc.Bytes(), &sample); err != nil {
			return err
		}
		if sample.System.LanIP != ip.String() || sample.LAN == "" {
			return fmt.Errorf("gateway LAN mismatch")
		}
		if sample.BindingsDay != 0 {
			cache.entries = a.parseGatewayBindings(sample.MacIP)
			cache.day = sample.BindingsDay
		}
		sample.bindings = cache.entries
		timeout.Reset(6 * time.Second)
		a.acceptGateway(&sample, time.Now())
	}
	if err := sc.Err(); err != nil {
		return err
	}
	return fmt.Errorf("SSH stream ended")
}

func (a *Agent) gatewaySampler() {
	var cache dailyBindings // Keep the day's bindings across SSH reconnects.
	for a.life.ctx.Err() == nil {
		err := a.streamGateway(&cache)
		a.acceptGateway(nil, time.Now())
		if a.life.ctx.Err() == nil {
			log.Printf("gateway: %v, retrying in 10s", err)
		}
		select {
		case <-a.life.ctx.Done():
			return
		case <-time.After(10 * time.Second):
		}
	}
}
