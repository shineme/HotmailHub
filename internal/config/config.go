package config

import (
	"bufio"
	"os"
	"path/filepath"
	"strings"
)

// Config holds runtime configuration for HotmailHub.
type Config struct {
	ListenAddr     string
	DataDir        string
	TrustedProxies []string
	ResetTOTP      bool
}

// Load reads configuration from optional .env file and environment variables.
func Load(resetTOTP bool) Config {
	loadDotEnv(".env")

	listen := strings.TrimSpace(os.Getenv("LISTEN_ADDR"))
	if listen == "" {
		listen = ":18080"
	}
	dataDir := strings.TrimSpace(os.Getenv("DATA_DIR"))
	if dataDir == "" {
		dataDir = "./data"
	}
	absDataDir, err := filepath.Abs(dataDir)
	if err == nil {
		dataDir = absDataDir
	}

	var trusted []string
	if raw := strings.TrimSpace(os.Getenv("TRUSTED_PROXIES")); raw != "" {
		for _, p := range strings.Split(raw, ",") {
			if tp := strings.TrimSpace(p); tp != "" {
				trusted = append(trusted, tp)
			}
		}
	}

	return Config{
		ListenAddr:     listen,
		DataDir:        dataDir,
		TrustedProxies: trusted,
		ResetTOTP:      resetTOTP,
	}
}

func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()

	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k = strings.TrimSpace(k)
		v = strings.TrimSpace(v)
		v = strings.Trim(v, `"'`)
		if k != "" && os.Getenv(k) == "" {
			_ = os.Setenv(k, v)
		}
	}
}
