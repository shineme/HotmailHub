package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"hotmailhub/internal/api"
	"hotmailhub/internal/auth"
	"hotmailhub/internal/config"
	"hotmailhub/internal/graph"
	"hotmailhub/internal/proxy"
	"hotmailhub/internal/store"
	"hotmailhub/internal/worker"
)

func main() {
	resetTOTP := flag.Bool("reset-totp", false, "Reset Google Authenticator TOTP binding and generate a new setup token")
	flag.Parse()

	cfg := config.Load(*resetTOTP)

	st, err := store.Open(cfg.DataDir)
	if err != nil {
		log.Fatalf("failed to open sqlite store: %v", err)
	}
	defer st.Close()

	authMgr := auth.NewManager(st, cfg.DataDir)

	if cfg.ResetTOTP {
		if err := st.ResetTOTP(); err != nil {
			log.Fatalf("failed to reset TOTP: %v", err)
		}
		tok, err := authMgr.EnsureSetupToken()
		if err != nil {
			log.Fatalf("failed to regenerate setup token: %v", err)
		}
		fmt.Printf("TOTP binding reset successfully.\nNew Setup Token: %s\nSaved to: %s\n", tok, authMgr.SetupTokenPath())
		return
	}

	if tok, err := authMgr.EnsureSetupToken(); err != nil {
		log.Printf("warning: failed to prepare setup token: %v", err)
	} else if tok != "" {
		log.Printf("================================================================")
		log.Printf("[TOTP SETUP] Google Authenticator not yet bound.")
		log.Printf("[TOTP SETUP] One-time Setup Token: %s", tok)
		log.Printf("[TOTP SETUP] Also saved at: %s", authMgr.SetupTokenPath())
		log.Printf("================================================================")
	}

	proxyEng := proxy.NewEngine(st)
	graphEng := graph.NewEngine(st, proxyEng)
	workerMgr := worker.NewManager(st, graphEng)
	if n := workerMgr.RecoverStaleTasks(); n > 0 {
		log.Printf("[worker] recovered %d stale running task(s) from previous run as interrupted", n)
	}

	schedCtx, schedCancel := context.WithCancel(context.Background())
	defer schedCancel()
	worker.StartBackgroundScheduler(schedCtx, st, workerMgr)

	router := api.NewRouter(st, authMgr, proxyEng, graphEng, workerMgr, cfg.TrustedProxies)

	srv := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           router,
		ReadHeaderTimeout: 15 * time.Second,
	}

	go func() {
		log.Printf("HotmailHub listening on %s (data dir: %s)", cfg.ListenAddr, cfg.DataDir)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server error: %v", err)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh

	log.Println("shutting down HotmailHub gracefully...")
	schedCancel()
	workerMgr.StopAllAndWait(8 * time.Second)

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
	log.Println("HotmailHub stopped cleanly")
}
