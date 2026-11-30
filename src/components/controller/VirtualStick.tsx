import React, { useRef, useState } from 'react';
import type { AnalogVector } from '../../types/playlink';

interface VirtualStickProps {
  label: string;
  accentColor: string;
  sensitivity: number;
  size?: number;
  onChange: (vec: AnalogVector) => void;
}

export const VirtualStick: React.FC<VirtualStickProps> = ({
  label,
  accentColor,
  sensitivity,
  size = 118,
  onChange,
}) => {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const activePointerId = useRef<number | null>(null);
  const [knob, setKnob] = useState<AnalogVector>({ x: 0, y: 0 });

  const maxRadius = size * 0.36;

  const updateFromClientPos = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);

    const clampedDist = Math.min(dist, maxRadius);
    const angle = Math.atan2(dy, dx);
    const nx = dist > 0.001 ? Math.cos(angle) * (clampedDist / maxRadius) : 0;
    const ny = dist > 0.001 ? Math.sin(angle) * (clampedDist / maxRadius) : 0;

    setKnob({ x: nx, y: ny });

    const deadzone = 0.08;
    const mag = Math.hypot(nx, ny);
    if (mag < deadzone) {
      onChange({ x: 0, y: 0 });
    } else {
      const scaledX = Math.max(-1, Math.min(1, nx * sensitivity));
      const scaledY = Math.max(-1, Math.min(1, ny * sensitivity));
      onChange({ x: Number(scaledX.toFixed(3)), y: Number(scaledY.toFixed(3)) });
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (activePointerId.current !== null) return;
    activePointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientPos(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerId.current !== e.pointerId) return;
    e.preventDefault();
    updateFromClientPos(e.clientX, e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerId.current !== e.pointerId) return;
    activePointerId.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setKnob({ x: 0, y: 0 });
    onChange({ x: 0, y: 0 });
  };

  const isActive = Math.hypot(knob.x, knob.y) > 0.05;

  return (
    <div className="flex flex-col items-center gap-1.5 select-none">
      <div
        ref={baseRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{ width: size, height: size }}
        className="controller-surface relative rounded-full bg-slate-900/90 border border-white/15 shadow-inner flex items-center justify-center"
      >
        {/* Crosshair guide */}
        <div className="absolute inset-3 rounded-full border border-white/5 pointer-events-none" />
        <div className="absolute w-px h-3/4 bg-white/5 pointer-events-none" />
        <div className="absolute h-px w-3/4 bg-white/5 pointer-events-none" />

        {/* Thumbstick Cap */}
        <div
          style={{
            transform: `translate3d(${knob.x * maxRadius}px, ${knob.y * maxRadius}px, 0)`,
            borderColor: isActive ? accentColor : 'rgba(255,255,255,0.22)',
            boxShadow: isActive ? `0 0 18px ${accentColor}55` : '0 4px 12px rgba(0,0,0,0.6)',
          }}
          className="w-12 h-12 rounded-full bg-gradient-to-b from-slate-700 to-slate-900 border-2 pointer-events-none flex items-center justify-center transition-colors duration-75"
        >
          <div className="w-5 h-5 rounded-full bg-slate-950/70 border border-white/10" />
        </div>
      </div>
      <span className="text-[11px] font-medium text-slate-400 tracking-wide truncate max-w-[110px]">{label}</span>
    </div>
  );
};
