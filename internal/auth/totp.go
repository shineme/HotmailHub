package auth

import (
	"bytes"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/pquerna/otp"
	"github.com/pquerna/otp/totp"
	qrcode "github.com/skip2/go-qrcode"

	"hotmailhub/internal/store"
)

const (
	SessionCookieName = "hm_session"
	totpIssuer        = "HotmailHub"
	totpAccountName   = "Admin"
)

var (
	ErrSetupTokenInvalid = errors.New("初始化引导码无效")
	ErrTOTPAlreadyBound  = errors.New("系统已绑定 Google Authenticator")
	ErrTOTPNotBound      = errors.New("系统尚未绑定 Google Authenticator")
	ErrInvalidTOTPCode   = errors.New("动态验证码错误或已过期")
	ErrReplayTOTPCode    = errors.New("该动态验证码已使用过，请等待下一周期")
	ErrRateLimited       = errors.New("连续验证失败次数过多，请 5 分钟后再试")
)

type failBucket struct {
	failures    int
	lockedUntil time.Time
}

type Manager struct {
	st          *store.Store
	dataDir     string
	setupMu     sync.Mutex
	pendingKey  string
	pendingAt   time.Time
	rateMu      sync.Mutex
	failByIP    map[string]*failBucket
	apiKeyMu    sync.Mutex
	apiKeyHits  map[int64][]time.Time
}

func NewManager(st *store.Store, dataDir string) *Manager {
	return &Manager{
		st:         st,
		dataDir:    dataDir,
		failByIP:   make(map[string]*failBucket),
		apiKeyHits: make(map[int64][]time.Time),
	}
}

func (m *Manager) SetupTokenPath() string {
	return filepath.Join(m.dataDir, "setup.token")
}

// EnsureSetupToken creates data/setup.token if TOTP is not yet enabled, returning it.
func (m *Manager) EnsureSetupToken() (string, error) {
	cfg, err := m.st.GetAuthConfig()
	if err != nil {
		return "", err
	}
	if cfg.TOTPEnabled {
		_ = os.Remove(m.SetupTokenPath())
		return "", nil
	}
	p := m.SetupTokenPath()
	if raw, err := os.ReadFile(p); err == nil {
		tok := strings.TrimSpace(string(raw))
		if len(tok) >= 12 {
			return tok, nil
		}
	}
	tok := randomAlnum(16)
	if err := os.WriteFile(p, []byte(tok+"\n"), 0o600); err != nil {
		return "", err
	}
	return tok, nil
}

func (m *Manager) VerifySetupToken(input string) error {
	raw, err := os.ReadFile(m.SetupTokenPath())
	if err != nil {
		return ErrSetupTokenInvalid
	}
	expected := strings.TrimSpace(string(raw))
	actual := strings.TrimSpace(input)
	if expected == "" || len(actual) != len(expected) || subtle.ConstantTimeCompare([]byte(actual), []byte(expected)) != 1 {
		return ErrSetupTokenInvalid
	}
	return nil
}

type SetupInitResult struct {
	Secret     string `json:"secret"`
	OtpauthURL string `json:"otpauth_url"`
	QRDataURL  string `json:"qr_data_url"`
}

func (m *Manager) InitSetup(setupToken string) (SetupInitResult, error) {
	cfg, err := m.st.GetAuthConfig()
	if err != nil {
		return SetupInitResult{}, err
	}
	if cfg.TOTPEnabled {
		return SetupInitResult{}, ErrTOTPAlreadyBound
	}
	if err := m.VerifySetupToken(setupToken); err != nil {
		return SetupInitResult{}, err
	}

	m.setupMu.Lock()
	defer m.setupMu.Unlock()

	key, err := totp.Generate(totp.GenerateOpts{
		Issuer:      totpIssuer,
		AccountName: totpAccountName,
		Period:      30,
		Digits:      otp.DigitsSix,
		Algorithm:   otp.AlgorithmSHA1,
	})
	if err != nil {
		return SetupInitResult{}, err
	}

	m.pendingKey = key.Secret()
	m.pendingAt = time.Now().UTC()

	png, err := qrcode.Encode(key.URL(), qrcode.Medium, 256)
	if err != nil {
		return SetupInitResult{}, err
	}
	return SetupInitResult{
		Secret:     key.Secret(),
		OtpauthURL: key.URL(),
		QRDataURL:  "data:image/png;base64," + base64.StdEncoding.EncodeToString(png),
	}, nil
}

