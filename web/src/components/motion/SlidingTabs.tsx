import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';

export interface TabOption {
  id: string;
  label: string;
  count?: number;
}

interface SlidingTabsProps {
  options: TabOption[];
  value: string;
  onChange: (id: string) => void;
  className?: string;
}

// Interaction 04: Sliding Highlight Pill (adaptive width & height with spring overshoot)
export const SlidingTabs: React.FC<SlidingTabsProps> = ({ options, value, onChange, className = '' }) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  const syncBox = () => {
    const btn = btnRefs.current[value];
    if (!btn) return;
    setBox({
      left: btn.offsetLeft,
      top: btn.offsetTop,
      width: btn.offsetWidth,
      height: btn.offsetHeight,
    });
  };

  useLayoutEffect(() => {
    syncBox();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, options.length]);

  useEffect(() => {
    window.addEventListener('resize', syncBox);
    const wrap = wrapRef.current;
    let ro: ResizeObserver | null = null;
    if (wrap && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => syncBox());
      ro.observe(wrap);
    }
    return () => {
      window.removeEventListener('resize', syncBox);
      ro?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <div
      ref={wrapRef}
      className={`relative inline-flex flex-wrap items-center gap-1 rounded-2xl border border-white/10 bg-white/[0.03] p-1 backdrop-blur-xl ${className}`}
    >
      {box && (
        <motion.div
          aria-hidden
          initial={false}
          animate={{
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
          }}
          transition={{
            type: 'spring',
            stiffness: 420,
            damping: 26,
            mass: 0.75,
          }}
          className="pointer-events-none absolute z-0 rounded-xl border border-[#f5c26b]/35 bg-gradient-to-r from-[#f5c26b]/20 to-[#8ab4ff]/15 shadow-[0_6px_18px_-6px_rgba(245,194,107,0.45),inset_0_1px_0_rgba(255,255,255,0.2)]"
        />
      )}

      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            ref={(el) => {
              btnRefs.current[opt.id] = el;
            }}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`relative z-10 flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12.5px] font-medium outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-[#f5c26b]/45 ${
              active ? 'text-white' : 'text-[#9aa5ba] hover:text-white'
            }`}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span
                className={`rounded-full px-1.5 py-0.2 font-mono text-[10.5px] ${
                  active ? 'bg-[#f5c26b]/25 text-[#f5c26b]' : 'bg-white/5 text-[#78839a]'
                }`}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
