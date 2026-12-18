package api

import (
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strings"

	"github.com/gin-gonic/gin"

	"hotmailhub/internal/auth"
	"hotmailhub/internal/graph"
	"hotmailhub/internal/proxy"
	"hotmailhub/internal/store"
	"hotmailhub/internal/web"
	"hotmailhub/internal/worker"
)

func NewRouter(
	st *store.Store,
	authMgr *auth.Manager,
	proxyEng *proxy.Engine,
	graphEng *graph.Engine,
	workerMgr *worker.Manager,
	trustedProxies []string,
) *gin.Engine {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery())
	if len(trustedProxies) > 0 {
		_ = r.SetTrustedProxies(trustedProxies)
	} else {
		_ = r.SetTrustedProxies(nil)
	}

	r.GET("/healthz", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"status": "ok", "service": "hotmailhub"})
	})

	ah := NewAuthHandler(st, authMgr)
	adh := NewAdminHandler(st, proxyEng, graphEng, workerMgr)
	oh := NewOpenHandler(st, graphEng)

	// Auth routes
	authGroup := r.Group("/api/auth")
	{
		authGroup.GET("/status", ah.Status)
		authGroup.POST("/setup/init", ah.SetupInit)
		authGroup.POST("/setup/confirm", ah.SetupConfirm)
		authGroup.POST("/login", ah.Login)
		authGroup.POST("/recovery", ah.Recovery)
		authGroup.POST("/logout", ah.Logout)

		authProtected := authGroup.Group("")
		authProtected.Use(auth.AdminMiddleware(authMgr))
		{
			authProtected.POST("/logout-all", ah.LogoutAll)
			authProtected.POST("/rotate/init", ah.RotateInit)
			authProtected.POST("/rotate/confirm", ah.RotateConfirm)
			authProtected.POST("/recovery/regenerate", ah.RegenerateRecoveryCodes)
		}
	}

	// Admin Web console API
	admin := r.Group("/api/admin")
	admin.Use(auth.AdminMiddleware(authMgr))
	{
		admin.GET("/dashboard", adh.Dashboard)

		admin.GET("/groups", adh.ListGroups)
		admin.POST("/groups", adh.CreateGroup)
		admin.PUT("/groups/:id", adh.UpdateGroup)
		admin.DELETE("/groups/:id", adh.DeleteGroup)

		admin.GET("/service-types", adh.ListServiceTypes)
		admin.POST("/service-types", adh.CreateServiceType)
		admin.PUT("/service-types/:id", adh.UpdateServiceType)
		admin.DELETE("/service-types/:id", adh.DeleteServiceType)

		admin.GET("/accounts", adh.ListAccounts)
		admin.POST("/accounts/import", adh.ImportAccounts)
		admin.GET("/accounts/export", adh.ExportAccounts)
		admin.POST("/accounts/batch", adh.BatchAction)
		admin.PATCH("/accounts/:email", adh.UpdateAccount)
		admin.DELETE("/accounts/:email", adh.DeleteAccount)
		admin.POST("/accounts/:email/check", adh.CheckSingle)
		admin.POST("/accounts/:email/refresh-token", adh.RefreshSingle)
		admin.GET("/accounts/:email/messages", adh.FetchInbox)
		admin.POST("/accounts/:email/send", adh.SendTestMail)
		admin.DELETE("/accounts/:email/services/:service", adh.DeleteServiceUsage)

		admin.GET("/tasks", adh.ListTasks)
		admin.POST("/tasks", adh.StartTask)
		admin.GET("/tasks/:id", adh.GetTask)
		admin.POST("/tasks/:id/cancel", adh.CancelTask)
		admin.GET("/tasks/:id/stream", adh.StreamTask)

		admin.GET("/proxies", adh.ListProxies)
		admin.POST("/proxies", adh.CreateProxy)
		admin.PUT("/proxies/:id", adh.UpdateProxy)
		admin.DELETE("/proxies/:id", adh.DeleteProxy)
		admin.POST("/proxies/:id/test", adh.TestProxy)

		admin.GET("/apikeys", adh.ListAPIKeys)
		admin.POST("/apikeys", adh.CreateAPIKey)
		admin.PUT("/apikeys/:id", adh.UpdateAPIKey)
		admin.DELETE("/apikeys/:id", adh.DeleteAPIKey)

		admin.GET("/settings", adh.GetSettings)
		admin.PUT("/settings", adh.SaveSettings)
		admin.GET("/backup/db", adh.DownloadDBBackup)
	}

	// External Open API v1
	v1 := r.Group("/api/v1")
	v1.Use(auth.APIKeyMiddleware(st, authMgr))
	{
		v1.POST("/emails/claim", oh.Claim)
		v1.POST("/emails/import", oh.Import)
		v1.POST("/emails/send", oh.SendAutoSelect)
		v1.POST("/emails/:email/mark-used", oh.MarkUsed)
		v1.POST("/emails/:email/release", oh.Release)
		v1.GET("/emails/:email/messages", oh.Messages)
		v1.POST("/emails/:email/messages/wait", oh.WaitMessages)
		v1.GET("/emails/:email/messages/:id", oh.MessageDetail)
		v1.POST("/emails/:email/send", oh.SendByEmail)
		v1.POST("/emails/:email/check", oh.CheckAccount)
		v1.POST("/emails/:email/refresh-token", oh.RefreshToken)
		v1.GET("/groups", oh.Groups)
		v1.GET("/services", oh.Services)
		v1.GET("/pool/stats", oh.Stats)
	}

	// Embedded SPA static files
	distSub, err := fs.Sub(web.DistFS, "dist")
	if err == nil {
		r.NoRoute(func(c *gin.Context) {
			reqPath := c.Request.URL.Path
			if strings.HasPrefix(reqPath, "/api/") {
				Err(c, http.StatusNotFound, 40401, "API endpoint not found")
				return
			}
			clean := strings.TrimPrefix(path.Clean("/"+reqPath), "/")
			if clean == "" || clean == "." {
				clean = "index.html"
			}
			f, ferr := distSub.Open(clean)
			if ferr != nil {
				clean = "index.html"
				f, ferr = distSub.Open("index.html")
				if ferr != nil {
					c.String(http.StatusNotFound, "Frontend assets not built")
					return
				}
			}
			defer f.Close()
			if stat, serr := f.Stat(); serr == nil && stat.IsDir() {
				f.Close()
				clean = "index.html"
				f, ferr = distSub.Open("index.html")
				if ferr != nil {
					c.String(http.StatusNotFound, "Frontend assets not built")
					return
				}
				defer f.Close()
			}
			data, _ := io.ReadAll(f)
			ct := mime.TypeByExtension(path.Ext(clean))
			if ct == "" {
				ct = "text/html; charset=utf-8"
			}
			if clean == "index.html" {
				c.Header("Cache-Control", "no-cache")
			} else if strings.HasPrefix(clean, "assets/") {
				c.Header("Cache-Control", "public, max-age=31536000, immutable")
			}
			c.Data(http.StatusOK, ct, data)
		})
	}

	return r
}
