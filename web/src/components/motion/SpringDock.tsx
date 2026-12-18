import React, { useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';

export interface DockAction {
  id: string;
  label: string;
  shortcut: string;
  icon: LucideIcon;
  active?: boolean;
  onClick: () => void;
}

interface SpringDockProps {
  actions: DockAction[];
}

// Spring parameters aligned with PRD & reference devin-magpie-reg
const STIFFNESS = 300;
const DAMPING = 25;
const BASE_SIZE = 44;
const MAX_SCALE = 1.5;

export const SpringDock: React.FC<SpringDockProps> = ({ actions }) => {
  const dockRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const scalesRef = useRef<number[]>(actions.map(() => 1));
  const velocitiesRef = useRef<number[]>(actions.map(() => 0));
  const targetsRef = useRef<number[]>(actions.map(() => 1));
  const rafRef = useRef<number | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [isCompact, setIsCompact] = useState(false);
  const [canHover, setCanHover] = useState(true);
  const baseSizeRef = useRef<number>(BASE_SIZE);

  useEffect(() => {
    const syncViewport = () => {
      const compact = window.innerWidth < 640;
      const hoverCapable = window.matchMedia ? window.matchMedia('(hover: hover)').matches : true;
      setIsCompact(compact);
      setCanHover(hoverCapable);
      baseSizeRef.current = compact ? 36 : BASE_SIZE;
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  useEffect(() => {
    scalesRef.current = actions.map((_, i) => scalesRef.current[i] ?? 1);
    velocitiesRef.current = actions.map((_, i) => velocitiesRef.current[i] ?? 0);
    targetsRef.current = actions.map(() => 1);
  }, [actions.length]);

  useEffect(() => {
    const size = isCompact ? 36 : BASE_SIZE;
    baseSizeRef.current = size;
    for (let i = 0; i < actions.length; i++) {
      const btn = itemRefs.current[i];
      if (btn) {
        btn.style.width = `${size}px`;
        btn.style.height = `${size}px`;
        btn.style.transform = '';
      }
    }
  }, [isCompact, actions.length]);

  const startPhysicsLoop = () => {
    if (rafRef.current !== null) return;
    let last = performance.now();

    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.032);
      last = now;
      let moving = false;

      for (let i = 0; i < actions.length; i++) {
        const cur = scalesRef.current[i] ?? 1;
        const vel = velocitiesRef.current[i] ?? 0;
        const target = targetsRef.current[i] ?? 1;

        const force = (target - cur) * STIFFNESS;
        const nextVel = (vel + force * dt) * Math.exp(-DAMPING * dt);
        const nextScale = cur + nextVel * dt;

        scalesRef.current[i] = nextScale;
        velocitiesRef.current[i] = nextVel;

        if (Math.abs(target - nextScale) > 0.002 || Math.abs(nextVel) > 0.002) {
          moving = true;
        } else {
          scalesRef.current[i] = target;
          velocitiesRef.current[i] = 0;
        }

        const btn = itemRefs.current[i];
        if (btn) {
          const s = scalesRef.current[i];
          const w = baseSizeRef.current + (s - 1) * 28;
          const lift = (s - 1) * 18;
          btn.style.width = `${w.toFixed(1)}px`;
          btn.style.height = `${w.toFixed(1)}px`;
          btn.style.transform = `translateY(${-lift.toFixed(1)}px)`;
          const iconEl = btn.firstElementChild as HTMLElement | null;
          if (iconEl) {
            iconEl.style.transform = `scale(${s.toFixed(3)})`;
          }
        }
      }

      if (moving) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canHover) return;
    let closestIdx: number | null = null;
    let minDist = Infinity;

    for (let i = 0; i < actions.length; i++) {
      const btn = itemRefs.current[i];
      if (!btn) continue;
      const rect = btn.getBoundingClientRect();
      const center = rect.left + rect.width / 2;
      const dist = Math.abs(e.clientX - center);
      if (dist < minDist) {
        minDist = dist;
        closestIdx = i;
      }
      // Gaussian decay across neighboring icons
      const sigma = 72;
      const influence = Math.exp(-(dist * dist) / (2 * sigma * sigma));
      targetsRef.current[i] = 1 + (MAX_SCALE - 1) * influence;
    }
    setHoveredIdx(minDist < 48 ? closestIdx : null);
    startPhysicsLoop();
  };

  const handleMouseLeave = () => {
    targetsRef.current = actions.map(() => 1);
    setHoveredIdx(null);
    startPhysicsLoop();
  };

  const baseSize = isCompact ? 36 : BASE_SIZE;

  return (
    <div className="pointer-events-none fixed bottom-2.5 left-0 right-0 z-40 flex justify-center px-2 sm:bottom-4 sm:px-4">
      <div
        ref={dockRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        className="spring-dock-bar no-scrollbar pointer-events-auto relative flex h-[52px] max-w-[calc(100vw-16px)] items-end gap-1 overflow-x-auto rounded-[20px] border border-white/15 bg-[#0c0f18]/78 px-2 pb-1.5 shadow-[0_22px_54px_-12px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.16)] backdrop-blur-2xl sm:h-[60px] sm:gap-2 sm:overflow-visible sm:rounded-[22px] sm:px-3 sm:pb-2"
      >
        {actions.map((act, idx) => {
          const Icon = act.icon;
          const isHovered = canHover && hoveredIdx === idx;
          return (
            <div key={act.id} className="relative flex shrink-0 flex-col items-center">
              {isHovered && (
                <div className="spring-dock-tooltip pointer-events-none absolute -top-11 whitespace-nowrap rounded-lg border border-white/15 bg-[#121622]/95 px-2.5 py-1 text-[11.5px] font-medium text-white shadow-xl backdrop-blur-xl">
                  <span>{act.label}</span>
                  <span className="ml-1.5 font-mono text-[10px] text-[#f5c26b]">{act.shortcut}</span>
                </div>
              )}
              <button
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                type="button"
                onClick={act.onClick}
                aria-label={act.label}
                style={{ width: baseSize, height: baseSize }}
                className={`relative flex shrink-0 items-center justify-center rounded-xl border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#f5c26b]/45 sm:rounded-2xl ${
                  act.active
                    ? 'border-[#f5c26b]/45 bg-gradient-to-b from-[#f5c26b]/24 to-[#f5c26b]/8 text-[#f5c26b] shadow-[0_0_20px_-6px_rgba(245,194,107,0.7)]'
                    : 'border-white/10 bg-white/[0.045] text-[#cbd5e1] hover:border-white/25 hover:text-white'
                }`}
              >
                <span className="pointer-events-none flex items-center justify-center">
                  <Icon className="h-[17px] w-[17px] sm:h-[19px] sm:w-[19px]" />
                </span>
                {act.active && (
                  <span className="absolute -bottom-1.5 h-1 w-1 rounded-full bg-[#f5c26b] shadow-[0_0_6px_#f5c26b]" />
                )}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
