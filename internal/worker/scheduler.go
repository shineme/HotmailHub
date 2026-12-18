package worker

import (
	"context"
	"log"
	"time"

	"hotmailhub/internal/store"
)

// StartBackgroundScheduler runs periodic lease reaping, log retention cleanup, and auto-keepalive.
func StartBackgroundScheduler(ctx context.Context, st *store.Store, mgr *Manager) {
	leaseTicker := time.NewTicker(30 * time.Second)
	keepaliveTicker := time.NewTicker(1 * time.Hour)

	go func() {
		defer leaseTicker.Stop()
		defer keepaliveTicker.Stop()

		for {
			select {
			case <-ctx.Done():
				return
			case <-leaseTicker.C:
				if n, err := st.ReapExpiredLeases(); err == nil && n > 0 {
					log.Printf("[scheduler] reaped %d expired lease(s)", n)
				}
			case <-keepaliveTicker.C:
				settings, err := st.GetSettings()
				if err != nil {
					continue
				}
				st.PurgeOldLogs(settings.LogRetentionDays)
				if settings.AutoKeepaliveEnabled {
					runAutoKeepalive(st, mgr, settings)
				}
			}
		}
	}()
}

func runAutoKeepalive(st *store.Store, mgr *Manager, settings store.SystemSettings) {
	groups, err := st.ListGroups("")
	if err != nil {
		return
	}
	for _, g := range groups {
		if !g.AutoKeepalive {
			continue
		}
		days := g.KeepaliveIntervalDays
		if days <= 0 {
			days = settings.KeepaliveDays
		}
		gid := g.ID
		targets, err := st.ListTargetAccountsForTask("stale_refresh", &gid, nil, days)
		if err != nil || len(targets) == 0 {
			continue
		}
		rec, err := mgr.StartTask(StartTaskRequest{
			Type:      "refresh_tokens",
			Scope:     "stale_refresh",
			GroupID:   &gid,
			Workers:   settings.KeepaliveWorkers,
			StaleDays: days,
		})
		if err == nil && rec != nil {
			log.Printf("[keepalive] started background refresh task %s for group %s (%d accounts)", rec.ID, g.Name, rec.Total)
		}
	}
}
