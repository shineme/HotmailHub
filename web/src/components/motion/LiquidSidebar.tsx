import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';
import { LogOut, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import type { ResolvedTheme, ThemeMode } from '../../lib/theme';
import { ThemeSwitcher } from '../ui/ThemeSwitcher';

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  badge?: string | number;
}

interface LiquidSidebarProps {
  items: NavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onLogout: () => void;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  onThemeChange: (m: ThemeMode) => void;
}

interface PillRect {
  top: number;
  height: number;
}

interface SidebarPanelBodyProps {
  items: NavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onLogout: () => void;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  onThemeChange: (m: ThemeMode) => void;
  isMobileDrawer?: boolean;
  onCloseMobile?: () => void;
}

const SidebarPanelBody: React.FC<SidebarPanelBodyProps> = ({
  items,
  activeId,
  onSelect,
  collapsed,
  onToggleCollapse,
  onLogout,
  themeMode,
  resolvedTheme,
  onThemeChange,
  isMobileDrawer = false,
  onCloseMobile,
}) => {
  const navRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const prevRectRef = useRef<PillRect | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [pill, setPill] = useState<PillRect>({ top: 0, height: 42 });
  const [stretch, setStretch] = useState<{ top: number; height: number; movingDown: boolean; scaleX: number } | null>(
    null
  );

  const effectiveCollapsed = isMobileDrawer ? false : collapsed;
  const targetId = hoveredId ?? activeId;
  const isHoverPreview = hoveredId !== null && hoveredId !== activeId;

  const measureItem = (id: string) => {
    const btn = itemRefs.current[id];
    if (!btn) return null;
    return {
      top: btn.offsetTop,
      height: btn.offsetHeight,
    };
  };

  useLayoutEffect(() => {
    const next = measureItem(targetId) ?? measureItem(activeId);
    if (!next) return;
    const prev = prevRectRef.current;
    prevRectRef.current = next;

    if (!prev) {
      setPill(next);
      return;
    }
    if (prev.top === next.top && prev.height === next.height) {
      setStretch(null);
      setPill(next);
      return;
    }

    const movingDown = next.top > prev.top;
    const distance = Math.abs(next.top - prev.top);
    const bridgeTop = movingDown ? prev.top + 4 : next.top;
    const bridgeHeight = distance + next.height - 4;
    const dynamicScaleX = Math.max(0.91, 0.97 - Math.min(distance, 240) / 4000);

    setStretch({ top: bridgeTop, height: bridgeHeight, movingDown, scaleX: dynamicScaleX });

    const t = window.setTimeout(() => {
      setStretch(null);
      setPill(next);
    }, 75);

    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId, activeId, effectiveCollapsed]);

  useEffect(() => {
    const onResize = () => {
      const next = measureItem(hoveredId ?? activeId) ?? measureItem(activeId);
      if (next) {
        prevRectRef.current = next;
        setPill(next);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, hoveredId]);

  const handleNavMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    const nav = navRef.current;
    if (!nav) return;
    const rect = nav.getBoundingClientRect();
    const pillTop = prevRectRef.current?.top ?? pill.top;
    nav.style.setProperty('--nav-mx', `${e.clientX - rect.left}px`);
    nav.style.setProperty('--nav-my', `${e.clientY - rect.top - pillTop}px`);
  };

  const currentTop = stretch ? stretch.top : pill.top;
  const currentHeight = stretch ? stretch.height : pill.height;

  return (
    <>
      <div>
        {/* Brand header */}
        <div className={`mb-5 flex items-center ${effectiveCollapsed ? 'justify-center' : 'justify-between px-2'}`}>
          <div className="flex items-center gap-2.5">
            <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#f5c26b]/35 bg-gradient-to-br from-[#f5c26b]/25 to-[#8ab4ff]/15 shadow-[0_0_24px_-6px_rgba(245,194,107,0.55)]">
              <span className="font-mono text-sm font-bold text-[#f5c26b]">HH</span>
            </div>
            {!effectiveCollapsed && (
              <div className="overflow-hidden">
                <div className="text-[14px] font-bold tracking-tight text-white">HotmailHub</div>
                <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#78839a]">Graph Pool OS</div>
              </div>
            )}
          </div>
          {isMobileDrawer ? (
            <button
              type="button"
              onClick={onCloseMobile}
              title="收起菜单"
              aria-label="收起菜单"
              className="rounded-lg p-1.5 text-[#78839a] outline-none transition hover:bg-white/5 hover:text-white focus-visible:ring-2 focus-visible:ring-[#f5c26b]/45"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            !effectiveCollapsed && (
              <button
                type="button"
                onClick={onToggleCollapse}
                title="收起菜单"
                className="rounded-lg p-1.5 text-[#78839a] outline-none transition hover:bg-white/5 hover:text-white focus-visible:ring-2 focus-visible:ring-[#f5c26b]/45"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            )
          )}
        </div>

        {!isMobileDrawer && effectiveCollapsed && (
          <button
            type="button"
            onClick={onToggleCollapse}
            title="展开菜单"
            className="mx-auto mb-4 flex h-8 w-8 items-center justify-center rounded-lg text-[#78839a] outline-none transition hover:bg-white/5 hover:text-white focus-visible:ring-2 focus-visible:ring-[#f5c26b]/45"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        )}

        {/* Navigation with Hover-Tracking Liquid Glass Capsule */}
        <nav
          ref={navRef}
          onMouseMove={handleNavMouseMove}
          onMouseLeave={() => setHoveredId(null)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setHoveredId(null);
            }
          }}
          className="relative flex flex-col gap-1"
        >
          <motion.div
            aria-hidden
            animate={{
              top: currentTop,
              height: currentHeight,
              scaleX: stretch ? stretch.scaleX : 1,
            }}
            transition={{
              top: { type: 'spring', stiffness: stretch ? 580 : 420, damping: stretch ? 34 : 26, mass: 0.65 },
              height: { type: 'spring', stiffness: 460, damping: 26, mass: 0.65 },
              scaleX: { type: 'spring', stiffness: 480, damping: 24 },
            }}
            className={`liquid-nav-pill pointer-events-none absolute left-0 right-0 z-0 overflow-hidden rounded-[14px] ${
              isHoverPreview ? 'liquid-nav-pill-hover' : ''
            }`}
          >
            <div className="liquid-nav-glint" />
          </motion.div>

          {items.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeId;
            const hovered = item.id === hoveredId;
            const highlighted = hovered || (active && !isHoverPreview);
            return (
              <button
                key={item.id}
                ref={(el) => {
                  itemRefs.current[item.id] = el;
                }}
                type="button"
                onClick={() => {
                  onSelect(item.id);
                  if (isMobileDrawer) onCloseMobile?.();
                }}
                onMouseEnter={() => setHoveredId(item.id)}
                onFocus={() => setHoveredId(item.id)}
                title={effectiveCollapsed ? item.label : undefined}
                className={`relative z-10 flex items-center gap-3 rounded-[14px] px-3 py-2.5 text-left text-[13.5px] font-medium outline-none transition-[color,transform] duration-200 focus-visible:ring-2 focus-visible:ring-[#f5c26b]/45 ${
                  effectiveCollapsed ? 'justify-center px-0' : ''
                } ${
                  highlighted ? 'text-white' : active ? 'text-[#f5c26b]' : 'text-[#9aa5ba] hover:text-white'
                }`}
              >
                {active && <span aria-hidden className="liquid-nav-active-rail" />}
                <Icon
                  className={`h-[18px] w-[18px] shrink-0 transition-transform duration-200 ${
                    highlighted
                      ? 'scale-110 text-[#f5c26b]'
                      : active
                        ? 'scale-105 text-[#f5c26b]'
                        : 'text-[#78839a]'
                  }`}
                />
                {!effectiveCollapsed && (
                  <span
                    className={`flex-1 truncate transition-transform duration-200 ${
                      hovered && !effectiveCollapsed ? 'translate-x-0.5' : ''
                    }`}
                  >
                    {item.label}
                  </span>
                )}
                {!effectiveCollapsed && item.badge !== undefined && (
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[11px] transition-colors ${
                      highlighted || active ? 'bg-[#f5c26b]/20 text-[#f5c26b]' : 'bg-white/5 text-[#848ea3]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Theme Switcher + TOTP Session status + Logout */}
      <div className="mt-4 space-y-2.5 border-t border-white/8 pt-3">
        {!effectiveCollapsed ? (
          <ThemeSwitcher mode={themeMode} resolved={resolvedTheme} onChange={onThemeChange} />
        ) : (
          <div className="flex justify-center">
            <ThemeSwitcher mode={themeMode} resolved={resolvedTheme} onChange={onThemeChange} compact />
          </div>
        )}
        {!effectiveCollapsed && (
          <div className="flex items-center gap-2 px-2 text-[11.5px] text-[#848ea3]">
            <span className="h-2 w-2 rounded-full bg-[#34d399] shadow-[0_0_8px_#34d399]" />
            <span>TOTP 已授权 · 单用户模式</span>
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            if (isMobileDrawer) onCloseMobile?.();
            onLogout();
          }}
          title="锁定 / 退出登录"
          className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] text-[#aab3c5] outline-none transition hover:bg-[#fb7185]/12 hover:text-[#fda4af] focus-visible:ring-2 focus-visible:ring-[#f5c26b]/45 ${
            effectiveCollapsed ? 'justify-center px-0' : ''
          }`}
        >
          <LogOut className="h-4 w-4 shrink-0" />
          {!effectiveCollapsed && <span>锁定控制台</span>}
        </button>
      </div>
    </>
  );
};

export const LiquidSidebar: React.FC<LiquidSidebarProps> = ({
  items,
  activeId,
  onSelect,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  onLogout,
  themeMode,
  resolvedTheme,
  onThemeChange,
}) => {
  useEffect(() => {
    if (!mobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    const onResize = () => {
      if (window.innerWidth >= 1024) onCloseMobile();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [mobileOpen, onCloseMobile]);

  return (
    <>
      {/* Desktop Sticky Collapsible Sidebar */}
      <aside
        className={`glass-panel sticky top-4 z-30 hidden h-[calc(100vh-32px)] shrink-0 flex-col justify-between rounded-[24px] transition-[width] duration-300 ease-out lg:flex ${
          collapsed ? 'w-[76px] px-2.5 py-4' : 'w-[244px] px-3.5 py-5'
        }`}
      >
        <SidebarPanelBody
          items={items}
          activeId={activeId}
          onSelect={onSelect}
          collapsed={collapsed}
          onToggleCollapse={onToggleCollapse}
          onLogout={onLogout}
          themeMode={themeMode}
          resolvedTheme={resolvedTheme}
          onThemeChange={onThemeChange}
        />
      </aside>

      {/* Mobile Slide-Out Liquid Glass Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div
              key="mobile-nav-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={onCloseMobile}
              className="modal-backdrop fixed inset-0 z-50 bg-black/55 backdrop-blur-sm lg:hidden"
            />
            <motion.aside
              key="mobile-nav-drawer"
              initial={{ x: '-108%', opacity: 0.6 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: '-108%', opacity: 0.6 }}
              transition={{ type: 'spring', stiffness: 380, damping: 32, mass: 0.85 }}
              aria-label="移动端导航菜单"
              className="glass-panel fixed inset-y-2 left-2 z-50 flex max-h-[calc(100dvh-16px)] w-[min(284px,84vw)] flex-col justify-between overflow-y-auto rounded-[24px] px-3.5 py-4 lg:hidden"
            >
              <SidebarPanelBody
                items={items}
                activeId={activeId}
                onSelect={onSelect}
                collapsed={false}
                onToggleCollapse={onToggleCollapse}
                onLogout={onLogout}
                themeMode={themeMode}
                resolvedTheme={resolvedTheme}
                onThemeChange={onThemeChange}
                isMobileDrawer
                onCloseMobile={onCloseMobile}
              />
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
};
