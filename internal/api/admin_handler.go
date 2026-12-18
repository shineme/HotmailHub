package api

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"hotmailhub/internal/auth"
	"hotmailhub/internal/graph"
	"hotmailhub/internal/proxy"
	"hotmailhub/internal/store"
	"hotmailhub/internal/worker"
)

type AdminHandler struct {
	st        *store.Store
	proxyEng  *proxy.Engine
	graphEng  *graph.Engine
	workerMgr *worker.Manager
}

func NewAdminHandler(st *store.Store, proxyEng *proxy.Engine, graphEng *graph.Engine, workerMgr *worker.Manager) *AdminHandler {
	return &AdminHandler{st: st, proxyEng: proxyEng, graphEng: graphEng, workerMgr: workerMgr}
}

func (h *AdminHandler) Dashboard(c *gin.Context) {
	rangeKey := c.DefaultQuery("range", "24h")
	svc := c.Query("service")
	st, err := h.st.GetDashboardStats(rangeKey, svc)
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	OK(c, st)
}

// ---------- Groups ----------

func (h *AdminHandler) ListGroups(c *gin.Context) {
	groups, err := h.st.ListGroups(c.Query("service"))
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	OK(c, groups)
}

func (h *AdminHandler) CreateGroup(c *gin.Context) {
	var g store.Group
	if err := c.ShouldBindJSON(&g); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	created, err := h.st.CreateGroup(g)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, created)
}

func (h *AdminHandler) UpdateGroup(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, "分组 ID 无效")
		return
	}
	var g store.Group
	if err := c.ShouldBindJSON(&g); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	updated, err := h.st.UpdateGroup(id, g)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, updated)
}

func (h *AdminHandler) DeleteGroup(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, "分组 ID 无效")
		return
	}
	delAcc := c.Query("delete_accounts") == "true"
	if err := h.st.DeleteGroup(id, delAcc); err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, gin.H{"deleted": true})
}

// ---------- Service Types (Task Types) ----------

func (h *AdminHandler) ListServiceTypes(c *gin.Context) {
	list, err := h.st.ListServiceTypes(false)
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	OK(c, list)
}

func (h *AdminHandler) CreateServiceType(c *gin.Context) {
	var body store.ServiceType
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	created, err := h.st.CreateServiceType(body)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, created)
}

func (h *AdminHandler) UpdateServiceType(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, "任务类型 ID 无效")
		return
	}
	var body store.ServiceType
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	updated, err := h.st.UpdateServiceType(id, body)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, updated)
}

func (h *AdminHandler) DeleteServiceType(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, "任务类型 ID 无效")
		return
	}
	if err := h.st.DeleteServiceType(id); err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, gin.H{"deleted": true})
}

// ---------- Accounts ----------

func (h *AdminHandler) ListAccounts(c *gin.Context) {
	var f store.AccountFilter
	if rawG := strings.TrimSpace(c.Query("group_id")); rawG != "" && rawG != "0" {
		if gid, err := strconv.ParseInt(rawG, 10, 64); err == nil {
			f.GroupID = &gid
		}
	}
	f.Status = c.Query("status")
	f.SendVerifyStatus = c.Query("send_verify_status")
	if cs := c.Query("can_send"); cs == "true" || cs == "1" {
		b := true
		f.CanSend = &b
	} else if cs == "false" || cs == "0" {
		b := false
		f.CanSend = &b
	}
	f.ServiceUnused = c.Query("service_unused")
	f.ServiceUsed = c.Query("service_used")
	f.Keyword = c.Query("keyword")
	f.Page, _ = strconv.Atoi(c.DefaultQuery("page", "1"))
	f.PageSize, _ = strconv.Atoi(c.DefaultQuery("page_size", "50"))

	items, total, err := h.st.ListAccounts(f)
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	OK(c, gin.H{
		"items":     items,
		"total":     total,
		"page":      f.Page,
		"page_size": f.PageSize,
	})
}