func (m *Manager) ConfirmSetup(setupToken, code, ip, ua string) (string, []string, error) {
	cfg, err := m.st.GetAuthConfig()
	if err != nil {
		return "", nil, err
	}
	if cfg.TOTPEnabled {
		return "", nil, ErrTOTPAlreadyBound
	}
	if err := m.VerifySetupToken(setupToken); err != nil {
		return "", nil, err
	}

	m.setupMu.Lock()
	secret := m.pendingKey
	pendingAt := m.pendingAt
	m.setupMu.Unlock()

	if secret == "" || time.Since(pendingAt) > 15*time.Minute {
		return "", nil, errors.New("绑定会话已过期，请刷新二维码")
	}

	step, ok := validateTOTPWithStep(secret, code, 0)
	if !ok {
		return "", nil, ErrInvalidTOTPCode
	}

	recoveryCodes := generateRecoveryCodes(8)
	if err := m.st.SaveTOTPBinding(secret, recoveryCodes, step); err != nil {
		return "", nil, err
	}

	m.setupMu.Lock()
	m.pendingKey = ""
	m.setupMu.Unlock()
	_ = os.Remove(m.SetupTokenPath())

	sessTok, _, err := m.CreateSession(cfg.SessionTTLHours, ip, ua)
	if err != nil {
		return "", nil, err
	}
	return sessTok, recoveryCodes, nil
}

func (m *Manager) VerifyLoginCode(code, ip, ua string, rememberDays int) (string, int, error) {
	if err := m.checkRateLimit(ip); err != nil {
		return "", 0, err
	}
	cfg, err := m.st.GetAuthConfig()
	if err != nil {
		return "", 0, err
	}
	if !cfg.TOTPEnabled || cfg.TOTPSecret == "" {
		return "", 0, ErrTOTPNotBound
	}

	step, ok := validateTOTPWithStep(cfg.TOTPSecret, code, cfg.LastUsedStep)
	if !ok {
		// Check if it matched an already-used step for clearer feedback
		if _, dup := validateTOTPWithStep(cfg.TOTPSecret, code, -1); dup {
			return "", 0, ErrReplayTOTPCode
		}
		m.recordFailure(ip)
		return "", 0, ErrInvalidTOTPCode
	}

	m.clearFailure(ip)
	_ = m.st.UpdateLastUsedStep(step)

	ttlHours := cfg.SessionTTLHours
	if rememberDays > 0 {
		if rememberDays > 30 {
			rememberDays = 30
		}
		ttlHours = rememberDays * 24
	}
	sessTok, _, err := m.CreateSession(ttlHours, ip, ua)
	if err != nil {
		return "", 0, err
	}
	return sessTok, ttlHours, nil
}

func (m *Manager) VerifyRecoveryCode(recoveryCode, ip, ua string) (string, int, error) {
	if err := m.checkRateLimit(ip); err != nil {
		return "", 0, err
	}
	cfg, err := m.st.GetAuthConfig()
	if err != nil {
		return "", 0, err
	}
	if !cfg.TOTPEnabled {
		return "", 0, ErrTOTPNotBound
	}

	norm := strings.ToUpper(strings.TrimSpace(recoveryCode))
	idx := -1
	for i, c := range cfg.RecoveryCodes {
		if subtle.ConstantTimeCompare([]byte(strings.ToUpper(c)), []byte(norm)) == 1 {
			idx = i
			break
		}
	}
	if idx == -1 {
		m.recordFailure(ip)
		return "", 0, errors.New("应急恢复码无效或已使用")
	}

	m.clearFailure(ip)
	remaining := append([]string{}, cfg.RecoveryCodes[:idx]...)
	remaining = append(remaining, cfg.RecoveryCodes[idx+1:]...)
	if err := m.st.UpdateRecoveryCodes(remaining); err != nil {
		return "", 0, err
	}
	sessTok, _, err := m.CreateSession(cfg.SessionTTLHours, ip, ua)
	if err != nil {
		return "", 0, err
	}
	return sessTok, cfg.SessionTTLHours, nil
}

