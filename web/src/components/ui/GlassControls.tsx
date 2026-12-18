import React from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, Check, CheckCircle2, Info } from 'lucide-react';

interface GlassCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: React.ReactNode;
  className?: string;
}

export const GlassCheckbox: React.FC<GlassCheckboxProps> = ({ checked, onChange, label, className = '' }) => {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`group inline-flex items-center gap-2 text-left select-none ${className}`}
    >
      <span
        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border transition-all duration-150 ${
          checked
            ? 'border-[#f5c26b]/80 bg-gradient-to-br from-[#f5c26b] to-[#e2a23f] text-[#100c05] shadow-[0_0_12px_-2px_rgba(245,194,107,0.65)]'
            : 'border-white/22 bg-[#04060c]/70 group-hover:border-white/40'
        }`}
      >
        {checked && <Check className="h-3 w-3 stroke-[3]" />}
      </span>
      {label && <span className="text-xs text-[#cbd5e1] group-hover:text-white">{label}</span>}
    </button>
  );
};

interface GlassSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: React.ReactNode;
  description?: string;
}

export const GlassSwitch: React.FC<GlassSwitchProps> = ({ checked, onChange, label, description }) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-3 text-left select-none"
    >
      <span
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 transition-colors duration-200 ${
          checked
            ? 'border-[#f5c26b]/60 bg-[#f5c26b]/25 shadow-[0_0_16px_-4px_rgba(245,194,107,0.5)]'
            : 'border-white/15 bg-[#04060c]/80'
        }`}
      >
        <motion.span
          layout
          transition={{ type: 'spring', stiffness: 500, damping: 32 }}
          className={`h-4 w-4 rounded-full shadow-md ${
            checked ? 'ml-auto bg-[#f5c26b]' : 'bg-[#78849b]'
          }`}
        />
      </span>
      {(label || description) && (
        <div>
          {label && <div className="text-xs font-medium text-[#e2e8f0]">{label}</div>}
          {description && <div className="text-[11px] text-[#78849b]">{description}</div>}
        </div>
      )}
    </button>
  );
};

const SWATCHES = [
  '#f5c26b',
  '#7db1ff',
  '#34d399',
  '#fb7185',
  '#a78bfa',
  '#22d3ee',
  '#fb923c',
  '#f472b6',
];

interface GlassColorSwatchesProps {
  value: string;
  onChange: (hex: string) => void;
}

export const GlassColorSwatches: React.FC<GlassColorSwatchesProps> = ({ value, onChange }) => {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-[12px] border border-white/12 bg-[#04060c]/60 px-3 py-2">
      {SWATCHES.map((hex) => {
        const active = value.toLowerCase() === hex.toLowerCase();
        return (
          <button
            key={hex}
            type="button"
            onClick={() => onChange(hex)}
            title={hex}
            style={{ backgroundColor: hex }}
            className={`relative h-5 w-5 rounded-full transition-transform duration-150 ${
              active ? 'scale-115 ring-2 ring-white ring-offset-2 ring-offset-[#0b0e16]' : 'opacity-80 hover:scale-110 hover:opacity-100'
            }`}
          />
        );
      })}
    </div>
  );
};

export interface ToastState {
  message: string;
  tone?: 'success' | 'error' | 'info';
}

export const GlassToast: React.FC<{ toast: ToastState | null }> = ({ toast }) => {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {toast && toast.message && (
        <motion.div
          initial={{ opacity: 0, y: -14, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10, scale: 0.96 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className={`glass-toast-card fixed right-6 top-6 z-[200] flex max-w-md items-center gap-2.5 rounded-2xl border px-4 py-3 text-[13px] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.92)] backdrop-blur-2xl ${
            toast.tone === 'error'
              ? 'border-[#fb7185]/45 bg-[#1b0c12]/95 text-[#fecdd3]'
              : toast.tone === 'success'
                ? 'border-[#34d399]/40 bg-[#0b1814]/95 text-[#d1fae5]'
                : 'border-[#f5c26b]/40 bg-[#0d111b]/95 text-[#f4f6fa]'
          }`}
        >
          {toast.tone === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-[#fb7185]" />
          ) : toast.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34d399]" />
          ) : (
            <Info className="h-4 w-4 shrink-0 text-[#f5c26b]" />
          )}
          <span className="leading-snug">{toast.message}</span>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
