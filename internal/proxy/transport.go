package proxy

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	xproxy "golang.org/x/net/proxy"

	"hotmailhub/internal/store"
)

var (
	reProxySID     = regexp.MustCompile(`(?i)(-sid-)([A-Za-z0-9]+)`)
	reProxyTTL1    = regexp.MustCompile(`(?i)-t-1$`)
	reProxySession = regexp.MustCompile(`(?i)([_-]session[-_])([A-Za-z0-9]+)`)
)

type Engine struct {
	st          *store.Store
	pacerMu     sync.Mutex
	nextSlot    time.Time
	rrCounter   atomic.Uint64
}

func NewEngine(st *store.Store) *Engine {
	return &Engine{st: st}
}

func randomProxySID() string {
	const chars = "abcdefghijklmnopqrstuvwxyz0123456789"
	b := make([]byte, 8)
	for i := range b {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(chars))))
		if err != nil {
			b[i] = chars[time.Now().UnixNano()%int64(len(chars))]
			continue
		}
		b[i] = chars[n.Int64()]
	}
	return string(b)
}

func randomJitterMs(maxMs int) time.Duration {
	if maxMs <= 0 {
		return 0
	}
	n, err := rand.Int(rand.Reader, big.NewInt(int64(maxMs)))
	if err != nil {
		return time.Duration(time.Now().UnixNano()%int64(maxMs)) * time.Millisecond
	}
	return time.Duration(n.Int64()) * time.Millisecond
}

// NormalizeProxyURL parses standard proxy URLs (socks5://, socks5h://, http://, https://)
// as well as shorthand host:port or host:port:user:pass formats.
func NormalizeProxyURL(raw string) (*url.URL, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil, errors.New("代理地址不能为空")
	}

	if !strings.Contains(s, "://") {
		parts := strings.Split(s, ":")
		switch len(parts) {
		case 2:
			s = "socks5://" + parts[0] + ":" + parts[1]
		case 4:
			u := &url.URL{
				Scheme: "socks5",
				User:   url.UserPassword(parts[2], parts[3]),
				Host:   net.JoinHostPort(parts[0], parts[1]),
			}
			s = u.String()
		default:
			if strings.Contains(s, "@") {
				s = "socks5://" + s
			} else {
				return nil, errors.New("代理格式无效，请使用 socks5://user:pass@host:port 或 host:port:user:pass")
			}
		}
	}

	u, err := url.Parse(s)
	if err != nil {
		return nil, fmt.Errorf("代理地址解析失败: %w", err)
	}
	scheme := strings.ToLower(u.Scheme)
	switch scheme {
	case "socks5", "socks5h", "http", "https":
	default:
		return nil, fmt.Errorf("不支持的代理协议 %q（仅支持 socks5 / socks5h / http / https）", u.Scheme)
	}

	host := u.Hostname()
	portStr := u.Port()
	if host == "" || portStr == "" {
		return nil, errors.New("代理地址缺少主机或端口")
	}
	port, err := strconv.Atoi(portStr)
	if err != nil || port < 1 || port > 65535 {
		return nil, fmt.Errorf("代理端口无效: %s", portStr)
	}
	u.Scheme = scheme
	return u, nil
}

// RotateProxySessionURL generates a fresh sticky session ID for residential proxies.
func RotateProxySessionURL(raw string) string {
	u, err := NormalizeProxyURL(raw)
	if err != nil || u.User == nil {
		return raw
	}
	user := u.User.Username()
	pw, hasPw := u.User.Password()
	updated := user

	if strings.Contains(strings.ToLower(u.Hostname()), "zooproxy") {
		updated = strings.ReplaceAll(updated, "-region-Rand", "-region-US")
		updated = reProxyTTL1.ReplaceAllString(updated, "-t-10")
	}
	if reProxySID.MatchString(updated) {
		updated = reProxySID.ReplaceAllStringFunc(updated, func(m string) string {
			idx := strings.Index(strings.ToLower(m), "-sid-")
			if idx < 0 {
				return m
			}
			return m[:idx+5] + randomProxySID()
		})
	} else if reProxySession.MatchString(updated) {
		updated = reProxySession.ReplaceAllString(updated, "${1}"+randomProxySID())
	}

	if updated == user {
		return u.String()
	}
	if hasPw {
		u.User = url.UserPassword(updated, pw)
	} else {
		u.User = url.User(updated)
	}
	return u.String()
}

