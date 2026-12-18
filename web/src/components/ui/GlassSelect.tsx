import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  badge?: string;
  dotColor?: string;
}

interface GlassSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  size?: 'sm' | 'md';
  className?: string;
  disabled?: boolean;
}

export const GlassSelect: React.FC<GlassSelectProps> = ({
  value,
  onChange,
  options,
  placeholder = '请选择...',
  size = 'md',
  className = '',
  disabled = false,
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const [coords, setCoords] = useState<{ left: number; top: number; width: number; openUp: boolean }>({
    left: 0,
    top: 0,
    width: 200,
    openUp: false,
  });

  const selected = options.find((o) => o.value === value);

  const updatePosition = () => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const estMenuHeight = Math.min(options.length * 38 + 16, 280);
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estMenuHeight + 12 && rect.top > estMenuHeight + 12;
    setCoords({
      left: rect.left,
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      width: Math.max(rect.width, 160),
      openUp,
    });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const idx = options.findIndex((o) => o.value === value);
    setHighlightIdx(idx >= 0 ? idx : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onScrollOrResize = () => updatePosition();
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options.length]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => (i + 1) % Math.max(options.length, 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => (i - 1 + options.length) % Math.max(options.length, 1));
    } else if (e.key === 'Enter' && highlightIdx >= 0 && options[highlightIdx]) {
      e.preventDefault();
      onChange(options[highlightIdx].value);
      setOpen(false);
    }
  };

  const padCls = size === 'sm' ? 'min-h-[34px] px-3 py-1.5 text-[12px]' : 'min-h-[38px] px-3.5 py-2 text-[13px]';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={handleKeyDown}
        aria-expanded={open}
        className={`glass-select-trigger flex items-center justify-between gap-2.5 rounded-[12px] border text-left transition-all duration-200 ${padCls} ${
          open
            ? 'border-[#f5c26b]/60 bg-[#070a12]/90 shadow-[0_0_0_3px_rgba(245,194,107,0.12)]'
            : 'border-white/12 bg-[#04060c]/65 hover:border-white/22'
        } ${disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'} ${className}`}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          {selected?.dotColor && (
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: selected.dotColor }} />
          )}
          <span className={`truncate ${selected ? 'text-[#f4f6fa]' : 'text-[#78849b]'}`}>
            {selected ? selected.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#848ea3] transition-transform duration-200 ${
            open ? 'rotate-180 text-[#f5c26b]' : ''
          }`}
        />
      </button>

      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={menuRef}
              initial={{ opacity: 0, y: coords.openUp ? 6 : -6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: coords.openUp ? 4 : -4, scale: 0.97 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              style={{
                position: 'fixed',
                left: coords.left,
                top: coords.openUp ? undefined : coords.top,
                bottom: coords.openUp ? window.innerHeight - coords.top : undefined,
                width: coords.width,
                zIndex: 120,
              }}
              className="glass-select-menu max-h-[280px] overflow-y-auto rounded-[14px] border border-white/15 bg-[#0c101b]/96 p-1.5 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.1)] backdrop-blur-2xl"
            >
              {options.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightIdx;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-left text-[12.5px] transition-colors ${
                      isSelected
                        ? 'bg-gradient-to-r from-[#f5c26b]/20 to-[#f5c26b]/8 font-medium text-[#f5c26b]'
                        : isHighlighted
                          ? 'bg-white/[0.08] text-white'
                          : 'text-[#cbd5e1] hover:bg-white/[0.07] hover:text-white'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2 truncate">
                      {opt.dotColor && (
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: opt.dotColor }} />
                      )}
                      <span className="truncate">{opt.label}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {opt.badge && (
                        <span className="rounded-md bg-white/8 px-1.5 py-0.5 font-mono text-[10.5px] text-[#848ea3]">
                          {opt.badge}
                        </span>
                      )}
                      {isSelected && <Check className="h-3.5 w-3.5 text-[#f5c26b]" />}
                    </span>
                  </button>
                );
              })}
              {options.length === 0 && (
                <div className="px-3 py-2 text-center text-xs text-[#78849b]">暂无可选项</div>
              )}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  );
};
