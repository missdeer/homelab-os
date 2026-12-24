package main

import (
	"context"
	"crypto/rand"
	"flag"
	"fmt"
	"homelab-agent/internal/auth"
	"homelab-agent/internal/guardian"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime/debug"
	"strings"
	"syscall"
	"time"
)

const AgentVersion = "1.0.0"

type Config struct {
	GatewaySSH   string
	ListenAddr   string
	StaticDir    string
	DataDir      string
	DockerSocket string
	MihomoURL    string
	MihomoSecret string
}

var (
	lanSpeedChunk []byte
	cstZone       = time.FixedZone("Asia/Shanghai", 8*3600)
)

func (g gzipResponseWriter) Unwrap() http.ResponseWriter { return g.ResponseWriter }

func init() {
	time.Local = cstZone
	if len(os.Args) >= 2 && (os.Args[1] == "--guardian" || os.Args[1] == "--wan-worker" || os.Args[1] == "--proxy-worker" || os.Args[1] == "--init-auth" || os.Args[1] == "--session-token") {
		return
	}
	lanSpeedChunk = make([]byte, 1024*1024)
	_, _ = rand.Read(lanSpeedChunk)
}
func defaultDataDir() string {
	if v := strings.TrimSpace(os.Getenv("HOMELAB_DATA_DIR")); v != "" {
		return v
	}
	if site := activeSite(); site != nil {
		if d := site.RouterDataDirPath(); d != "" {
			return d
		}
		if len(site.DriveRoots) > 0 && strings.TrimSpace(site.DriveRoots[0].Path) != "" {
			return filepath.Join(strings.TrimSpace(site.DriveRoots[0].Path), "apps", "hl-home")
		}
	}
	return routerDataDir
}

func defaultStaticDir(dataDir string) string {
	if v := strings.TrimSpace(os.Getenv("HOMELAB_STATIC_DIR")); v != "" {
		return v
	}
	if dataDir != "" {
		return filepath.Join(dataDir, "dist")
	}
	return "./dist"
}

func defaultInitAuthPath() string {
	if v := strings.TrimSpace(os.Getenv("HOMELAB_AUTH_FILE")); v != "" {
		return v
	}
	if d := defaultDataDir(); d != "" {
		return filepath.Join(d, "auth.json")
	}
	return "auth.json"
}

func shutdownAgent(srv *http.Server, agent *Agent) {
	agent.life.cancel()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		_ = srv.Close()
	}

	workersDone := make(chan struct{})
	go func() {
		defer recoverTask("shutdown_workers_wait")
		agent.life.workers.Wait()
		close(workersDone)
	}()

	workersStopped := false
	select {
	case <-workersDone:
		workersStopped = true
	case <-time.After(5 * time.Second):
		log.Printf("shutdown: background workers did not exit within 5s, skipping unsynchronized telemetry/DB close")
	}

	// saveRates (via rateSaveMu), radioHistory.Flush (via saveMu), and
	// portHistory.Flush (via saveMu) are safe to run even if a slow probe
	// worker has not exited yet.
	if workersStopped {
		agent.publishTelemetryOnce()
	}
	agent.saveRates()
	if agent.sub.radioHistory != nil {
		agent.sub.radioHistory.Flush()
	}
	if agent.sub.portHistory != nil {
		agent.sub.portHistory.Flush()
	}
	if !workersStopped {
		select {
		case <-workersDone:
			workersStopped = true
		case <-time.After(2 * time.Second):
			log.Printf("shutdown: workers still active after grace window; skipping unsynchronized traffic/SQLite teardown")
		}
	}
	if workersStopped {
		agent.sub.traffic.Shutdown()
		(dbBridge{agent}).closeSQLiteStore()
	}
}