func IsRetryableProxyErr(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return false
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return true
	}
	msg := strings.ToLower(err.Error())
	for _, needle := range []string{
		"eof",
		"server gave http response to https client",
		"connection reset",
		"broken pipe",
		"tls handshake timeout",
		"socks connect",
		"i/o timeout",
		"connection refused",
	} {
		if strings.Contains(msg, needle) {
			return true
		}
	}
	return false
}

func buildTransport(enabled bool, rawURL string) (*http.Transport, error) {
	tr := &http.Transport{
		TLSHandshakeTimeout:   20 * time.Second,
		ResponseHeaderTimeout: 30 * time.Second,
		IdleConnTimeout:       60 * time.Second,
	}
	if !enabled || strings.TrimSpace(rawURL) == "" {
		tr.Proxy = http.ProxyFromEnvironment
		return tr, nil
	}

	u, err := NormalizeProxyURL(rawURL)
	if err != nil {
		return nil, err
	}

	switch u.Scheme {
	case "socks5", "socks5h":
		var auth *xproxy.Auth
		if u.User != nil {
			pw, _ := u.User.Password()
			auth = &xproxy.Auth{
				User:     u.User.Username(),
				Password: pw,
			}
		}
		baseDialer := &net.Dialer{
			Timeout:   15 * time.Second,
			KeepAlive: 30 * time.Second,
		}
		dialer, err := xproxy.SOCKS5("tcp", u.Host, auth, baseDialer)
		if err != nil {
			return nil, fmt.Errorf("初始化 SOCKS5 拨号器失败: %w", err)
		}
		tr.Proxy = nil
		if cd, ok := dialer.(xproxy.ContextDialer); ok {
			tr.DialContext = cd.DialContext
		} else {
			tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
				if err := ctx.Err(); err != nil {
					return nil, err
				}
				return dialer.Dial(network, addr)
			}
		}
	case "http", "https":
		tr.Proxy = http.ProxyURL(u)
	}

	return tr, nil
}

func (e *Engine) paceDirectMicrosoft(ctx context.Context, host string, intervalMs, jitterMs int) error {
	h := strings.ToLower(strings.TrimSpace(host))
	if h != "login.microsoftonline.com" && h != "graph.microsoft.com" {
		return nil
	}
	if intervalMs <= 0 && jitterMs <= 0 {
		return nil
	}

	e.pacerMu.Lock()
	now := time.Now()
	wait := time.Duration(0)
	if e.nextSlot.After(now) {
		wait = e.nextSlot.Sub(now)
	}
	gap := time.Duration(intervalMs)*time.Millisecond + randomJitterMs(jitterMs)
	if e.nextSlot.After(now) {
		e.nextSlot = e.nextSlot.Add(gap)
	} else {
		e.nextSlot = now.Add(gap)
	}
	e.pacerMu.Unlock()

	if wait > 0 {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait):
		}
	}
	return nil
}

func parseRetryAfter(h string, attempt int) time.Duration {
	s := strings.TrimSpace(h)
	if s != "" {
		if secs, err := strconv.Atoi(s); err == nil && secs > 0 {
			d := time.Duration(secs) * time.Second
			if d > 20*time.Second {
				d = 20 * time.Second
			}
			if d < time.Second {
				d = time.Second
			}
			return d + randomJitterMs(400)
		}
	}
	base := time.Duration(1500<<uint(attempt)) * time.Millisecond
	if base > 15*time.Second {
		base = 15 * time.Second
	}
	return base + randomJitterMs(600)
}

func isRetryableHTTPStatus(code int, viaProxy bool) bool {
	if code == http.StatusTooManyRequests || code == http.StatusServiceUnavailable {
		return true
	}
	if viaProxy && (code == http.StatusBadGateway || code == http.StatusGatewayTimeout) {
		return true
	}
	return false
}

type ResolvedRoute struct {
	Mode          string
	ProxyURL      string
	RotateSession bool
	FallbackPool  []store.ProxyNode
}

