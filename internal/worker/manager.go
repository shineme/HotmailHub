package worker

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"hotmailhub/internal/graph"
	"hotmailhub/internal/store"
)

type StartTaskRequest struct {
	Type           string   `json:"type"` // check_token | check_inbox | check_send_probe | refresh_tokens
	Scope          string   `json:"scope"` // all_active | unchecked | error | available | can_send | send_unverified | stale_refresh
	GroupID        *int64   `json:"group_id"`
	Emails         []string `json:"emails"`
	Workers        int      `json:"workers"`
	StaleDays      int      `json:"stale_days"`
	ProbeRecipient string   `json:"probe_recipient"`
	ProxyID        *int64   `json:"proxy_id"`
	ProxyMode      string   `json:"proxy_mode"`
}

type TaskEvent struct {
	TaskID           string `json:"task_id"`
	Type             string `json:"type"`
	Status           string `json:"status"`
	Total            int    `json:"total"`
	Processed        int    `json:"processed"`
	SuccessCount     int    `json:"success_count"`
	FailCount        int    `json:"fail_count"`
	SkippedCount     int    `json:"skipped_count"`
	Email            string `json:"email,omitempty"`
	OK               bool   `json:"ok,omitempty"`
	SendVerifyStatus string `json:"send_verify_status,omitempty"`
	Message          string `json:"message,omitempty"`
	Finished         bool   `json:"finished,omitempty"`
}

type runningTask struct {
	cancel context.CancelFunc
	mu     sync.Mutex
	subs   map[chan TaskEvent]struct{}
	logs   []string
}

type Manager struct {
	st       *store.Store
	graphEng *graph.Engine
	mu       sync.Mutex
	active   map[string]*runningTask
	runWg    sync.WaitGroup
}

func NewManager(st *store.Store, graphEng *graph.Engine) *Manager {
	return &Manager{
		st:       st,
		graphEng: graphEng,
		active:   make(map[string]*runningTask),
	}
}

func (m *Manager) RecoverStaleTasks() int64 {
	n, err := m.st.MarkStaleRunningTasksInterrupted()
	if err != nil {
		return 0
	}
	return n
}

func (m *Manager) IsRunning(taskID string) bool {
	m.mu.Lock()
	_, ok := m.active[taskID]
	m.mu.Unlock()
	return ok
}

func (m *Manager) StartTask(req StartTaskRequest) (*store.TaskRecord, error) {
	if req.Type == "" {
		req.Type = "check_inbox"
	}
	if req.Workers <= 0 {
		req.Workers = 4
	}
	if req.Workers > 32 {
		req.Workers = 32
	}
	if req.StaleDays <= 0 {
		req.StaleDays = 30
	}

	targets, err := m.st.ListTargetAccountsForTask(req.Scope, req.GroupID, req.Emails, req.StaleDays)
	if err != nil {
		return nil, err
	}
	if len(targets) == 0 {
		return nil, fmt.Errorf("当前筛选条件下没有需要处理的邮箱")
	}

	taskID := "tsk_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	paramsBytes, _ := json.Marshal(req)
	rec := store.TaskRecord{
		ID:         taskID,
		Type:       req.Type,
		Status:     "running",
		ParamsJSON: string(paramsBytes),
		Total:      len(targets),
		LogsJSON:   "[]",
		StartedAt:  store.NowISO(),
	}
	if err := m.st.CreateTask(rec); err != nil {
		return nil, err
	}

	ctx, cancel := context.WithCancel(context.Background())
	rt := &runningTask{
		cancel: cancel,
		subs:   make(map[chan TaskEvent]struct{}),
	}
	m.mu.Lock()
	m.active[taskID] = rt
	m.mu.Unlock()

	m.runWg.Add(1)
	go m.runTask(ctx, rec, req, targets, rt)
	return &rec, nil
}

func (m *Manager) CancelTask(taskID string) bool {
	m.mu.Lock()
	rt, ok := m.active[taskID]
	m.mu.Unlock()
	if ok {
		rt.cancel()
		return true
	}
	forced, _ := m.st.ForceCancelTaskIfRunning(taskID)
	return forced
}

func (m *Manager) Subscribe(taskID string) (chan TaskEvent, func()) {
	ch := make(chan TaskEvent, 64)
	m.mu.Lock()
	rt, ok := m.active[taskID]
	m.mu.Unlock()
	if !ok {
		close(ch)
		return ch, func() {}
	}
	rt.mu.Lock()
	rt.subs[ch] = struct{}{}
	rt.mu.Unlock()

	unsub := func() {
		rt.mu.Lock()
		if _, exists := rt.subs[ch]; exists {
			delete(rt.subs, ch)
			close(ch)
		}
		rt.mu.Unlock()
	}
	return ch, unsub
}

