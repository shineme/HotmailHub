package store_test

import (
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"

	"hotmailhub/internal/graph"
	"hotmailhub/internal/store"
)

func TestMultiFormatImportAndCrossServiceClaim(t *testing.T) {
	tmp := t.TempDir()
	st, err := store.Open(tmp)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	raw := `
# four part
alice@hotmail.com----pass1----9e5f94bc-e8a4-4e73-b8be-63364c29d753----RT_ALICE
# three part
bob@hotmail.com----9e5f94bc-e8a4-4e73-b8be-63364c29d753----RT_BOB
`
	items, errs := graph.ParseImportRaw(raw, "")
	if len(errs) != 0 || len(items) != 2 {
		t.Fatalf("parse text failed: items=%d errs=%v", len(items), errs)
	}

	// Also parse pool.json with legacy platforms
	poolJSON := `{"version":1,"accounts":[{"email":"carol@hotmail.com","clientId":"9e5f94bc-e8a4-4e73-b8be-63364c29d753","refreshToken":"RT_CAROL","status":"available","platforms":{"devin":{"used":true}}}]}`
	jItems, jErrs := graph.ParseImportRaw(poolJSON, "")
	if len(jErrs) != 0 || len(jItems) != 1 {
		t.Fatalf("parse pool.json failed: %v", jErrs)
	}
	items = append(items, jItems...)

	stats, err := st.ImportAccounts(items, 1, "update")
	if err != nil {
		t.Fatalf("import failed: %v", err)
	}
	if stats.Imported != 3 {
		t.Fatalf("expected 3 imported, got %d", stats.Imported)
	}

	// Mark all available
	_, _ = st.BatchUpdateStatus([]string{"alice@hotmail.com", "bob@hotmail.com", "carol@hotmail.com"}, store.StatusAvailable)

	// Concurrent claim for service "devin" (carol already used devin via pool.json import, so only alice & bob should be claimable!)
	var wg sync.WaitGroup
	var mu sync.Mutex
	claimedDevin := make([]string, 0)
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			res, cerr := st.ClaimEmails(store.ClaimRequest{
				Service:      "devin",
				Count:        1,
				Mode:         "lease",
				LeaseSeconds: 60,
			})
			if cerr == nil && len(res) == 1 {
				mu.Lock()
				claimedDevin = append(claimedDevin, res[0].Email)
				mu.Unlock()
				_ = st.MarkServiceUsed(res[0].Email, "devin", res[0].LeaseID, "worker-1", nil)
			}
		}()
	}
	wg.Wait()

	if len(claimedDevin) != 2 {
		t.Fatalf("expected exactly 2 claims for devin (carol skipped), got %v", claimedDevin)
	}
	if claimedDevin[0] == claimedDevin[1] {
		t.Fatalf("duplicate email claimed concurrently for same service: %v", claimedDevin)
	}

	// Subsequent devin claim must fail with ErrNoAvailableEmail
	if _, err := st.ClaimEmails(store.ClaimRequest{Service: "devin", Count: 1}); err != store.ErrNoAvailableEmail {
		t.Fatalf("expected ErrNoAvailableEmail for devin, got %v", err)
	}

	// Cross-service reuse: "cursor" MUST be able to claim all 3 emails!
	cursorClaims, err := st.ClaimEmails(store.ClaimRequest{Service: "cursor", Count: 10, Mode: "consume"})
	if err != nil || len(cursorClaims) != 3 {
		t.Fatalf("expected 3 claims for cursor reuse, got len=%d err=%v", len(cursorClaims), err)
	}

	// Subsequent cursor claim must be exhausted
	if _, err := st.ClaimEmails(store.ClaimRequest{Service: "cursor", Count: 1}); err != store.ErrNoAvailableEmail {
		t.Fatalf("expected ErrNoAvailableEmail for cursor after consume, got %v", err)
	}
}

func TestLeaseExpirationAndBlockService(t *testing.T) {
	tmp := t.TempDir()
	st, err := store.Open(tmp)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	_, err = st.ImportAccounts([]store.ImportAccountInput{
		{Email: "dave@hotmail.com", ClientID: "cid-1", RefreshToken: "rt-1", Status: store.StatusAvailable},
	}, 1, "update")
	if err != nil {
		t.Fatalf("import: %v", err)
	}

	// Claim with 1s lease
	res, err := st.ClaimEmails(store.ClaimRequest{Service: "openai", Count: 1, Mode: "lease", LeaseSeconds: 1})
	if err != nil || len(res) != 1 {
		t.Fatalf("claim failed: %v", err)
	}

	// Wait for expiry and reap
	time.Sleep(1100 * time.Millisecond)
	reaped, err := st.ReapExpiredLeases()
	if err != nil || reaped != 1 {
		t.Fatalf("expected 1 reaped lease, got %d err=%v", reaped, err)
	}

	// Should be claimable again by openai
	res2, err := st.ClaimEmails(store.ClaimRequest{Service: "openai", Count: 1, Mode: "lease", LeaseSeconds: 60})
	if err != nil || len(res2) != 1 {
		t.Fatalf("expected reclaim after expiry, got %v", err)
	}

	// Block for openai only
	if err := st.ReleaseServiceLease("dave@hotmail.com", "openai", res2[0].LeaseID, true, "blocked"); err != nil {
		t.Fatalf("block release failed: %v", err)
	}
	if _, err := st.ClaimEmails(store.ClaimRequest{Service: "openai", Count: 1}); err != store.ErrNoAvailableEmail {
		t.Fatalf("expected blocked email excluded for openai, got %v", err)
	}
	// Still claimable for claude
	if res3, err := st.ClaimEmails(store.ClaimRequest{Service: "claude", Count: 1}); err != nil || len(res3) != 1 {
		t.Fatalf("expected claude to still claim dave, got %v", err)
	}
}