// ResolveRoute determines proxy routing for an account or explicit proxy override.
func (e *Engine) ResolveRoute(acc *store.Account, overrideProxyID *int64, forceMode string) ResolvedRoute {
	settings, _ := e.st.GetSettings()
	proxies, _ := e.st.ListProxies()

	enabledPool := make([]store.ProxyNode, 0, len(proxies))
	byID := make(map[int64]store.ProxyNode, len(proxies))
	for _, p := range proxies {
		byID[p.ID] = p
		if p.Enabled {
			enabledPool = append(enabledPool, p)
		}
	}

	// Explicit override
	if overrideProxyID != nil && *overrideProxyID > 0 {
		if p, ok := byID[*overrideProxyID]; ok && p.Enabled {
			return ResolvedRoute{Mode: store.ProxyModeProxy, ProxyURL: p.RawURL, RotateSession: p.RotateSession}
		}
	}

	mode := forceMode
	var targetProxyID int64

	if mode == "" && acc != nil {
		if acc.OverrideProxyID != nil && *acc.OverrideProxyID > 0 {
			if p, ok := byID[*acc.OverrideProxyID]; ok && p.Enabled {
				return ResolvedRoute{Mode: store.ProxyModeProxy, ProxyURL: p.RawURL, RotateSession: p.RotateSession}
			}
		}
		if g, err := e.st.GetGroupByNameOrID(strconv.FormatInt(acc.GroupID, 10)); err == nil && g != nil {
			if g.ProxyMode != "" && g.ProxyMode != store.ProxyModeFollowGlobal {
				mode = g.ProxyMode
				if g.DefaultProxyID != nil {
					targetProxyID = *g.DefaultProxyID
				}
			}
		}
	}

	if mode == "" || mode == store.ProxyModeFollowGlobal {
		mode = settings.GlobalProxyMode
		targetProxyID = settings.GlobalProxyID
	}

	switch mode {
	case store.ProxyModeProxy:
		if targetProxyID > 0 {
			if p, ok := byID[targetProxyID]; ok && p.Enabled {
				return ResolvedRoute{Mode: mode, ProxyURL: p.RawURL, RotateSession: p.RotateSession}
			}
		}
		if len(enabledPool) > 0 {
			p := enabledPool[int(e.rrCounter.Add(1)-1)%len(enabledPool)]
			return ResolvedRoute{Mode: mode, ProxyURL: p.RawURL, RotateSession: p.RotateSession}
		}
	case store.ProxyModePoolRoundRobin:
		if len(enabledPool) > 0 {
			p := enabledPool[int(e.rrCounter.Add(1)-1)%len(enabledPool)]
			return ResolvedRoute{Mode: mode, ProxyURL: p.RawURL, RotateSession: p.RotateSession, FallbackPool: enabledPool}
		}
	case store.ProxyModeDirectFallbackProxy:
		return ResolvedRoute{Mode: mode, FallbackPool: enabledPool}
	}

	return ResolvedRoute{Mode: store.ProxyModeDirect}
}

type smartTransport struct {
	eng   *Engine
	route ResolvedRoute
}

func (st *smartTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	settings, _ := st.eng.st.GetSettings()
	useProxy := st.route.ProxyURL != ""
	rotate := st.route.RotateSession

	attempts := settings.DirectMaxRetries
	if useProxy {
		attempts = settings.ProxyMaxRetries
	}
	if attempts <= 0 {
		if useProxy {
			attempts = 8
		} else {
			attempts = 4
		}
	}

	var lastErr error
	fallbackTriggered := false

	for attempt := 0; attempt < attempts; attempt++ {
		if err := req.Context().Err(); err != nil {
			return nil, err
		}

		curProxyURL := st.route.ProxyURL
		if fallbackTriggered && len(st.route.FallbackPool) > 0 {
			p := st.route.FallbackPool[int(st.eng.rrCounter.Add(1)-1)%len(st.route.FallbackPool)]
			curProxyURL = p.RawURL
			rotate = p.RotateSession
			useProxy = true
		}

		var tr *http.Transport
		var err error
		if useProxy && curProxyURL != "" {
			target := curProxyURL
			if rotate {
				target = RotateProxySessionURL(target)
			}
			tr, err = buildTransport(true, target)
			if err != nil {
				return nil, err
			}
			tr.DisableKeepAlives = true
		} else {
			if req.URL != nil {
				if perr := st.eng.paceDirectMicrosoft(req.Context(), req.URL.Hostname(), settings.PacerIntervalMs, settings.PacerJitterMs); perr != nil {
					return nil, perr
				}
			}
			tr, err = buildTransport(false, "")
			if err != nil {
				return nil, err
			}
			tr.DisableKeepAlives = true
		}

		attemptReq := req.Clone(req.Context())
		if attempt > 0 && req.Body != nil {
			if req.GetBody == nil {
				if lastErr != nil {
					return nil, lastErr
				}
				return nil, errors.New("request body cannot be rewound for retry")
			}
			bodyCopy, berr := req.GetBody()
			if berr != nil {
				if lastErr != nil {
					return nil, lastErr
				}
				return nil, berr
			}
			attemptReq.Body = bodyCopy
		}

		resp, rerr := tr.RoundTrip(attemptReq)
		if rerr == nil {
			if isRetryableHTTPStatus(resp.StatusCode, useProxy) &&
				attempt < attempts-1 &&
				(req.Body == nil || req.GetBody != nil) {
				retryAfter := resp.Header.Get("Retry-After")
				_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 8192))
				resp.Body.Close()
				tr.CloseIdleConnections()

				// Direct fallback to proxy on 429
				if !useProxy && resp.StatusCode == http.StatusTooManyRequests &&
					st.route.Mode == store.ProxyModeDirectFallbackProxy &&
					len(st.route.FallbackPool) > 0 {
					fallbackTriggered = true
					if attempts < settings.ProxyMaxRetries {
						attempts = settings.ProxyMaxRetries
					}
					continue
				}

				var wait time.Duration
				if useProxy {
					wait = 400*time.Millisecond + randomJitterMs(500)
				} else {
					wait = parseRetryAfter(retryAfter, attempt)
				}
				select {
				case <-req.Context().Done():
					return nil, req.Context().Err()
				case <-time.After(wait):
				}
				continue
			}
			return resp, nil
		}

		tr.CloseIdleConnections()
		lastErr = rerr

		if !IsRetryableProxyErr(rerr) || attempt == attempts-1 || (req.Body != nil && req.GetBody == nil) {
			if useProxy && strings.Contains(strings.ToLower(rerr.Error()), "server gave http response to https client") {
				return nil, fmt.Errorf("SOCKS5 出口节点在握手后注入了明文 HTTP 拦截响应，已自动换 SID 重试 %d 次仍失败: %w", attempt+1, rerr)
			}
			return nil, rerr
		}

		wait := 350*time.Millisecond + randomJitterMs(350)
		if !useProxy {
			wait = parseRetryAfter("", attempt)
		}
		select {
		case <-req.Context().Done():
			return nil, req.Context().Err()
		case <-time.After(wait):
		}
	}
	return nil, lastErr
}