func (m *Manager) InitRotateSecret(currentCode string) (SetupInitResult, error) {
	cfg, err := m.st.GetAuthConfig()
	if err != nil {
		return SetupInitResult{}, err
	}
	if !cfg.TOTPEnabled {
		return SetupInitResult{}, ErrTOTPNotBound
	}
	step, ok := validateTOTPWithStep(cfg.TOTPSecret, currentCode, cfg.LastUsedStep)
	if !ok {
		return SetupInitResult{}, ErrInvalidTOTPCode
	}
	_ = m.st.UpdateLastUsedStep(step)

	m.setupMu.Lock()
	defer m.setupMu.Unlock()

	key, err := totp.Generate(totp.GenerateOpts{
		Issuer:      totpIssuer,
		AccountName: totpAccountName,
		Period:      30,
		Digits:      otp.DigitsSix,
		Algorithm:   otp.AlgorithmSHA1,
	})
	if err != nil {
		return SetupInitResult{}, err
	}
	m.pendingKey = key.Secret()
	m.pendingAt = time.Now().UTC()

	png, err := qrcode.Encode(key.URL(), qrcode.Medium, 256)
	if err != nil {
		return SetupInitResult{}, err
	}
	return SetupInitResult{
		Secret:     key.Secret(),
		OtpauthURL: key.URL(),
		QRDataURL:  "data:image/png;base64," + base64.StdEncoding.EncodeToString(png),
	}, nil
}

func (m *Manager) ConfirmRotateSecret(newCode string) ([]string, error) {
	m.setupMu.Lock()
	secret := m.pendingKey
	pendingAt := m.pendingAt
	m.setupMu.Unlock()

	if secret == "" || time.Since(pendingAt) > 15*time.Minute {
		return nil, errors.New("轮换密钥会话已过期，请重新生成")
	}
	step, ok := validateTOTPWithStep(secret, newCode, 0)
	if !ok {
		return nil, ErrInvalidTOTPCode
	}
	recoveryCodes := generateRecoveryCodes(8)
	if err := m.st.SaveTOTPBinding(secret, recoveryCodes, step); err != nil {
		return nil, err
	}
	m.setupMu.Lock()
	m.pendingKey = ""
	m.setupMu.Unlock()
	return recoveryCodes, nil
}

func (m *Manager) RegenerateRecoveryCodes(currentCode string) ([]string, error) {
	cfg, err := m.st.GetAuthConfig()
	if err != nil {
		return nil, err
	}
	if !cfg.TOTPEnabled {
		return nil, ErrTOTPNotBound
	}
	step, ok := validateTOTPWithStep(cfg.TOTPSecret, currentCode, cfg.LastUsedStep)
	if !ok {
		return nil, ErrInvalidTOTPCode
	}
	_ = m.st.UpdateLastUsedStep(step)
	codes := generateRecoveryCodes(8)
	if err := m.st.UpdateRecoveryCodes(codes); err != nil {
		return nil, err
	}
	return codes, nil
}

func (m *Manager) CreateSession(ttlHours int, ip, ua string) (string, time.Time, error) {
	if ttlHours <= 0 {
		ttlHours = 168
	}
	tok := "hms_" + randomAlnum(40)
	now := time.Now().UTC()
	exp := now.Add(time.Duration(ttlHours) * time.Hour)
	err := m.st.CreateSession(store.Session{
		Token:     tok,
		ExpiresAt: exp.Format(time.RFC3339),
		CreatedAt: now.Format(time.RFC3339),
		IP:        ip,
		UserAgent: ua,
	})
	return tok, exp, err
}