func (h *AdminHandler) ImportAccounts(c *gin.Context) {
	var body struct {
		Raw            string `json:"raw"`
		GroupID        int64  `json:"group_id"`
		Separator      string `json:"separator"`
		ConflictPolicy string `json:"conflict_policy"`
		AutoCheck      bool   `json:"auto_check"`
		CheckMode      string `json:"check_mode"`
		Workers        int    `json:"workers"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	if body.GroupID <= 0 {
		body.GroupID = 1
	}

	items, parseErrs := graph.ParseImportRaw(body.Raw, body.Separator)
	if len(items) == 0 {
		msg := "未解析到有效 Hotmail 账号"
		if len(parseErrs) > 0 {
			msg = parseErrs[0]
		}
		Err(c, http.StatusBadRequest, 40001, msg)
		return
	}
	stats, err := h.st.ImportAccounts(items, body.GroupID, body.ConflictPolicy)
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}

	var taskID string
	if body.AutoCheck && len(stats.Emails) > 0 {
		taskType := "check_inbox"
		if body.CheckMode == "token" {
			taskType = "check_token"
		} else if body.CheckMode == "send_probe" {
			taskType = "check_send_probe"
		}
		if rec, terr := h.workerMgr.StartTask(worker.StartTaskRequest{
			Type:    taskType,
			Emails:  stats.Emails,
			Workers: body.Workers,
		}); terr == nil && rec != nil {
			taskID = rec.ID
		}
	}

	OK(c, gin.H{
		"imported":    stats.Imported,
		"updated":     stats.Updated,
		"skipped":     stats.Skipped,
		"error_count": len(parseErrs),
		"errors":      parseErrs,
		"task_id":     taskID,
	})
}

func (h *AdminHandler) ExportAccounts(c *gin.Context) {
	var f store.AccountFilter
	if rawG := strings.TrimSpace(c.Query("group_id")); rawG != "" && rawG != "0" {
		if gid, err := strconv.ParseInt(rawG, 10, 64); err == nil {
			f.GroupID = &gid
		}
	}
	f.Status = c.Query("status")
	f.SendVerifyStatus = c.Query("send_verify_status")
	f.ServiceUnused = c.Query("service_unused")
	f.ServiceUsed = c.Query("service_used")
	f.Keyword = c.Query("keyword")
	f.Page = 1
	f.PageSize = 500

	var all []store.Account
	for {
		batch, total, err := h.st.ListAccounts(f)
		if err != nil {
			Err(c, http.StatusInternalServerError, 50000, err.Error())
			return
		}
		all = append(all, batch...)
		if len(all) >= total || len(batch) == 0 {
			break
		}
		f.Page++
	}

	format := strings.ToLower(c.DefaultQuery("format", "four"))
	switch format {
	case "json":
		c.Header("Content-Disposition", `attachment; filename="hotmail-pool.json"`)
		c.JSON(http.StatusOK, gin.H{"version": 1, "exported_at": store.NowISO(), "accounts": all})
	case "csv":
		var buf bytes.Buffer
		w := csv.NewWriter(&buf)
		_ = w.Write([]string{"email", "password", "client_id", "refresh_token", "group", "status", "can_send", "send_verify_status"})
		for _, a := range all {
			_ = w.Write([]string{a.Email, a.Password, a.ClientID, a.RefreshToken, a.GroupName, a.Status, strconv.FormatBool(a.CanSend), a.SendVerifyStatus})
		}
		w.Flush()
		c.Header("Content-Disposition", `attachment; filename="hotmail-pool.csv"`)
		c.Data(http.StatusOK, "text/csv; charset=utf-8", buf.Bytes())
	case "three":
		var lines []string
		for _, a := range all {
			lines = append(lines, fmt.Sprintf("%s----%s----%s", a.Email, a.ClientID, a.RefreshToken))
		}
		c.Header("Content-Disposition", `attachment; filename="hotmail-3part.txt"`)
		c.Data(http.StatusOK, "text/plain; charset=utf-8", []byte(strings.Join(lines, "\n")))
	default: // "four"
		var lines []string
		for _, a := range all {
			lines = append(lines, fmt.Sprintf("%s----%s----%s----%s", a.Email, a.Password, a.ClientID, a.RefreshToken))
		}
		c.Header("Content-Disposition", `attachment; filename="hotmail-4part.txt"`)
		c.Data(http.StatusOK, "text/plain; charset=utf-8", []byte(strings.Join(lines, "\n")))
	}
}

func (h *AdminHandler) UpdateAccount(c *gin.Context) {
	email := c.Param("email")
	var body struct {
		GroupID            *int64  `json:"group_id"`
		Status             *string `json:"status"`
		Notes              *string `json:"notes"`
		OverrideProxyID    *int64  `json:"override_proxy_id"`
		ClearOverrideProxy bool    `json:"clear_override_proxy"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	if err := h.st.UpdateAccountFields(email, body.GroupID, body.Status, body.Notes, body.OverrideProxyID, body.ClearOverrideProxy); err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	acc, _ := h.st.GetAccountByEmail(email)
	OK(c, acc)
}

func (h *AdminHandler) DeleteAccount(c *gin.Context) {
	n, err := h.st.DeleteAccount(c.Param("email"))
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	OK(c, gin.H{"deleted": n})
}

func (h *AdminHandler) CheckSingle(c *gin.Context) {
	var body struct {
		Mode           string `json:"mode"`
		ProbeRecipient string `json:"probe_recipient"`
		ProxyID        *int64 `json:"proxy_id"`
		ProxyMode      string `json:"proxy_mode"`
	}
	_ = c.ShouldBindJSON(&body)
	res := h.graphEng.ProbeAccount(c.Request.Context(), c.Param("email"), body.Mode, body.ProbeRecipient, body.ProxyID, body.ProxyMode)
	OK(c, res)
}

func (h *AdminHandler) RefreshSingle(c *gin.Context) {
	acc, err := h.st.GetAccountByEmail(c.Param("email"))
	if err != nil {
		Err(c, http.StatusNotFound, 40401, "邮箱不存在")
		return
	}
	_, updated, err := h.graphEng.EnsureAccessToken(c.Request.Context(), acc, true, nil, "")
	if err != nil {
		Err(c, http.StatusBadGateway, 50201, err.Error())
		return
	}
	OK(c, updated)
}

func (h *AdminHandler) FetchInbox(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "15"))
	msgs, err := h.graphEng.FetchMessages(c.Request.Context(), c.Param("email"), graph.FetchOptions{
		Folder:       c.DefaultQuery("folder", "all"),
		Limit:        limit,
		IncludeBody:  c.DefaultQuery("include_body", "true") == "true",
		ExtractCode:  true,
		ExtractLinks: true,
	})
	if err != nil {
		Err(c, http.StatusBadGateway, 50201, err.Error())
		return
	}
	OK(c, gin.H{"email": c.Param("email"), "messages": msgs})
}