func TestServiceTypesAndGroupMatrix(t *testing.T) {
	tmp := t.TempDir()
	st, err := store.Open(tmp)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	// Default seeded devin and cursor exist
	list, err := st.ListServiceTypes(true)
	if err != nil || len(list) < 2 {
		t.Fatalf("expected seeded service types, got %d err=%v", len(list), err)
	}

	// Create custom task type
	created, err := st.CreateServiceType(store.ServiceType{
		Code:            "OpenAI_Reg",
		Name:            "OpenAI 注册",
		Color:           "#34d399",
		DefaultLeaseSec: 450,
		NeedSendDefault: true,
	})
	if err != nil || created.Code != "openai_reg" {
		t.Fatalf("create service type failed: %+v err=%v", created, err)
	}

	_, _ = st.ImportAccounts([]store.ImportAccountInput{
		{Email: "u1@hotmail.com", ClientID: "cid", RefreshToken: "rt", Status: store.StatusAvailable},
		{Email: "u2@hotmail.com", ClientID: "cid", RefreshToken: "rt", Status: store.StatusAvailable},
	}, 1, "update")

	// Consume 1 for devin
	if _, err := st.ClaimEmails(store.ClaimRequest{Service: "devin", Count: 1, Mode: "consume"}); err != nil {
		t.Fatalf("claim devin failed: %v", err)
	}

	groups, err := st.ListGroups("")
	if err != nil || len(groups) == 0 {
		t.Fatalf("list groups failed: %v", err)
	}
	stats := groups[0].ServiceStats
	var devinStat, cursorStat *store.GroupServiceStat
	for i := range stats {
		if stats[i].Code == "devin" {
			devinStat = &stats[i]
		} else if stats[i].Code == "cursor" {
			cursorStat = &stats[i]
		}
	}
	if devinStat == nil || devinStat.Used != 1 || devinStat.Remaining != 1 {
		t.Fatalf("unexpected devin group stat: %+v", devinStat)
	}
	if cursorStat == nil || cursorStat.Used != 0 || cursorStat.Remaining != 2 {
		t.Fatalf("unexpected cursor group stat: %+v", cursorStat)
	}
}

func TestStaleTaskRecoveryAndForceCancel(t *testing.T) {
	tmp := t.TempDir()
	st, err := store.Open(tmp)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	// Seed 2 running tasks and 1 completed task
	_ = st.CreateTask(store.TaskRecord{
		ID:        "tsk_stale1",
		Type:      "check_inbox",
		Status:    "running",
		Total:     100,
		Processed: 25,
		LogsJSON:  `["[15:00:00] started"]`,
		StartedAt: store.NowISO(),
	})
	_ = st.CreateTask(store.TaskRecord{
		ID:        "tsk_stale2",
		Type:      "check_token",
		Status:    "running",
		Total:     50,
		Processed: 10,
		LogsJSON:  `[]`,
		StartedAt: store.NowISO(),
	})
	_ = st.CreateTask(store.TaskRecord{
		ID:         "tsk_done",
		Type:       "check_inbox",
		Status:     "completed",
		Total:      10,
		Processed:  10,
		LogsJSON:   `["done"]`,
		StartedAt:  store.NowISO(),
		FinishedAt: store.NowISO(),
	})

	// 1. ForceCancelTaskIfRunning cancels a single running task
	ok, err := st.ForceCancelTaskIfRunning("tsk_stale1")
	if err != nil || !ok {
		t.Fatalf("expected ForceCancelTaskIfRunning true, got ok=%v err=%v", ok, err)
	}
	rec1, err := st.GetTask("tsk_stale1")
	if err != nil || rec1.Status != "canceled" || rec1.FinishedAt == "" {
		t.Fatalf("unexpected tsk_stale1 after force cancel: %+v err=%v", rec1, err)
	}
	// Calling again should return false since it's no longer running
	if ok2, _ := st.ForceCancelTaskIfRunning("tsk_stale1"); ok2 {
		t.Fatalf("expected second ForceCancelTaskIfRunning to return false")
	}

	// 2. MarkStaleRunningTasksInterrupted recovers remaining running task only
	n, err := st.MarkStaleRunningTasksInterrupted()
	if err != nil || n != 1 {
		t.Fatalf("expected 1 stale task recovered, got n=%d err=%v", n, err)
	}
	rec2, err := st.GetTask("tsk_stale2")
	if err != nil || rec2.Status != "interrupted" || rec2.FinishedAt == "" {
		t.Fatalf("unexpected tsk_stale2 after recovery: %+v err=%v", rec2, err)
	}
	var logs2 []string
	if err := json.Unmarshal([]byte(rec2.LogsJSON), &logs2); err != nil || len(logs2) != 1 || !strings.Contains(logs2[0], "interrupted") {
		t.Fatalf("expected recovery log entry, got: %s", rec2.LogsJSON)
	}

	// Completed task remains untouched
	recDone, _ := st.GetTask("tsk_done")
	if recDone.Status != "completed" {
		t.Fatalf("completed task should not change, got %s", recDone.Status)
	}
}