func (e *Engine) HTTPClientForAccount(acc *store.Account, overrideProxyID *int64, forceMode string, timeout time.Duration) *http.Client {
	if timeout <= 0 {
		timeout = 45 * time.Second
	}
	route := e.ResolveRoute(acc, overrideProxyID, forceMode)
	return &http.Client{
		Timeout:   timeout,
		Transport: &smartTransport{eng: e, route: route},
	}
}

type ProxyTestResult struct {
	OK          bool   `json:"ok"`
	ExitIP      string `json:"exit_ip"`
	LatencyMs   int    `json:"latency_ms"`
	MSReachable bool   `json:"ms_reachable"`
	Message     string `json:"message"`
}

func (e *Engine) TestProxy(ctx context.Context, rawURL string, rotate bool) (ProxyTestResult, error) {
	target := strings.TrimSpace(rawURL)
	if rotate {
		target = RotateProxySessionURL(target)
	}
	tr, err := buildTransport(true, target)
	if err != nil {
		return ProxyTestResult{OK: false, Message: err.Error()}, err
	}
	tr.DisableKeepAlives = true
	hc := &http.Client{Timeout: 20 * time.Second, Transport: tr}

	start := time.Now()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.ipify.org?format=text", nil)
	resp, err := hc.Do(req)
	if err != nil {
		return ProxyTestResult{OK: false, Message: fmt.Sprintf("代理出口探测失败: %v", err)}, err
	}
	rawIP, _ := io.ReadAll(io.LimitReader(resp.Body, 128))
	resp.Body.Close()
	latency := int(time.Since(start).Milliseconds())
	exitIP := strings.TrimSpace(string(rawIP))

	msOK := false
	msReq, _ := http.NewRequestWithContext(ctx, http.MethodGet, "https://login.microsoftonline.com/common/v2.0/.well-known/openid-configuration", nil)
	if msResp, merr := hc.Do(msReq); merr == nil {
		_, _ = io.Copy(io.Discard, io.LimitReader(msResp.Body, 1024))
		msResp.Body.Close()
		msOK = msResp.StatusCode < 500
	}

	msg := fmt.Sprintf("连通正常 · 出口 IP: %s · 延迟 %dms", exitIP, latency)
	if !msOK {
		msg += "（微软端点不可达）"
	}
	return ProxyTestResult{
		OK:          true,
		ExitIP:      exitIP,
		LatencyMs:   latency,
		MSReachable: msOK,
		Message:     msg,
	}, nil
}
