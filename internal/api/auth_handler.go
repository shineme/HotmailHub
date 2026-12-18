package api

import (
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"hotmailhub/internal/auth"
	"hotmailhub/internal/store"
)

type AuthHandler struct {
	st  *store.Store
	mgr *auth.Manager
}

func NewAuthHandler(st *store.Store, mgr *auth.Manager) *AuthHandler {
	return &AuthHandler{st: st, mgr: mgr}
}

func (h *AuthHandler) Status(c *gin.Context) {
	cfg, err := h.st.GetAuthConfig()
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	authed := false
	if tok, err := c.Cookie(auth.SessionCookieName); err == nil {
		authed = h.mgr.ValidateSession(tok)
	}
	OK(c, gin.H{
		"totp_enabled":          cfg.TOTPEnabled,
		"authenticated":         authed,
		"bound_at":              cfg.BoundAt,
		"recovery_codes_remain": len(cfg.RecoveryCodes),
		"session_ttl_hours":     cfg.SessionTTLHours,
	})
}

func (h *AuthHandler) SetupInit(c *gin.Context) {
	var body struct {
		SetupToken string `json:"setup_token"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	res, err := h.mgr.InitSetup(body.SetupToken)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, res)
}

func (h *AuthHandler) SetupConfirm(c *gin.Context) {
	var body struct {
		SetupToken string `json:"setup_token"`
		Code       string `json:"code"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	sessTok, codes, err := h.mgr.ConfirmSetup(body.SetupToken, body.Code, c.ClientIP(), c.Request.UserAgent())
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	cfg, _ := h.st.GetAuthConfig()
	h.setSessionCookie(c, sessTok, cfg.SessionTTLHours)
	h.st.AddAuditLog("admin", "totp", "auth.setup", c.ClientIP(), 200, "TOTP bound")
	OK(c, gin.H{
		"recovery_codes": codes,
		"authenticated":  true,
	})
}

func (h *AuthHandler) Login(c *gin.Context) {
	var body struct {
		Code         string `json:"code"`
		RememberDays int    `json:"remember_days"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	sessTok, ttlHours, err := h.mgr.VerifyLoginCode(body.Code, c.ClientIP(), c.Request.UserAgent(), body.RememberDays)
	if err != nil {
		status := http.StatusUnauthorized
		code := 40101
		if err == auth.ErrRateLimited {
			status = http.StatusTooManyRequests
			code = 42901
		}
		h.st.AddAuditLog("admin", "totp", "auth.login_failed", c.ClientIP(), status, err.Error())
		Err(c, status, code, err.Error())
		return
	}
	h.setSessionCookie(c, sessTok, ttlHours)
	h.st.AddAuditLog("admin", "totp", "auth.login", c.ClientIP(), 200, "TOTP login ok")
	OK(c, gin.H{"authenticated": true})
}

func (h *AuthHandler) Recovery(c *gin.Context) {
	var body struct {
		RecoveryCode string `json:"recovery_code"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	sessTok, ttlHours, err := h.mgr.VerifyRecoveryCode(body.RecoveryCode, c.ClientIP(), c.Request.UserAgent())
	if err != nil {
		status := http.StatusUnauthorized
		code := 40101
		if err == auth.ErrRateLimited {
			status = http.StatusTooManyRequests
			code = 42901
		}
		Err(c, status, code, err.Error())
		return
	}
	h.setSessionCookie(c, sessTok, ttlHours)
	h.st.AddAuditLog("admin", "recovery", "auth.recovery", c.ClientIP(), 200, "Recovery login ok")
	OK(c, gin.H{"authenticated": true})
}

func (h *AuthHandler) Logout(c *gin.Context) {
	if tok, err := c.Cookie(auth.SessionCookieName); err == nil {
		_ = h.st.DeleteSession(tok)
	}
	h.clearSessionCookie(c)
	OK(c, gin.H{"authenticated": false})
}

func (h *AuthHandler) LogoutAll(c *gin.Context) {
	_ = h.st.DeleteAllSessions()
	h.clearSessionCookie(c)
	OK(c, gin.H{"authenticated": false})
}

func (h *AuthHandler) RotateInit(c *gin.Context) {
	var body struct {
		CurrentCode string `json:"current_code"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	res, err := h.mgr.InitRotateSecret(body.CurrentCode)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, res)
}

func (h *AuthHandler) RotateConfirm(c *gin.Context) {
	var body struct {
		NewCode string `json:"new_code"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	codes, err := h.mgr.ConfirmRotateSecret(body.NewCode)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	h.st.AddAuditLog("admin", "totp", "auth.rotate", c.ClientIP(), 200, "TOTP secret rotated")
	OK(c, gin.H{"recovery_codes": codes})
}

func (h *AuthHandler) RegenerateRecoveryCodes(c *gin.Context) {
	var body struct {
		CurrentCode string `json:"current_code"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	codes, err := h.mgr.RegenerateRecoveryCodes(body.CurrentCode)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, gin.H{"recovery_codes": codes})
}

func (h *AuthHandler) setSessionCookie(c *gin.Context, token string, ttlHours int) {
	if ttlHours <= 0 {
		ttlHours = 168
	}
	maxAge := int((time.Duration(ttlHours) * time.Hour).Seconds())
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(auth.SessionCookieName, token, maxAge, "/", "", isHTTPSRequest(c), true)
}

func (h *AuthHandler) clearSessionCookie(c *gin.Context) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(auth.SessionCookieName, "", -1, "/", "", isHTTPSRequest(c), true)
}