func (h *AdminHandler) SendTestMail(c *gin.Context) {
	var req graph.SendMailRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	res, err := h.graphEng.SendMail(c.Request.Context(), c.Param("email"), req, true)
	if err != nil {
		handleGraphUpstreamError(c, err)
		return
	}
	OK(c, res)
}

func (h *AdminHandler) DeleteServiceUsage(c *gin.Context) {
	n, err := h.st.DeleteServiceUsage(c.Param("email"), c.Param("service"))
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	OK(c, gin.H{"removed": n})
}

func (h *AdminHandler) BatchAction(c *gin.Context) {
	var body struct {
		Action  string   `json:"action"` // move_group | set_status | delete | clear_service | purge_invalid | release_leases
		Emails  []string `json:"emails"`
		GroupID int64    `json:"group_id"`
		Status  string   `json:"status"`
		Service string   `json:"service"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}

	var affected int64
	var err error
	switch body.Action {
	case "move_group":
		affected, err = h.st.BatchMoveGroup(body.Emails, body.GroupID)
	case "set_status":
		affected, err = h.st.BatchUpdateStatus(body.Emails, body.Status)
	case "delete":
		affected, err = h.st.BatchDeleteAccounts(body.Emails)
	case "clear_service":
		affected, err = h.st.BatchDeleteServiceUsage(body.Emails, body.Service)
	case "purge_invalid":
		var gid *int64
		if body.GroupID > 0 {
			gid = &body.GroupID
		}
		affected, err = h.st.PurgeInvalidAccounts(gid)
	case "release_leases":
		affected, err = h.st.ReleaseAllLeases()
	default:
		Err(c, http.StatusBadRequest, 40001, "未知批量操作类型")
		return
	}
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, gin.H{"affected": affected})
}

// ---------- Tasks & SSE ----------

func (h *AdminHandler) StartTask(c *gin.Context) {
	var req worker.StartTaskRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	rec, err := h.workerMgr.StartTask(req)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, rec)
}

func (h *AdminHandler) ListTasks(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "30"))
	tasks, err := h.st.ListTasks(limit)
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	OK(c, tasks)
}

func (h *AdminHandler) GetTask(c *gin.Context) {
	rec, err := h.st.GetTask(c.Param("id"))
	if err != nil {
		Err(c, http.StatusNotFound, 40401, "任务不存在")
		return
	}
	OK(c, rec)
}

func (h *AdminHandler) CancelTask(c *gin.Context) {
	ok := h.workerMgr.CancelTask(c.Param("id"))
	OK(c, gin.H{"canceled": ok})
}

func (h *AdminHandler) StreamTask(c *gin.Context) {
	taskID := c.Param("id")
	c.Header("Content-Type", "text/event-stream; charset=utf-8")
	c.Header("Cache-Control", "no-cache")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")

	ch, unsub := h.workerMgr.Subscribe(taskID)
	defer unsub()

	// Send initial snapshot immediately
	if rec, err := h.st.GetTask(taskID); err == nil {
		if rec.Status == "running" && !h.workerMgr.IsRunning(taskID) {
			if ok, _ := h.st.ForceCancelTaskIfRunning(taskID); ok {
				if updated, uerr := h.st.GetTask(taskID); uerr == nil {
					rec = updated
				} else {
					rec.Status = "canceled"
				}
			}
		}
		ev := worker.TaskEvent{
			TaskID:       rec.ID,
			Type:         rec.Type,
			Status:       rec.Status,
			Total:        rec.Total,
			Processed:    rec.Processed,
			SuccessCount: rec.SuccessCount,
			FailCount:    rec.FailCount,
			SkippedCount: rec.SkippedCount,
			Finished:     rec.Status != "running",
		}
		b, _ := json.Marshal(ev)
		_, _ = fmt.Fprintf(c.Writer, "data: %s\n\n", b)
		c.Writer.Flush()
		if rec.Status != "running" {
			return
		}
	}

	hb := time.NewTicker(15 * time.Second)
	defer hb.Stop()

	for {
		select {
		case <-c.Request.Context().Done():
			return
		case <-hb.C:
			_, _ = fmt.Fprintf(c.Writer, ": ping\n\n")
			c.Writer.Flush()
		case ev, ok := <-ch:
			if !ok {
				return
			}
			b, _ := json.Marshal(ev)
			_, _ = fmt.Fprintf(c.Writer, "data: %s\n\n", b)
			c.Writer.Flush()
			if ev.Finished {
				return
			}
		}
	}
}

// ---------- Proxies ----------

func (h *AdminHandler) ListProxies(c *gin.Context) {
	list, err := h.st.ListProxies()
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	OK(c, list)
}

func (h *AdminHandler) CreateProxy(c *gin.Context) {
	var p store.ProxyNode
	if err := c.ShouldBindJSON(&p); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	if u, err := proxy.NormalizeProxyURL(p.RawURL); err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	} else if p.Protocol == "" {
		p.Protocol = u.Scheme
	}
	created, err := h.st.CreateProxy(p)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, created)
}

func (h *AdminHandler) UpdateProxy(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, "代理 ID 无效")
		return
	}
	var p store.ProxyNode
	if err := c.ShouldBindJSON(&p); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	if _, err := proxy.NormalizeProxyURL(p.RawURL); err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	updated, err := h.st.UpdateProxy(id, p)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, updated)
}

func (h *AdminHandler) DeleteProxy(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, "代理 ID 无效")
		return
	}
	if err := h.st.DeleteProxy(id); err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, gin.H{"deleted": true})
}

func (h *AdminHandler) TestProxy(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, "代理 ID 无效")
		return
	}
	p, err := h.st.GetProxy(id)
	if err != nil {
		Err(c, http.StatusNotFound, 40401, "代理不存在")
		return
	}
	res, _ := h.proxyEng.TestProxy(c.Request.Context(), p.RawURL, p.RotateSession)
	_ = h.st.UpdateProxyTestResult(p.ID, res.OK, res.ExitIP, res.LatencyMs)
	OK(c, res)
}

// ---------- API Keys ----------

func (h *AdminHandler) ListAPIKeys(c *gin.Context) {
	keys, err := h.st.ListAPIKeys()
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	OK(c, keys)
}

func (h *AdminHandler) CreateAPIKey(c *gin.Context) {
	var body store.APIKey
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	fullKey, prefix := auth.GenerateAPIKeyPair()
	body.KeyValue = fullKey
	body.KeyPrefix = prefix
	body.Enabled = true
	created, err := h.st.CreateAPIKey(body)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, created)
}

func (h *AdminHandler) UpdateAPIKey(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, "ID 无效")
		return
	}
	var body store.APIKey
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	if err := h.st.UpdateAPIKey(id, body); err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, gin.H{"updated": true})
}

func (h *AdminHandler) DeleteAPIKey(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		Err(c, http.StatusBadRequest, 40001, "ID 无效")
		return
	}
	if err := h.st.DeleteAPIKey(id); err != nil {
		Err(c, http.StatusBadRequest, 40001, err.Error())
		return
	}
	OK(c, gin.H{"deleted": true})
}

// ---------- Settings & Backup ----------

func (h *AdminHandler) GetSettings(c *gin.Context) {
	cfg, err := h.st.GetSettings()
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	OK(c, cfg)
}

func (h *AdminHandler) SaveSettings(c *gin.Context) {
	var cfg store.SystemSettings
	if err := c.ShouldBindJSON(&cfg); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	if err := h.st.SaveSettings(cfg); err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	if cfg.DefaultSessionTTLHours > 0 {
		_ = h.st.UpdateSessionTTL(cfg.DefaultSessionTTLHours)
	}
	OK(c, cfg)
}

func (h *AdminHandler) DownloadDBBackup(c *gin.Context) {
	if err := h.st.Checkpoint(); err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	filename := fmt.Sprintf("hotmailhub-backup-%s.db", time.Now().Format("20060102-150405"))
	c.FileAttachment(h.st.DBPath(), filename)
}
