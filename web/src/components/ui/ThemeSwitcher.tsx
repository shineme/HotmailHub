import React from 'react';
import { Clock, Moon, Sun } from 'lucide-react';
import type { ResolvedTheme, ThemeMode } from '../../lib/theme';

interface ThemeSwitcherProps {
  mode: ThemeMode;
  resolved: ResolvedTheme;
  onChange: (mode: ThemeMode) => void;
  compact?: boolean;
}

export const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({ mode, resolved, onChange, compact = false }) => {
  const items: { id: ThemeMode; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'auto', label: resolved === 'light' ? '自动·昼' : '自动·夜', icon: Clock },
    { id: 'light', label: '灰白', icon: Sun },
    { id: 'dark', label: '暗夜', icon: Moon },
  ];

  if (compact) {
    const cur = items.find((i) => i.id === mode) || items[0];
    const Icon = cur.icon;
    const nextMode: ThemeMode = mode === 'auto' ? 'light' : mode === 'light' ? 'dark' : 'auto';
    return (
      <button
        type="button"
        onClick={() => onChange(nextMode)}
        title={`当前主题：${cur.label}（点击切换）`}
        className="obs-btn px-2.5 py-1.5 text-xs"
      >
        <Icon className="h-3.5 w-3.5 text-[#f5c26b]" />
        <span>{cur.label}</span>
      </button>
    );
  }

  return (
    <div className="theme-switcher grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1">
      {items.map((it) => {
        const Icon = it.icon;
        const active = it.id === mode;
        return (
          <button
            key={it.id}
            type="button"
            onClick={() => onChange(it.id)}
            className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition ${
              active
                ? 'bg-[#f5c26b]/22 text-[#f5c26b] shadow-sm ring-1 ring-[#f5c26b]/35'
                : 'text-[#848ea3] hover:text-white'
            }`}
          >
            <Icon className="h-3 w-3 shrink-0" />
            <span className="truncate">{it.label}</span>
          </button>
        );
      })}
    </div>
  );
};
