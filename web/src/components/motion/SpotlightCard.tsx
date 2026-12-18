import React, { useRef } from 'react';

interface SpotlightCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  beam?: boolean;
  beamColor1?: string;
  beamColor2?: string;
  beamColor3?: string;
  beamDuration?: string;
  tilt?: boolean;
  maxTilt?: number; // capped at <= 4 deg per PRD
  liftOnHover?: boolean;
  spotColor?: string;
  spotBorderColor?: string;
}

export const SpotlightCard: React.FC<SpotlightCardProps> = ({
  children,
  className = '',
  beam = false,
  beamColor1 = 'rgba(245, 194, 107, 0.15)',
  beamColor2 = '#f5c26b',
  beamColor3 = '#7db1ff',
  beamDuration = '5.5s',
  tilt = false,
  maxTilt = 3.2,
  liftOnHover = false,
  spotColor = 'rgba(245, 194, 107, 0.14)',
  spotBorderColor = 'rgba(245, 194, 107, 0.58)',
  style,
  onMouseMove,
  onMouseLeave,
  ...rest
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const clampedMaxTilt = Math.min(Math.max(maxTilt, 0), 4);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      el.style.setProperty('--mx', `${x}px`);
      el.style.setProperty('--my', `${y}px`);
      el.style.setProperty('--spot-opacity', '1');

      // Only apply 3D tilt on explicitly opted-in compact cards; never distort large tables/forms
      const canTilt = tilt && rect.width <= 820 && rect.height <= 560;
      if (canTilt) {
        const nx = (x / Math.max(rect.width, 1) - 0.5) * 2;
        const ny = (y / Math.max(rect.height, 1) - 0.5) * 2;
        const rx = (-ny * clampedMaxTilt).toFixed(2);
        const ry = (nx * clampedMaxTilt).toFixed(2);
        const lift = liftOnHover ? ' translateY(-3px)' : '';
        el.style.transition = 'transform 110ms cubic-bezier(0.16, 1, 0.3, 1), box-shadow 220ms ease';
        el.style.transform = `perspective(1000px) rotateX(${rx}deg) rotateY(${ry}deg)${lift}`;
      } else if (liftOnHover) {
        el.style.transition = 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1), box-shadow 220ms ease';
        el.style.transform = 'translateY(-2px)';
      }
    }
    onMouseMove?.(e);
  };

  const handleMouseLeave = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (el) {
      el.style.setProperty('--spot-opacity', '0');
      if (tilt || liftOnHover) {
        el.style.transition = 'transform 460ms cubic-bezier(0.16, 1, 0.3, 1), box-shadow 360ms ease';
        el.style.transform = tilt
          ? 'perspective(1000px) rotateX(0deg) rotateY(0deg) translateY(0px)'
          : 'translateY(0px)';
      }
    }
    onMouseLeave?.(e);
  };

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      style={
        {
          '--spot-color': spotColor,
          '--spot-border-color': spotBorderColor,
          '--beam-color-1': beamColor1,
          '--beam-color-2': beamColor2,
          '--beam-color-3': beamColor3,
          '--beam-duration': beamDuration,
          ...style,
        } as React.CSSProperties
      }
      className={`glass-panel spotlight-card ${tilt ? 'spotlight-card-tilt' : ''} rounded-[20px] ${className}`}
      {...rest}
    >
      <div className="spotlight-glow" />
      <div className="spotlight-border" />
      {beam && <div className="border-beam" />}
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
};
