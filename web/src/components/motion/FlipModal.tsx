import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface FlipModalProps {
  open: boolean;
  originRect: DOMRect | null;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}

// Interaction D: In-Place FLIP Morph Expansion from trigger button rect and reverse collapse
export const FlipModal: React.FC<FlipModalProps> = ({
  open,
  originRect,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-3xl',
  children,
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
    const sx = Math.max(0.08, rect.width / Math.max(dest.width, 1));
    const sy = Math.max(0.08, rect.height / Math.max(dest.height, 1));

    panel.style.transition = 'transform 260ms cubic-bezier(0.32, 0.72, 0, 1), opacity 220ms ease';
    panel.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
    panel.style.opacity = '0';

    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setRendered(false);
      setClosing(false);
      if (notifyParent) onClose();
    }, 250);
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

    const rect = originRect || lastRectRef.current;
    if (rect) {
      const dest = panel.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - (dest.left + dest.width / 2);
      const dy = rect.top + rect.height / 2 - (dest.top + dest.height / 2);
      const sx = Math.max(0.08, rect.width / Math.max(dest.width, 1));
      const sy = Math.max(0.08, rect.height / Math.max(dest.height, 1));

      panel.style.transition = 'none';
      panel.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
      panel.style.opacity = '0.2';

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          panel.style.transition = 'transform 360ms cubic-bezier(0.16, 1, 0.3, 1), opacity 240ms ease';
          panel.style.transform = 'translate3d(0, 0, 0) scale(1, 1)';
          panel.style.opacity = '1';
        });
      });
    } else {
      panel.style.transition = 'none';
      panel.style.transform = 'scale(0.92)';
      panel.style.opacity = '0';
      requestAnimationFrame(() => {
        panel.style.transition = 'transform 300ms cubic-bezier(0.16, 1, 0.3, 1), opacity 220ms ease';
        panel.style.transform = 'scale(1)';
        panel.style.opacity = '1';
      });
    }
  }, [open, rendered, originRect]);

  useEffect(() => {
    if (!rendered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rendered, originRect, closing]);

  if (!rendered) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
      {/* Backdrop */}
      <div
        onClick={handleClose}
        className={`modal-backdrop fixed inset-0 bg-black/68 backdrop-blur-md transition-opacity duration-300 ${
          closing ? 'opacity-0' : 'opacity-100'
        }`}
      />

      {/* Morphing Glass Panel */}
      <div
        ref={panelRef}
        className={`glass-modal relative z-10 flex max-h-[88vh] w-full ${maxWidthClass} flex-col overflow-hidden rounded-[26px]`}
      >
        <div className="flex items-center justify-between border-b border-white/10 bg-white/[0.02] px-6 py-4">
          <div>
            <h3 className="text-[16px] font-semibold text-white">{title}</h3>
            {subtitle && <p className="mt-0.5 text-[12px] text-[#848ea3]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/12 bg-white/[0.06] text-[#aab3c5] transition hover:border-white/25 hover:bg-white/12 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>,
    document.body
  );
};
