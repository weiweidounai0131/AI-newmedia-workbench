import { createPortal } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { useApp, setView, toggleTheme, toggleSidebar, loadHotRanks, setLib, setSettings } from './store/appStore';
import { Icon } from './icons';
import { api } from './api/client';
import { ActivePill, PageTransition, TechSplash, shouldShowDailySplash } from './motion';
import { FirstRunWizard, hasCompletedOnboarding } from './components/FirstRunWizard';
import { UpdateModal, isUpdateReminderMuted, type OpenUpdateModalDetail } from './components/UpdateModal';
import Home from './views/Home';
import Rili from './views/Rili';
import Xuanti from './views/Xuanti';
import Chuangyi from './views/Chuangyi';
import Xigao from './views/Xigao';
import Tishici from './views/Tishici';
import Chutu from './views/Chutu';
import Paiban from './views/Paiban';
import Huabu from './views/Huabu';
import Sucai from './views/Sucai';
import Settings from './views/Settings';
import appIcon from './assets/app-icon.png';

const NAV = [
  { id: 'home', label: '首页', icon: 'home' },
  { id: 'rili', label: '营销日历', icon: 'calendar' },
  {
    id: 'content',
    label: '内容',
    icon: 'layers',
    group: [
      { id: 'xuanti', label: '选题', icon: 'target' },
      { id: 'chuangyi', label: '借势', icon: 'spark' },
      { id: 'xigao', label: '改写', icon: 'pen' },
      { id: 'tishici', label: '提示词', icon: 'wand' },
      { id: 'chutu', label: '出图', icon: 'image' },
      { id: 'paiban', label: '排版', icon: 'layout' },
    ],
  },
  { id: 'huabu', label: '画布', icon: 'canvas' },
  { id: 'sucai', label: '素材库', icon: 'archive' },
  { id: 'settings', label: '设置', icon: 'settings' },
];

const TITLES: Record<string, string> = {
  home: '首页',
  rili: '营销日历',
  xuanti: '选题',
  chuangyi: '借势',
  xigao: '改写',
  tishici: '提示词生成',
  chutu: '出图',
  paiban: '新媒体排版',
  huabu: '无限画布',
  sucai: '素材库',
  settings: '设置',
};

function View({ view }: { view: string }) {
  switch (view) {
    case 'home':
      return <Home />;
    case 'rili':
      return <Rili />;
    case 'xuanti':
      return <Xuanti />;
    case 'chuangyi':
      return <Chuangyi />;
    case 'xigao':
      return <Xigao />;
    case 'tishici':
      return <Tishici />;
    case 'chutu':
      return <Chutu />;
    case 'paiban':
      return <Paiban />;
    case 'huabu':
      return <Huabu />;
    case 'sucai':
      return <Sucai />;
    case 'settings':
      return <Settings />;
    default:
      return <Home />;
  }
}

