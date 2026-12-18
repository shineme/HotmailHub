import React, { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { RotateCw } from 'lucide-react';

interface FlipMetricCardProps {
  front: React.ReactNode;
  back: React.ReactNode;
  beam?: boolean;
  beamColor2?: string;
  beamColor3?: string;
  disabledFlip?: boolean;
  className?: string;
}

// Interaction 03: 3D Card Hover & Flip (Y-axis 180° spring flip with hover tilt & lift, drag-safe & backface hit-test safe)
export const FlipMetricCard: React.FC<FlipMetricCardProps> = ({
  front,
  back,
  beam = false,
  beamColor2 = '#f5c26b',
  beamColor3 = '#7db1ff',
  disabledFlip = false,
  className = '',
}) => {
  const [flipped, setFlipped] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const downPos = useRef<{ x: number; y: number } | null>(null);

  const handlePointerDown = (e: React.PointerEvent) => {
    downPos.current = { x: e.clientX, y: e.clientY };
  };

  const handleClick = (e: React.MouseEvent) => {
    if (disabledFlip) return;
    if (downPos.current) {
      const dist = Math.hypot(e.clientX - downPos.current.x, e.clientY - downPos.current.y);
      if (dist > 6) return;
    }
    if ((e.target as HTMLElement).closest('button, a, input, select')) {
      return;
    }
    setFlipped((v) => !v);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    el.style.setProperty('--mx', `${x}px`);
    el.style.setProperty('--my', `${y}px`);
    el.style.setProperty('--spot-opacity', '1');

    if (rect.height <= 520 && rect.width <= 820) {
      const nx = (x / Math.max(rect.width, 1) - 0.5) * 2;
      const ny = (y / Math.max(rect.height, 1) - 0.5) * 2;
      const rx = (-ny * 3.5).toFixed(2);
      const ry = (nx * 3.5).toFixed(2);
      el.style.transition = 'transform 110ms cubic-bezier(0.16, 1, 0.3, 1)';
      el.style.transform = `perspective(1200px) rotateX(${rx}deg) rotateY(${ry}deg) translateY(-4px)`;
    }
  };

  const handleMouseLeave = () => {
    const el = wrapRef.current;
    if (!el) return;
    el.style.setProperty('--spot-opacity', '0');
    el.style.transition = 'transform 480ms cubic-bezier(0.16, 1, 0.3, 1)';
    el.style.transform = 'perspective(1200px) rotateX(0deg) rotateY(0deg) translateY(0px)';
  };

  return (
    <div
      ref={wrapRef}
      onPointerDown={handlePointerDown}
      onClick={handleClick}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      style={
        {
          '--beam-color-2': beamColor2,
          '--beam-color-3': beamColor3,
        } as React.CSSProperties
      }
      className={`perspective-1200 spotlight-card spotlight-card-tilt cursor-pointer select-none rounded-[20px] ${className}`}
    >
      <motion.div
        animate={{ rotateY: flipped ? 180 : 0 }}
        transition={{ type: 'spring', stiffness: 260, damping: 24, mass: 0.9 }}
        className="preserve-3d relative h-full min-h-[210px] w-full"
      >
        {/* Front Face */}
        <div
          className={`backface-hidden glass-panel absolute inset-0 overflow-hidden rounded-[20px] p-5 ${
            flipped ? 'pointer-events-none' : 'pointer-events-auto'
          }`}
        >
          <div className="spotlight-glow" />
          <div className="spotlight-border" />
          {beam && <div className="border-beam" />}
          <div className="relative z-10 flex h-full flex-col justify-between">
            {front}
            <div className="mt-2 flex items-center justify-end gap-1 text-[10.5px] text-[#78839a]">
              <RotateCw className="h-3 w-3" />
              <span>点击翻转图表</span>
            </div>
          </div>
        </div>

        {/* Back Face */}
        <div
          style={{ transform: 'rotateY(180deg)' }}
          className={`backface-hidden glass-panel absolute inset-0 overflow-hidden rounded-[20px] p-5 ${
            flipped ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <div className="spotlight-glow" />
          <div className="spotlight-border" />
          {beam && <div className="border-beam" />}
          <div className="relative z-10 flex h-full flex-col justify-between">
            {back}
            <div className="mt-2 flex items-center justify-end gap-1 text-[10.5px] text-[#f5c26b]">
              <RotateCw className="h-3 w-3" />
              <span>点击返回正面</span>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
