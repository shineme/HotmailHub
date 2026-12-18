package auth

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"hotmailhub/internal/store"
)

const (
	CtxAPIKey = "api_key"
)

func AdminMiddleware(mgr *Manager) gin.HandlerFunc {
	return func(c *gin.Context) {
		tok, err := c.Cookie(SessionCookieName)
		if err != nil || !mgr.ValidateSession(tok) {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    40101,
				"message": "未登录或会话已过期",
			})
			return
		}
		c.Next()
	}
}

func APIKeyMiddleware(st *store.Store, mgr *Manager) gin.HandlerFunc {
	return func(c *gin.Context) {
		raw := strings.TrimSpace(c.GetHeader("X-API-Key"))
		if raw == "" {
			authHdr := strings.TrimSpace(c.GetHeader("Authorization"))
			if strings.HasPrefix(strings.ToLower(authHdr), "bearer ") {
				raw = strings.TrimSpace(authHdr[7:])
			}
		}
		if raw == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    40101,
				"message": "缺少 API Key",
			})
			return
		}
		k, err := st.GetAPIKeyByValue(raw)
		if err != nil || !k.Enabled {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    40101,
				"message": "API Key 无效或已禁用",
			})
			return
		}
		if !mgr.AllowAPIKeyHit(k.ID, k.RateLimitRPM) {
			c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
				"code":    42901,
				"message": "API Key 请求频率超限",
			})
			return
		}
		go st.TouchAPIKeyUsed(k.ID)
		c.Set(CtxAPIKey, k)
		c.Next()
	}
}

func HasPermission(k *store.APIKey, perm string) bool {
	if k == nil {
		return false
	}
	for _, p := range k.Permissions {
		if p == "*" || p == perm {
			return true
		}
	}
	return false
}

func IsGroupAllowed(k *store.APIKey, groupID int64) bool {
	if k == nil {
		return false
	}
	if len(k.AllowedGroupIDs) == 0 {
		return true
	}
	for _, id := range k.AllowedGroupIDs {
		if id == groupID {
			return true
		}
	}
	return false
}

func IsServiceAllowed(k *store.APIKey, service string) bool {
	if k == nil {
		return false
	}
	if len(k.AllowedServices) == 0 {
		return true
	}
	norm := store.NormalizeService(service)
	for _, s := range k.AllowedServices {
		if store.NormalizeService(s) == norm {
			return true
		}
	}
	return false
}
