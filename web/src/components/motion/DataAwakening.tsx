import React, { useEffect, useId, useRef, useState } from 'react';
import type { TrendPoint } from '../../lib/api';

interface AnimatedNumberProps {
  value: number;
  decimals?: number;
  suffix?: string;
  durationMs?: number;
  className?: string;
}

// Interaction 01: Data Awakening — Ease-Out count-up from 0 on initial mount, smooth delta without flicker afterwards
export const AnimatedNumber: React.FC<AnimatedNumberProps> = ({
  value,
  decimals = 0,
  suffix = '',
  durationMs = 950,
  className = '',
}) => {
  const [display, setDisplay] = useState(0);
  const prevRef = useRef(0);
  const hasAwakenedRef = useRef(false);

  useEffect(() => {
    const startVal = hasAwakenedRef.current ? prevRef.current : 0;
    const targetVal = Number.isFinite(value) ? value : 0;
    if (startVal === targetVal && hasAwakenedRef.current) {
      return;
    }

    const dur = hasAwakenedRef.current ? 420 : durationMs;
    const startTime = performance.now();
    let raf = 0;

    const step = (now: number) => {
      const t = Math.min((now - startTime) / dur, 1);
      // Ease-Out Expo
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      const cur = startVal + (targetVal - startVal) * eased;
      setDisplay(cur);
      if (t < 1) {
        raf = requestAnimationFrame(step);
      } else {
        prevRef.current = targetVal;
        hasAwakenedRef.current = true;
      }
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, durationMs]);

  const formatted =
    decimals > 0
      ? display.toFixed(decimals)
      : Math.round(display).toLocaleString('en-US');

  return (
    <span className={`font-mono-num ${className}`}>
      {formatted}
      {suffix}
    </span>
  );
};

interface AwakeningTrendChartProps {
  data: TrendPoint[];
  height?: number;
}

// Interaction 01: SVG trend line drawing from left to right via stroke-dashoffset
export const AwakeningTrendChart: React.FC<AwakeningTrendChartProps> = ({ data, height = 164 }) => {
  const gradId = useId();
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    setDrawn(false);
    const id = requestAnimationFrame(() => {
      requestAnimationFrame(() => setDrawn(true));
    });
    return () => cancelAnimationFrame(id);
  }, [data.length]);

  const width = 560;
  const padX = 16;
  const padY = 18;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const safeData = data.length > 0 ? data : [{ label: '--', claims: 0, reads: 0, sends: 0, checks: 0 }];
  const maxVal = Math.max(
    4,
    ...safeData.map((d) => Math.max(d.claims + d.reads, d.sends, d.checks))
  );

  const buildPath = (picker: (p: TrendPoint) => number) => {
    return safeData
      .map((pt, i) => {
        const x = padX + (safeData.length === 1 ? innerW / 2 : (i / (safeData.length - 1)) * innerW);
        const y = padY + innerH - (picker(pt) / maxVal) * innerH;
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const claimsReadsPath = buildPath((p) => p.claims + p.reads);
  const sendsPath = buildPath((p) => p.sends);
  const areaPath =
    claimsReadsPath +
    ` L${(padX + innerW).toFixed(1)},${(padY + innerH).toFixed(1)} L${padX.toFixed(1)},${(padY + innerH).toFixed(1)} Z`;

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full overflow-visible">
        <defs>
          <linearGradient id={`${gradId}-area`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f5c26b" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#f5c26b" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Subtle horizontal guide lines */}
        {[0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = padY + innerH * (1 - ratio);
          return (
            <line
              key={ratio}
              x1={padX}
              x2={width - padX}
              y1={y}
              y2={y}
              stroke="rgba(255,255,255,0.06)"
              strokeDasharray="3 4"
            />
          );
        })}

        {/* Area fill */}
        <path
          d={areaPath}
          fill={`url(#${gradId}-area)`}
          style={{
            opacity: drawn ? 1 : 0,
            transition: 'opacity 700ms ease 250ms',
          }}
        />

        {/* Primary API Claims + Reads Line */}
        <path
          d={claimsReadsPath}
          fill="none"
          stroke="#f5c26b"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          strokeDasharray="1"
          strokeDashoffset={drawn ? 0 : 1}
          style={{
            transition: 'stroke-dashoffset 1100ms cubic-bezier(0.16, 1, 0.3, 1)',
            filter: 'drop-shadow(0 0 8px rgba(245, 194, 107, 0.45))',
          }}
        />

        {/* Secondary Outbound Sends Line */}
        <path
          d={sendsPath}
          fill="none"
          stroke="#8ab4ff"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          strokeDasharray="1"
          strokeDashoffset={drawn ? 0 : 1}
          style={{
            transition: 'stroke-dashoffset 1250ms cubic-bezier(0.16, 1, 0.3, 1) 120ms',
          }}
        />
      </svg>

      {/* X axis labels */}
      <div className="mt-1 flex justify-between px-2 font-mono text-[10.5px] text-[#78839a]">
        {safeData
          .filter((_, idx) => idx === 0 || idx === Math.floor(safeData.length / 2) || idx === safeData.length - 1)
          .map((pt, i) => (
            <span key={i}>{pt.label}</span>
          ))}
      </div>
    </div>
  );
};