func main() {
	if len(os.Args) == 2 && os.Args[1] == "--guardian" {
		if err := guardian.Run(); err != nil {
			log.Fatal(err)
		}
		return
	}
	if len(os.Args) >= 2 && os.Args[1] == "--wan-worker" {
		if err := runWANWorker(strings.Join(os.Args[2:], "")); err != nil {
			os.Exit(1)
		}
		return
	}
	if len(os.Args) == 2 && os.Args[1] == "--proxy-worker" {
		if err := runProxyWorker(); err != nil {
			os.Exit(1)
		}
		return
	}
	if len(os.Args) >= 2 && os.Args[1] == "--init-auth" {
		fs := flag.NewFlagSet("init-auth", flag.ExitOnError)
		outPath := fs.String("out", defaultInitAuthPath(), "Output auth.json path")
		whitelist := fs.String("whitelist", "", "Comma-separated MAC=Label entries")
		_ = fs.Parse(os.Args[2:])
		if err := runInitAuthCLI(*outPath, *whitelist); err != nil {
			log.Fatalf("init-auth failed: %v", err)
		}
		return
	}
	if len(os.Args) >= 2 && os.Args[1] == "--session-token" {
		path := defaultInitAuthPath()
		if len(os.Args) > 2 {
			path = os.Args[2]
		}
		token, err := auth.LocalSessionToken(path, time.Now())
		if err != nil {
			log.Fatal(err)
		}
		fmt.Println(token)
		return
	}
	if os.Getenv("GOMEMLIMIT") == "" {
		debug.SetMemoryLimit(160 << 20)
	}
	if os.Getenv("GOGC") == "" {
		debug.SetGCPercent(50)
	}
	time.Local = cstZone
	dataDefault := defaultDataDir()
	cfg := Config{}
	flag.StringVar(&cfg.GatewaySSH, "gateway-ssh", "", "Read a Debian gateway over SSH (user@host or SSH alias)")
	flag.StringVar(&cfg.ListenAddr, "listen", "127.0.0.1:4180", "HTTP listen address")
	flag.StringVar(&cfg.StaticDir, "static", defaultStaticDir(dataDefault), "Static frontend dist directory")
	flag.StringVar(&cfg.DataDir, "data", dataDefault, "Persistent data directory")
	flag.StringVar(&cfg.DockerSocket, "docker-sock", "/var/run/docker.sock", "Docker unix socket path")
	flag.StringVar(&cfg.MihomoURL, "mihomo-url", "http://127.0.0.1:9090", "Mihomo external controller URL")
	flag.StringVar(&cfg.MihomoSecret, "mihomo-secret", os.Getenv("MIHOMO_SECRET"), "Mihomo external controller secret")
	flag.Parse()

	if cfg.GatewaySSH != "" && (strings.HasPrefix(cfg.GatewaySSH, "-") || strings.ContainsAny(cfg.GatewaySSH, " \r\n\t") || isInstalledRouterEnv(cfg.DataDir)) {
		log.Fatal("invalid SSH destination or conflicting installed router mode")
	}
	if cfg.GatewaySSH != "" {
		cfg.MihomoURL, cfg.MihomoSecret = "", ""
	}
	if err := prepareRouter(cfg); err != nil {
		log.Fatalf("router resource protection: %v", err)
	}
	agent := NewAgent(cfg)
	if installedRouter {
		agent.startWorker(func() {
			for agent.life.ctx.Err() == nil {
				if err := serveRescue(agent.life.ctx); err != nil {
					log.Printf("recovery endpoint unavailable: %v", err)
				}
				select {
				case <-agent.life.ctx.Done():
					return
				case <-time.After(30 * time.Second):
				}
			}
		})
	}

	log.Printf("homelab-agent v%s listening on %s (static=%s, mihomo=%s)", AgentVersion, cfg.ListenAddr, cfg.StaticDir, cfg.MihomoURL)
	srv := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           agent.routes(),
		BaseContext:       func(net.Listener) context.Context { return agent.life.ctx },
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		IdleTimeout:       120 * time.Second,
		// WriteTimeout stays 0 globally because SSE/WebSocket/speedtest/download
		// streams are long-lived; streaming handlers clear/manage deadlines via
		// http.NewResponseController where needed.
	}
	sigCh := make(chan os.Signal, 2)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	done := make(chan struct{})
	go func() {
		defer recoverTask("main")
		defer close(done)
		sig := <-sigCh
		log.Printf("received signal %v, flushing telemetry & shutting down...", sig)
		shutdownAgent(srv, agent)
	}()
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
	<-done
}