func (m *Manager) ValidateSession(tok string) bool {
	sess, err := m.st.GetSession(tok)
	if err != nil || sess == nil {
		return false
	}
	exp := store.ParseISO(sess.ExpiresAt)
	if exp.IsZero() || time.Now().UTC().After(exp) {
		_ = m.st.DeleteSession(tok)
		return false
	}
	return true
}

func (m *Manager) AllowAPIKeyHit(keyID int64, rpm int) bool {
	if rpm <= 0 {
		return true
	}
	now := time.Now().UTC()
	cutoff := now.Add(-1 * time.Minute)

	m.apiKeyMu.Lock()
	defer m.apiKeyMu.Unlock()
	hits := m.apiKeyHits[keyID]
	kept := hits[:0]
	for _, t := range hits {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	if len(kept) >= rpm {
		m.apiKeyHits[keyID] = kept
		return false
	}
	kept = append(kept, now)
	m.apiKeyHits[keyID] = kept
	return true
}

func (m *Manager) checkRateLimit(ip string) error {
	m.rateMu.Lock()
	defer m.rateMu.Unlock()
	b, ok := m.failByIP[ip]
	if !ok {
		return nil
	}
	if time.Now().UTC().Before(b.lockedUntil) {
		return ErrRateLimited
	}
	if !b.lockedUntil.IsZero() && time.Now().UTC().After(b.lockedUntil) {
		delete(m.failByIP, ip)
	}
	return nil
}

func (m *Manager) recordFailure(ip string) {
	m.rateMu.Lock()
	defer m.rateMu.Unlock()
	b, ok := m.failByIP[ip]
	if !ok {
		b = &failBucket{}
		m.failByIP[ip] = b
	}
	b.failures++
	if b.failures >= 5 {
		b.lockedUntil = time.Now().UTC().Add(5 * time.Minute)
		b.failures = 0
	}
}

func (m *Manager) clearFailure(ip string) {
	m.rateMu.Lock()
	defer m.rateMu.Unlock()
	delete(m.failByIP, ip)
}

// validateTOTPWithStep checks ±1 time step around now and enforces matchedStep > lastUsedStep (if lastUsedStep >= 0).
func validateTOTPWithStep(secret, code string, lastUsedStep int64) (int64, bool) {
	cleaned := strings.TrimSpace(code)
	if len(cleaned) != 6 {
		return 0, false
	}
	now := time.Now().UTC()
	curStep := now.Unix() / 30
	for offset := int64(-1); offset <= 1; offset++ {
		step := curStep + offset
		t := time.Unix(step*30, 0).UTC()
		expected, err := totp.GenerateCodeCustom(secret, t, totp.ValidateOpts{
			Period:    30,
			Digits:    otp.DigitsSix,
			Algorithm: otp.AlgorithmSHA1,
		})
		if err != nil {
			continue
		}
		if subtle.ConstantTimeCompare([]byte(cleaned), []byte(expected)) == 1 {
			if lastUsedStep >= 0 && step <= lastUsedStep {
				return step, false
			}
			return step, true
		}
	}
	return 0, false
}

func GenerateAPIKeyPair() (fullKey string, prefix string) {
	raw := randomAlnum(32)
	fullKey = "hm_live_" + raw
	prefix = fullKey[:14] + "..."
	return fullKey, prefix
}

func generateRecoveryCodes(n int) []string {
	out := make([]string, n)
	for i := 0; i < n; i++ {
		a := randomAlnumUpper(4)
		b := randomAlnumUpper(4)
		out[i] = fmt.Sprintf("%s-%s", a, b)
	}
	return out
}

func randomAlnum(length int) string {
	const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
	return randomFromAlphabet(chars, length)
}

func randomAlnumUpper(length int) string {
	const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	return randomFromAlphabet(chars, length)
}

func randomFromAlphabet(alphabet string, length int) string {
	var buf bytes.Buffer
	max := big.NewInt(int64(len(alphabet)))
	for i := 0; i < length; i++ {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			buf.WriteByte(alphabet[time.Now().UnixNano()%int64(len(alphabet))])
			continue
		}
		buf.WriteByte(alphabet[n.Int64()])
	}
	return buf.String()
}