func (m *Manager) broadcast(rt *runningTask, ev TaskEvent) {
	rt.mu.Lock()
	defer rt.mu.Unlock()
	for ch := range rt.subs {
		select {
		case ch <- ev:
		default:
		}
	}
}

func (m *Manager) runTask(ctx context.Context, rec store.TaskRecord, req StartTaskRequest, targets []store.Account, rt *runningTask) {
	defer m.runWg.Done()
	defer func() {
		m.mu.Lock()
		delete(m.active, rec.ID)
		m.mu.Unlock()
		rt.mu.Lock()
		for ch := range rt.subs {
			close(ch)
			delete(rt.subs, ch)
		}
		rt.mu.Unlock()
	}()

	jobs := make(chan store.Account, len(targets))
	for _, t := range targets {
		jobs <- t
	}
	close(jobs)

	nWorkers := req.Workers
	if len(targets) < nWorkers {
		nWorkers = len(targets)
	}

	var (
		wg        sync.WaitGroup
		statMu    sync.Mutex
		processed int
		okCount   int
		failCount int
		skipCount int
	)

	probeMode := "inbox"
	switch req.Type {
	case "check_token", "refresh_tokens":
		probeMode = "token"
	case "check_send_probe":
		probeMode = "send_probe"
	}

	workerFn := func() {
		defer wg.Done()
		for acc := range jobs {
			if ctx.Err() != nil {
				return
			}
			cctx, cancel := context.WithTimeout(ctx, 45*time.Second)
			res := m.graphEng.ProbeAccount(cctx, acc.Email, probeMode, req.ProbeRecipient, req.ProxyID, req.ProxyMode)
			cancel()

			statMu.Lock()
			processed++
			if res.OK {
				okCount++
			} else {
				failCount++
			}
			logLine := fmt.Sprintf("[%s] %s", time.Now().Format("15:04:05"), res.Message)
			rt.logs = append(rt.logs, logLine)
			if len(rt.logs) > 200 {
				rt.logs = rt.logs[len(rt.logs)-200:]
			}
			ev := TaskEvent{
				TaskID:           rec.ID,
				Type:             rec.Type,
				Status:           "running",
				Total:            rec.Total,
				Processed:        processed,
				SuccessCount:     okCount,
				FailCount:        failCount,
				SkippedCount:     skipCount,
				Email:            acc.Email,
				OK:               res.OK,
				SendVerifyStatus: res.SendVerifyStatus,
				Message:          res.Message,
			}
			// Persist periodic snapshot
			if processed%5 == 0 || processed == rec.Total {
				logsBytes, _ := json.Marshal(rt.logs)
				rec.Processed = processed
				rec.SuccessCount = okCount
				rec.FailCount = failCount
				rec.SkippedCount = skipCount
				rec.LogsJSON = string(logsBytes)
				_ = m.st.UpdateTask(rec)
			}
			statMu.Unlock()

			m.broadcast(rt, ev)
		}
	}

	for i := 0; i < nWorkers; i++ {
		wg.Add(1)
		go workerFn()
	}
	wg.Wait()

	finalStatus := "completed"
	if ctx.Err() != nil {
		finalStatus = "canceled"
	}
	logsBytes, _ := json.Marshal(rt.logs)
	rec.Status = finalStatus
	rec.Processed = processed
	rec.SuccessCount = okCount
	rec.FailCount = failCount
	rec.SkippedCount = skipCount
	rec.LogsJSON = string(logsBytes)
	rec.FinishedAt = store.NowISO()
	_ = m.st.UpdateTask(rec)

	m.broadcast(rt, TaskEvent{
		TaskID:       rec.ID,
		Type:         rec.Type,
		Status:       finalStatus,
		Total:        rec.Total,
		Processed:    processed,
		SuccessCount: okCount,
		FailCount:    failCount,
		SkippedCount: skipCount,
		Message:      fmt.Sprintf("任务结束（%s）：成功 %d / 失败 %d", finalStatus, okCount, failCount),
		Finished:     true,
	})
}

func (m *Manager) StopAll() {
	m.StopAllAndWait(0)
}

func (m *Manager) StopAllAndWait(timeout time.Duration) {
	m.mu.Lock()
	for _, rt := range m.active {
		rt.cancel()
	}
	m.mu.Unlock()
	if timeout <= 0 {
		return
	}
	done := make(chan struct{})
	go func() {
		m.runWg.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(timeout):
	}
}