export default function App() {
  const view = useApp((s) => s.view);
  const theme = useApp((s) => s.theme);
  const sidebarCollapsed = useApp((s) => s.sidebarCollapsed);
  const [showSplash, setShowSplash] = useState<boolean>(() => shouldShowDailySplash());
  const [revealing, setRevealing] = useState(false);
  const startReveal = useCallback(() => setRevealing(true), []);
  const [splashKey, setSplashKey] = useState(0);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [appVersion, setAppVersion] = useState('');
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [pendingAutoUpdateOpen, setPendingAutoUpdateOpen] = useState(false);
  const [updateMeta, setUpdateMeta] = useState<{ version?: string; notes?: string }>({});
  const settings = useApp((s) => s.settings);
  const [connection, setConnection] = useState<{ system: 'checking' | 'online' | 'offline'; douyin: boolean | null; xhs: boolean | null }>({
    system: 'checking',
    douyin: null,
    xhs: null,
  });

  // 支持从设置页随时手动重播开屏动画、首次引导向导与打开更新弹窗
  useEffect(() => {
    const onReplay = () => {
      setRevealing(false);
      setSplashKey((k) => k + 1);
      setShowSplash(true);
    };
    const onOpenOnboarding = () => {
      setOnboardingOpen(true);
    };
    const onOpenUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenUpdateModalDetail | undefined>).detail;
      if (detail?.currentVersion) setAppVersion(detail.currentVersion);
      if (detail?.version || detail?.notes !== undefined) {
        setUpdateMeta({ version: detail.version, notes: detail.notes });
      }
      setPendingAutoUpdateOpen(false);
      setUpdateModalOpen(true);
    };
    window.addEventListener('nmw:replay-splash', onReplay);
    window.addEventListener('nmw:open-onboarding', onOpenOnboarding);
    window.addEventListener('nmw:open-update-modal', onOpenUpdate);
    return () => {
      window.removeEventListener('nmw:replay-splash', onReplay);
      window.removeEventListener('nmw:open-onboarding', onOpenOnboarding);
      window.removeEventListener('nmw:open-update-modal', onOpenUpdate);
    };
  }, []);

  // 首次打开（开屏动画结束后）若未完成过引导且素材库/缓存目录均未设置，自动弹出环境检测与目录设置向导
  useEffect(() => {
    if (showSplash || !settingsLoaded || onboardingOpen) return;
    if (hasCompletedOnboarding()) return;
    if (!settings?.rootDir && !settings?.xhsDownloadDir) {
      setOnboardingOpen(true);
    }
  }, [showSplash, settingsLoaded, onboardingOpen, settings?.rootDir, settings?.xhsDownloadDir]);

  // 自动更新弹窗避让开屏动画与首次引导向导，待它们结束后再弹出
  useEffect(() => {
    if (!pendingAutoUpdateOpen || showSplash || onboardingOpen) return;
    setPendingAutoUpdateOpen(false);
    if (!isUpdateReminderMuted()) {
      setUpdateModalOpen(true);
    }
  }, [pendingAutoUpdateOpen, showSplash, onboardingOpen]);

  useLayoutEffect(() => {
    const el = document.documentElement;
    el.setAttribute('data-theme', theme);
    el.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // 热榜整点自动刷新；普通切页始终复用当前小时 Rust 内存缓存
  useEffect(() => {
    let timer = 0;
    const scheduleNextHour = () => {
      const now = new Date();
      const next = new Date(now);
      next.setMinutes(60, 0, 250);
      timer = window.setTimeout(() => {
        void loadHotRanks();
        scheduleNextHour();
      }, Math.max(1_000, next.getTime() - now.getTime()));
    };
    scheduleNextHour();
    return () => window.clearTimeout(timer);
  }, []);

  // 启动时加载真实配置与素材库
  useEffect(() => {
    let active = true;
    void api.getSettings().then((s) => {
      if (active) {
        setSettings(s);
        setSettingsLoaded(true);
      }
    }).catch(() => {
      if (active) setSettingsLoaded(true);
    });
    void api.listLibrary().then((status) => {
      if (active) setLib(status.files);
    }).catch(() => {});
    void api.getAppVersion().then((ver) => {
      if (active && ver) setAppVersion(ver);
    }).catch(() => {});
    // 启动 6 秒后静默检查一次软件更新；若存在新版且用户未选「不再提醒」，则弹出全局更新弹窗
    const updateTimer = window.setTimeout(() => {
      void api
        .checkForUpdates()
        .then((res) => {
          if (active && res.ok && res.available && res.version) {
            if (res.currentVersion) setAppVersion(res.currentVersion);
            setUpdateMeta({ version: res.version, notes: res.notes });
            if (!isUpdateReminderMuted()) {
              setPendingAutoUpdateOpen(true);
            }
          }
        })
        .catch(() => {});
    }, 6_000);
    return () => {
      active = false;
      window.clearTimeout(updateTimer);
    };
  }, []);

  // 侧栏常驻显示真实的内核与平台登录态
  useEffect(() => {
    let active = true;
    const refreshConnection = async () => {
      try {
        const [health, status] = await Promise.all([api.getHealth(), api.scrapeStatus()]);
        if (active) {
          setConnection({
            system: health.ok ? 'online' : 'offline',
            douyin: Boolean(status.platforms?.['抖音']),
            xhs: Boolean(status.platforms?.['小红书']),
          });
        }
      } catch {
        if (active) setConnection({ system: 'offline', douyin: null, xhs: null });
      }
    };
    void refreshConnection();
    const onChanged = () => {
      void refreshConnection();
    };
    window.addEventListener('scrape-status-changed', onChanged);
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshConnection();
    }, 30_000);
    return () => {
      active = false;
      window.removeEventListener('scrape-status-changed', onChanged);
      window.clearInterval(timer);
    };
  }, []);

  const title = TITLES[view] || '';
  const crumbs =
    view === 'home' ? null : ['xuanti', 'chuangyi', 'xigao', 'tishici', 'chutu', 'paiban'].includes(view) ? (
      <>
        <span>内容</span>
        <Icon name="chevron" className="ic" size={14} />
        <b>{title}</b>
      </>
    ) : (
      <b>{title}</b>
    );

  return (
    <div
      className={`app ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}
      data-splash={showSplash ? (revealing ? 'reveal' : splashKey ? 'replay' : 'hidden') : undefined}
    >
      <aside className={`sidebar ${sidebarCollapsed ? 'is-collapsed' : ''}`} id="sidebar">
        <div className="brand">
          <img className="logo brand-app-icon" src={appIcon} alt="AI新媒体工作台" />
          <div className="brand-text" aria-hidden={sidebarCollapsed}>
            <div className="name">AI新媒体工作台</div>
            <div className="sub">本地 · 跨场改写</div>
          </div>
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={toggleSidebar}
            title={sidebarCollapsed ? '展开左侧菜单栏' : '收起左侧菜单栏'}
            aria-label={sidebarCollapsed ? '展开左侧菜单栏' : '收起左侧菜单栏'}
          >
            <Icon name={sidebarCollapsed ? 'panelOpen' : 'panelClose'} className="ic" size={16} />
          </button>
        </div>

        <nav className="nav-group" aria-label="主导航">
          {NAV.map((n) =>
            n.group ? (
              <div key={n.id} className="nav-section">
                <div className="nav-section-head">
                  <div className="nav-label" aria-hidden={sidebarCollapsed}>{n.label}</div>
                  <div className="nav-divider" aria-hidden="true" />
                </div>
                <div className="nav-sub">
                  {n.group.map((s) => {
                    const active = view === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        className={`nav-item ${active ? 'active' : ''}`}
                        title={s.label}
                        onClick={() => setView(s.id)}
                      >
                        {active && (
                          <ActivePill
                            layoutId={sidebarCollapsed ? 'nav-active-pill-c' : 'nav-active-pill-e'}
                            className="nav-active-pill"
                          />
                        )}
                        <Icon name={s.icon} className="ic" size={19} />
                        <span className="sidebar-label">{s.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <button
                key={n.id}
                type="button"
                className={`nav-item ${view === n.id ? 'active' : ''}`}
                title={n.label}
                onClick={() => setView(n.id)}
              >
                {view === n.id && (
                  <ActivePill
                    layoutId={sidebarCollapsed ? 'nav-active-pill-c' : 'nav-active-pill-e'}
                    className="nav-active-pill"
                  />
                )}
                <Icon name={n.icon} className="ic" size={19} />
                <span className="sidebar-label">{n.label}</span>
              </button>
            ),
          )}
        </nav>

        <div className="sidebar-foot">
          <button
            type="button"
            className="theme-toggle"
            onClick={toggleTheme}
            title={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} className="ic" size={16} />
            <span className="sidebar-label">{theme === 'dark' ? '浅色模式' : '深色模式'}</span>
          </button>
          <div className="connection-status" aria-label="本地内核与平台 Cookie 状态">
            <div
              className="local-badge"
              title={`Rust 内核 · ${connection.system === 'online' ? '已连接' : connection.system === 'offline' ? '未连接' : '检测中'}`}
            >
              <span
                className={`dot ${
                  connection.system === 'online'
                    ? 'success'
                    : connection.system === 'offline'
                      ? 'danger'
                      : 'warning'
                }`}
              />
              <span className="badge-label-stack">
                <span className="badge-label-short">内核</span>
                <span className="badge-label-full">
                  {`Rust 内核 · ${connection.system === 'online' ? '已连接' : connection.system === 'offline' ? '未连接' : '检测中'}`}
                </span>
              </span>
            </div>
            <div
              className="local-badge"
              title={`抖音 Cookie · ${connection.douyin ? '已获取' : connection.douyin === null ? '检测中' : '未获取'}`}
            >
              <span className={`dot ${connection.douyin ? 'success' : connection.douyin === null ? 'warning' : 'muted'}`} />
              <span className="badge-label-stack">
                <span className="badge-label-short">抖音</span>
                <span className="badge-label-full">
                  {`抖音 Cookie · ${connection.douyin ? '已获取' : connection.douyin === null ? '检测中' : '未获取'}`}
                </span>
              </span>
            </div>
            <div
              className="local-badge"
              title={`小红书 Cookie · ${connection.xhs ? '已获取' : connection.xhs === null ? '检测中' : '未获取'}`}
            >
              <span className={`dot ${connection.xhs ? 'success' : connection.xhs === null ? 'warning' : 'muted'}`} />
              <span className="badge-label-stack">
                <span className="badge-label-short">小红书</span>
                <span className="badge-label-full">
                  {`小红书 Cookie · ${connection.xhs ? '已获取' : connection.xhs === null ? '检测中' : '未获取'}`}
                </span>
              </span>
            </div>
          </div>
          <div className="sidebar-copyright" aria-hidden={sidebarCollapsed}>
            Copyright © 2026 jiangjiawei. 保留所有权利。
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <h1>{title}</h1>
          <div className="crumbs">{crumbs}</div>
          <div className="spacer" />
        </header>
        <main className={`view ${view === 'huabu' ? 'view-canvas' : ''}`}>
          <PageTransition viewKey={view} className={`motion-page-stage ${view === 'huabu' ? 'motion-page-stage-canvas' : ''}`}>
            <View view={view} />
          </PageTransition>
        </main>
      </div>

      {/* 遮罩独立于正在缩放的 .app，始终以视口为定位基准。 */}
      {showSplash && createPortal(
        <TechSplash
          key={splashKey}
          replay={splashKey > 0}
          onRevealStart={startReveal}
          onDone={() => setShowSplash(false)}
        />,
        document.body,
      )}

      <FirstRunWizard
        isOpen={onboardingOpen && !showSplash}
        onClose={() => setOnboardingOpen(false)}
      />

      <UpdateModal
        isOpen={updateModalOpen && !showSplash}
        onClose={() => setUpdateModalOpen(false)}
        currentVersion={appVersion}
        initialVersion={updateMeta.version}
        initialNotes={updateMeta.notes}
      />
    </div>
  );
}
