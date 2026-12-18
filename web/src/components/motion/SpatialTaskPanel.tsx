import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { Activity, CheckCircle2, Clock, Loader2, X, XCircle } from 'lucide-react';
import type { TaskRecord } from '../../lib/api';

interface SpatialTaskPanelProps {
  open: boolean;
  originRect: DOMRect | null;
  tasks: TaskRecord[];
  onClose: () => void;
  onOpenTasksPage: () => void;
}

const taskTypeLabel: Record<string, string> = {
  check_inbox: '深度收件箱 + 发件权限检测',
  check_token: '轻量令牌 + Scope 检测',
  check_send_probe: '真实发件通道实测',
  refresh_tokens: '批量令牌刷新 / 保活',
};

// Interaction 05: Spatial Card Expansion — Expands from card slot into full 4-column task panel and collapses back along same path
export const SpatialTaskPanel: React.FC<SpatialTaskPanelProps> = ({
  open,
  originRect,
  tasks,
  onClose,
  onOpenTasksPage,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const lastRectRef = useRef<DOMRect | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  if (open && originRect) {
    lastRectRef.current = originRect;
  }

  const runCloseAnimation = (notifyParent: boolean) => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    const panel = panelRef.current;
    const rect = originRect || lastRectRef.current;
    if (!panel || !rect) {
      setRendered(false);
      setClosing(false);
      if (notifyParent) onClose();
      return;
    }
    setClosing(true);
    const dest = panel.getBoundingClientRect();
    const dx = rect.left + rect.width / 2 - (dest.left + dest.width / 2);
    const dy = rect.top + rect.height / 2 - (dest.top + dest.height / 2);
    const sx = Math.max(0.12, rect.width / Math.max(dest.width, 1));
    const sy = Math.max(0.12, rect.height / Math.max(dest.height, 1));

    panel.style.transition = 'transform 300ms cubic-bezier(0.32, 0.72, 0, 1), opacity 240ms ease';
    panel.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
    panel.style.opacity = '0';

    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setRendered(false);
      setClosing(false);
      if (notifyParent) onClose();
    }, 290);
  };

  useEffect(() => {
    if (open) {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setRendered(true);
      setClosing(false);
    } else if (rendered && !closing) {
      runCloseAnimation(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const handleClose = () => {
    if (closing) return;
    runCloseAnimation(true);
  };

  useLayoutEffect(() => {
    if (!open || !rendered) return;
    const panel = panelRef.current;
    if (!panel) return;

    if (originRect) {
      const dest = panel.getBoundingClientRect();
      const dx = originRect.left + originRect.width / 2 - (dest.left + dest.width / 2);
      const dy = originRect.top + originRect.height / 2 - (dest.top + dest.height / 2);
      const sx = Math.max(0.12, originRect.width / Math.max(dest.width, 1));
      const sy = Math.max(0.12, originRect.height / Math.max(dest.height, 1));

      panel.style.transition = 'none';
      panel.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
      panel.style.opacity = '0.25';

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          panel.style.transition = 'transform 430ms cubic-bezier(0.16, 1, 0.3, 1), opacity 280ms ease';
          panel.style.transform = 'translate3d(0, 0, 0) scale(1, 1)';
          panel.style.opacity = '1';
        });
      });
    }
  }, [open, rendered, originRect]);

  useEffect(() => {
    if (!rendered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rendered, originRect]);

  if (!rendered) return null;

  const runningCount = tasks.filter((t) => t.status === 'running').length;
  const doneCount = tasks.filter((t) => t.status === 'completed').length;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8">
      <div
        onClick={handleClose}
        className={`modal-backdrop fixed inset-0 bg-black/72 backdrop-blur-lg transition-opacity duration-300 ${
          closing ? 'opacity-0' : 'opacity-100'
        }`}
      />

      <div
        ref={panelRef}
        className="glass-panel relative z-10 flex max-h-[86vh] w-full max-w-6xl flex-col overflow-hidden rounded-[28px] border border-white/15 shadow-[0_36px_110px_-20px_rgba(0,0,0,0.95)]"
      >
        <div className="border-beam" style={{ '--beam-duration': '7s' } as React.CSSProperties} />

        {/* Layer 1: Header */}
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: closing ? 0 : 1, y: closing ? -6 : 0 }}
          transition={{ duration: 0.28, delay: 0.08 }}
          className="relative z-10 flex flex-wrap items-center justify-between gap-4 border-b border-white/10 px-7 py-5"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-[#8ab4ff]/35 bg-[#8ab4ff]/15 text-[#8ab4ff]">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-[18px] font-bold text-white">今日任务空间全景面板</h3>
              <p className="text-[12px] text-[#848ea3]">
                横向 4 列空间排布 · 运行中 <span className="font-mono text-[#8ab4ff]">{runningCount}</span> · 已完成{' '}
                <span className="font-mono text-[#4ade80]">{doneCount}</span> · 共 {tasks.length} 项调度
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button type="button" onClick={onOpenTasksPage} className="obs-btn obs-btn-gold text-xs">
              新建测活 / 刷新任务
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-[#aab3c5] transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </motion.div>

        {/* Layer 2: Strict 4-column horizontal grid (wraps cleanly past 4) */}
        <div className="relative z-10 overflow-y-auto px-7 py-6">
          {tasks.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 text-sm text-[#78839a]">
              暂无批量任务记录，点击右上角即可发起测活或发件实测
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {tasks.map((task, idx) => {
                const pct = task.total > 0 ? Math.round((task.processed / task.total) * 100) : 0;
                const isRunning = task.status === 'running';
                return (
                  <motion.div
                    key={task.id}
                    initial={{ opacity: 0, y: 14, scale: 0.96 }}
                    animate={{
                      opacity: closing ? 0 : 1,
                      y: closing ? 8 : 0,
                      scale: closing ? 0.96 : 1,
                    }}
                    transition={{
                      duration: 0.34,
                      delay: closing ? 0 : 0.1 + idx * 0.04,
                      ease: [0.16, 1, 0.3, 1],
                    }}
                    className="relative flex flex-col justify-between rounded-2xl border border-white/10 bg-white/[0.035] p-4 backdrop-blur-md transition hover:border-white/20 hover:bg-white/[0.055]"
                  >
                    <div>
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[11px] text-[#78839a]">{task.id}</span>
                        {isRunning ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#8ab4ff]/15 px-2 py-0.5 text-[11px] text-[#8ab4ff]">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            运行中
                          </span>
                        ) : task.status === 'completed' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#4ade80]/15 px-2 py-0.5 text-[11px] text-[#4ade80]">
                            <CheckCircle2 className="h-3 w-3" />
                            已完成
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#fb7185]/15 px-2 py-0.5 text-[11px] text-[#fb7185]">
                            <XCircle className="h-3 w-3" />
                            {task.status}
                          </span>
                        )}
                      </div>

                      <div className="text-[13.5px] font-semibold text-white">
                        {taskTypeLabel[task.type] || task.type}
                      </div>

                      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/8">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#f5c26b] to-[#4ade80] transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    <div className="mt-3.5 flex items-center justify-between border-t border-white/8 pt-2.5 font-mono text-[11.5px]">
                      <span className="text-[#aab3c5]">
                        {task.processed}/{task.total}
                      </span>
                      <span className="text-[#4ade80]">✓ {task.success_count}</span>
                      <span className="text-[#fb7185]">✗ {task.fail_count}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-1 font-mono text-[10px] text-[#78839a]">
                      <Clock className="h-3 w-3" />
                      <span>{task.started_at ? new Date(task.started_at).toLocaleString('zh-CN', { hour12: false }) : '--'}</span>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
