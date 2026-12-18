import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  BookOpen,
  Database,
  FolderKanban,
  Globe,
  KeyRound,
  LayoutDashboard,
  Lock,
  Menu,
  Moon,
  Settings,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { api, type AuthStatus } from './lib/api';
import { useTheme } from './lib/theme';
import { LiquidSidebar, type NavItem } from './components/motion/LiquidSidebar';
import { SpringDock, type DockAction } from './components/motion/SpringDock';
import { ThemeSwitcher } from './components/ui/ThemeSwitcher';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { AccountsPage, type AccountsInitialFilter } from './pages/AccountsPage';
import { GroupsPage } from './pages/GroupsPage';
import { TasksPage } from './pages/TasksPage';
import { ProxiesPage } from './pages/ProxiesPage';
import { ApiKeysPage } from './pages/ApiKeysPage';
import { ApiDocsPage } from './pages/ApiDocsPage';
import { SettingsPage } from './pages/SettingsPage';

export function App() {
  const { mode: themeMode, resolved: resolvedTheme, setMode: setThemeMode, cycleMode: cycleThemeMode } = useTheme();
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [importSignal, setImportSignal] = useState(0);
  const [accountsFilter, setAccountsFilter] = useState<AccountsInitialFilter | null>(null);

  const checkAuth = async () => {
    try {
      const st = await api<AuthStatus>('/api/auth/status');
      setAuthStatus(st);
    } catch {
      setAuthStatus({
        totp_enabled: true,
        authenticated: false,
        bound_at: '',
        recovery_codes_remain: 0,
        session_ttl_hours: 168,
      });
    }
  };

  useEffect(() => {
    void checkAuth();
  }, []);

  const handleLogout = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    void checkAuth();
  };

  // Keyboard shortcuts 1-7 for Spring Dock navigation
  useEffect(() => {
    if (!authStatus?.authenticated) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      switch (e.key) {
        case '1':
          setActiveTab('dashboard');
          break;
        case '2':
          setActiveTab('accounts');
          break;
        case '3':
          setActiveTab('groups');
          break;
        case '4':
          setActiveTab('tasks');
          break;
        case '5':
          setActiveTab('proxies');
          break;
        case '6':
          setActiveTab('apikeys');
          break;
        case '7':
          setActiveTab('settings');
          break;
        case '8':
          setActiveTab('apidocs');
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [authStatus?.authenticated]);

  const navItems: NavItem[] = [
    { id: 'dashboard', label: '总览驾驶舱', icon: LayoutDashboard },
    { id: 'accounts', label: '邮箱号池', icon: Database },
    { id: 'groups', label: '分组与任务类型', icon: FolderKanban },
    { id: 'tasks', label: '测活与保活', icon: Activity },
    { id: 'proxies', label: '代理与防429', icon: Globe },
    { id: 'apikeys', label: 'API 密钥与调试', icon: KeyRound },
    { id: 'apidocs', label: 'API 接口文档', icon: BookOpen },
    { id: 'settings', label: '系统与 TOTP', icon: Settings },
  ];

  const dockActions: DockAction[] = [
    {
      id: 'dashboard',
      label: '总览驾驶舱',
      shortcut: '1',
      icon: LayoutDashboard,
      active: activeTab === 'dashboard',
      onClick: () => setActiveTab('dashboard'),
    },
    {
      id: 'accounts',
      label: '邮箱号池',
      shortcut: '2',
      icon: Database,
      active: activeTab === 'accounts',
      onClick: () => setActiveTab('accounts'),
    },
    {
      id: 'import',
      label: '快速导入',
      shortcut: 'I',
      icon: Upload,
      onClick: () => {
        setActiveTab('accounts');
        setImportSignal((n) => n + 1);
      },
    },
    {
      id: 'tasks',
      label: '测活与保活',
      shortcut: '4',
      icon: Activity,
      active: activeTab === 'tasks',
      onClick: () => setActiveTab('tasks'),
    },
    {
      id: 'proxies',
      label: '代理池',
      shortcut: '5',
      icon: Globe,
      active: activeTab === 'proxies',
      onClick: () => setActiveTab('proxies'),
    },
    {
      id: 'apikeys',
      label: 'API 调试',
      shortcut: '6',
      icon: KeyRound,
      active: activeTab === 'apikeys',
      onClick: () => setActiveTab('apikeys'),
    },
    {
      id: 'theme',
      label: `切换主题 (${themeMode === 'auto' ? (resolvedTheme === 'light' ? '自动·昼' : '自动·夜') : themeMode === 'light' ? '灰白' : '暗夜'})`,
      shortcut: 'T',
      icon: resolvedTheme === 'light' ? Sun : Moon,
      onClick: cycleThemeMode,
    },
    {
      id: 'lock',
      label: '锁定控制台',
      shortcut: 'L',
      icon: Lock,
      onClick: () => void handleLogout(),
    },
  ];

  return (
    <div className="relative min-h-screen text-[#f4f5f7]">
      {/* Obsidian Atmospheric Canvas */}
      <div className="bg-ambient" />
      <div className="bg-grid" />
      <div className="bg-grain" />

      {!authStatus ? (
        <div className="relative z-10 flex min-h-screen items-center justify-center font-mono text-xs text-[#848ea3]">
          正在初始化 HotmailHub 安全引擎...
        </div>
      ) : !authStatus.authenticated ? (
        <div className="relative z-10">
          <AuthPage
            status={authStatus}
            onSuccess={() => void checkAuth()}
            themeMode={themeMode}
            resolvedTheme={resolvedTheme}
            onThemeChange={setThemeMode}
          />
        </div>
      ) : (
        <div className="relative z-10 flex min-h-screen flex-col p-2.5 pb-24 sm:p-4 lg:flex-row lg:gap-4 lg:pb-28">
          {/* Mobile Sticky Glass Top Bar */}
          <header className="glass-panel sticky top-2 z-30 mb-3 flex items-center justify-between gap-2 rounded-2xl px-3 py-2.5 lg:hidden">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileNavOpen((o) => !o)}
                aria-label={mobileNavOpen ? '收起菜单' : '展开菜单'}
                aria-expanded={mobileNavOpen}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/12 bg-white/[0.05] text-white outline-none transition hover:border-[#f5c26b]/45 focus-visible:ring-2 focus-visible:ring-[#f5c26b]/45"
              >
                {mobileNavOpen ? <X className="h-4 w-4 text-[#f5c26b]" /> : <Menu className="h-4 w-4" />}
              </button>
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#f5c26b]/35 bg-gradient-to-br from-[#f5c26b]/25 to-[#8ab4ff]/15">
                <span className="font-mono text-xs font-bold text-[#f5c26b]">HH</span>
              </div>
              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-bold text-white">
                  {navItems.find((n) => n.id === activeTab)?.label || 'HotmailHub'}
                </div>
                <div className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-[#78839a]">HotmailHub</div>
              </div>
            </div>

            <ThemeSwitcher mode={themeMode} resolved={resolvedTheme} onChange={setThemeMode} compact />
          </header>

          <LiquidSidebar
            items={navItems}
            activeId={activeTab}
            onSelect={setActiveTab}
            collapsed={collapsed}
            onToggleCollapse={() => setCollapsed((c) => !c)}
            mobileOpen={mobileNavOpen}
            onCloseMobile={() => setMobileNavOpen(false)}
            onLogout={() => void handleLogout()}
            themeMode={themeMode}
            resolvedTheme={resolvedTheme}
            onThemeChange={setThemeMode}
          />

          <main className="min-w-0 flex-1 px-0.5 sm:px-3">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              >
                {activeTab === 'dashboard' && <DashboardPage onNavigate={setActiveTab} />}
                {activeTab === 'accounts' && <AccountsPage openImportSignal={importSignal} initialFilter={accountsFilter} />}
                {activeTab === 'groups' && (
                  <GroupsPage
                    onDrillToAccounts={(f) => {
                      setAccountsFilter({ ...f, nonce: Date.now() });
                      setActiveTab('accounts');
                    }}
                  />
                )}
                {activeTab === 'tasks' && <TasksPage />}
                {activeTab === 'proxies' && <ProxiesPage />}
                {activeTab === 'apikeys' && <ApiKeysPage onOpenDocs={() => setActiveTab('apidocs')} />}
                {activeTab === 'apidocs' && <ApiDocsPage />}
                {activeTab === 'settings' && <SettingsPage onLogoutAll={() => void checkAuth()} />}
              </motion.div>
            </AnimatePresence>
          </main>

          {/* Interaction E: Spring-Physics Floating Glass Dock */}
          <SpringDock actions={dockActions} />
        </div>
      )}
    </div>
  );
}

export default App;
