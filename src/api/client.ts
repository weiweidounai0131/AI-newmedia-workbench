import { open, save } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import type { CapId, LibFile, ProviderProtocol, SettingsSummary } from '../store/appStore';
import { isTauriRuntime, tauriInvoke, tauriListen } from './tauriBridge';

export interface BrowserInfo {
  found: boolean;
  name: string | null;
  path: string | null;
}

export interface LegacyInstallInfo {
  detected: boolean;
  dataDir: string | null;
  hasSettings: boolean;
  runtimeBytes: number;
}

export interface FfmpegStatus {
  installed: boolean;
  path: string | null;
  os: string;
}

export interface SystemHealth {
  ok: boolean;
  appVersion: string;
  os: string;
  arch: string;
  dataDir: string;
  pythonRequired: boolean;
  browser: BrowserInfo;
  legacy: LegacyInstallInfo;
}

export interface ProviderDraftRequest {
  id?: string;
  mode?: 'create' | 'edit';
  cap?: CapId;
  sourceProviderId?: string;
  sourceModel?: string;
  label: string;
  baseURL: string;
  protocol: ProviderProtocol;
  apiKey?: string;
  models: { id: string; label?: string; capabilities: CapId[] }[];
}

export interface ProviderModelListResponse {
  models: string[];
  fetchedAt: string;
}

export interface QrResp {
  connected: boolean;
  qr: string | null;
  headful: boolean;
  error?: string | null;
}

export interface SessionResp {
  connected: boolean;
  error?: string | null;
}

export interface VerifyResp {
  ok: boolean;
  model?: string;
  error?: string;
  settings?: SettingsSummary;
}

export interface RuntimeSetupResp {
  packaged: boolean;
  ready: boolean;
  installing: boolean;
  phase: string;
  message: string;
  components: { id: string; label: string; ready: boolean; detail: string }[];
}

export interface UpdateStatus {
  phase: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'error';
  percent: number;
  transferred?: number;
  total?: number;
  version?: string;
  notes?: string;
  message?: string;
}

export interface CheckUpdateResp {
  ok: boolean;
  available: boolean;
  currentVersion: string;
  version?: string;
  notes?: string;
  reason?: string;
  error?: string;
}

export interface CanvasSummary {
  id: string;
  name: string;
  updatedAt: string;
  nodeCount: number;
}

export interface CanvasDocument {
  id: string;
  name: string;
  updatedAt?: string;
  nodes: any[];
  edges: any[];
  viewport?: { x: number; y: number; zoom: number } | null;
}

export interface VideoGenReq {
  prompt: string;
  firstFrameImage?: string | null;
  lastFrameImage?: string | null;
  aspectRatio?: string;
  duration?: number;
  resolution?: string;
  generateAudio?: boolean;
  referenceUrls?: string[];
  referenceImages?: string[];
}

export interface VideoStartResp {
  taskId: string;
  model: string;
  status: string;
  videoUrl?: string;
}

export interface VideoStatusResp {
  taskId: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  progress: number;
  message: string;
  videoUrl?: string;
  model?: string;
  error?: string;
}

export type WorkflowMode = 'auto' | 'video' | 'poster';

export interface CanvasAiPlanReq {
  workflowMode?: WorkflowMode;
  instruction: string;
  texts?: { title: string; content: string }[];
  images?: { name: string; dataUrl: string }[];
  aspect?: string;
}

export interface CanvasAiPlanResp {
  canvasName: string;
  summary: string;
  styleAnalysis?: string | null;
  model: string;
  nodes: any[];
  edges: any[];
}

export interface ChutuResp {
  images?: { b64: string }[];
  model?: string;
  usedEdit?: boolean;
  provider?: 'api' | 'codex';
  error?: string;
}

export interface TishiciResp {
  ok?: boolean;
  outText?: string;
  outImg?: string;
  outImgs?: string[];
  parseMode?: string;
  note?: string;
  text?: string;
  img?: string;
  imgs?: string[];
  mode?: string;
  model?: string;
  error?: string;
}

export interface XigaoResp {
  out?: string;
  recog?: string;
  model?: string;
  error?: string;
}

export interface PlatformCooldowns {
  platforms?: Record<string, { expiresAt: number; remainingSec: number; reason: 'normal' | 'risk_control' | null }>;
}

export interface LibraryResp {
  rootDir: string | null;
  missingFolders: ('选题' | '创意' | '洗稿' | '排版' | '图片')[];
  ready: boolean;
  files: LibFile[];
}

function base64ToBlob(base64: string, mime: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function getApiBase(): Promise<string> {
  return '';
}

export const api = {
  isDesktop: isTauriRuntime,
  listen: tauriListen,

  getHealth: async (): Promise<SystemHealth> => {
    if (!isTauriRuntime()) {
      return {
        ok: true,
        appVersion: '3.2.0 (Web 预览)',
        os: 'browser',
        arch: 'web',
        dataDir: '浏览器预览模式',
        pythonRequired: false,
        browser: { found: false, name: null, path: null },
        legacy: { detected: false, dataDir: null, hasSettings: false, runtimeBytes: 0 },
      };
    }
    return tauriInvoke<SystemHealth>('get_system_health');
  },

  openExternalUrl: async (url: string): Promise<void> => {
    const trimmed = (url || '').trim();
    if (!/^https?:\/\//i.test(trimmed)) return;
    if (isTauriRuntime()) {
      try {
        await tauriInvoke('open_external_url', { url: trimmed });
      } catch {
        await openUrl(trimmed);
      }
      return;
    }
    window.open(trimmed, '_blank', 'noopener,noreferrer');
  },

  // ---- 四能力 AI 设置与安全存储 ----
  getSettings: async (): Promise<SettingsSummary> => {
    if (isTauriRuntime()) return tauriInvoke<SettingsSummary>('get_settings');
    const labels: Record<CapId, string> = {
      text: '文字改写', visionImg: '图片识别', visionVideo: '视频识别', image: '图片生成', videoGen: '视频生成',
    };
    const caps = (Object.keys(labels) as CapId[]).map(cap => ({
      cap, label: labels[cap], locked: false, provider: '', providerLabel: '', model: '',
      alternatives: [], models: [], configurations: [], configured: false, verified: false,
    }));
    return {
      rootDir: null, xhsDownloadDir: null, providers: [], caps,
      suppliers: Object.fromEntries(caps.map(({ cap }) => [cap, ''])),
    };
  },

  setKey: async (cap: CapId, key: string) => {
    const current = await tauriInvoke<SettingsSummary>('get_settings');
    const slot = current.caps.find((c) => c.cap === cap);
    if (!slot?.provider) throw new Error('未找到当前能力对应的供应商');
    await tauriInvoke('set_provider_key', { providerId: slot.provider, key });
    return {};
  },

  setProvider: async (cap: CapId, provider: string) => {
    const current = await tauriInvoke<SettingsSummary>('get_settings');
    const p = current.providers.find((item) => item.id === provider);
    const firstModel = p?.models.find((m) => m.capabilities.includes(cap))?.id || p?.models[0]?.id || '';
    await tauriInvoke('set_capability', { cap, providerId: provider, model: firstModel });
    return {};
  },

  setSupplier: async (cap: CapId, model: string) => {
    const current = await tauriInvoke<SettingsSummary>('get_settings');
    const slot = current.caps.find((c) => c.cap === cap);
    if (!slot?.provider) throw new Error('未找到当前能力对应的供应商');
    await tauriInvoke('set_capability', { cap, providerId: slot.provider, model });
    return {};
  },

  setCapability: async (cap: CapId, providerId: string, model: string) => {
    await tauriInvoke('set_capability', { cap, providerId, model });
    return {};
  },

  saveProvider: (provider: ProviderDraftRequest) =>
    tauriInvoke<{ ok: boolean; providerId: string; settings: SettingsSummary }>('save_provider', { draft: provider }),

  setProviderKey: (providerId: string, key: string) =>
    tauriInvoke<{ ok: boolean; settings: SettingsSummary }>('set_provider_key', { providerId, key }),

  deleteProvider: async (_providerId: string) => {
    const settings = await tauriInvoke<SettingsSummary>('get_settings');
    return { ok: true, settings };
  },

  deleteCapabilityConfig: (cap: CapId, providerId: string, model: string) =>
    tauriInvoke<{ ok: boolean; settings: SettingsSummary }>('delete_capability_config', { cap, providerId, model }),

  fetchProviderModels: (
    provider: Pick<ProviderDraftRequest, 'id' | 'baseURL' | 'protocol' | 'apiKey'>,
    _signal?: AbortSignal,
  ) => tauriInvoke<ProviderModelListResponse>('fetch_provider_models', { req: provider }),

  setRootDir: async (rootDir: string) => {
    await tauriInvoke('set_root_dir', { rootDir });
    return {};
  },

  setXhsDownloadDir: async (xhsDownloadDir: string) => {
    const res = await tauriInvoke<{ ok: boolean; settings: SettingsSummary }>('set_xhs_download_dir', {
      xhsDownloadDir: xhsDownloadDir || null,
    });
    return { ok: res.ok, xhsDownloadDir: res.settings.xhsDownloadDir, synced: true };
  },

  verifyCap: (cap: CapId, providerId?: string, model?: string) =>
    tauriInvoke<VerifyResp>('verify_capability', {
      cap,
      providerId: providerId || null,
      model: model || null,
    }),

  checkFfmpeg: async (): Promise<FfmpegStatus> => {
    if (!isTauriRuntime()) {
      return { installed: true, path: 'ffmpeg', os: 'macos' };
    }
    return tauriInvoke<FfmpegStatus>('check_ffmpeg_status');
  },

  // Rust 原生版零 Python 运行时：直接反映本机浏览器引擎与 FFmpeg 探测状态
  runtimeStatus: async (): Promise<RuntimeSetupResp> => {
    const [health, ffmpeg] = await Promise.all([
      api.getHealth(),
      api.checkFfmpeg().catch((): FfmpegStatus => ({ installed: false, path: null, os: 'macos' })),
    ]);
    return {
      packaged: isTauriRuntime(),
      ready: health.browser.found,
      installing: false,
      phase: health.browser.found ? '已就绪' : '需安装浏览器',
      message: health.browser.found
        ? `已检测到 ${health.browser.name}，可用于抖音和小红书的平台登录与主动搜索。`
        : '未检测到 Chrome 或 Edge。安装任一浏览器后，请重启工作台。',
      components: [
        { id: 'rust-core', label: 'Rust 原生内核', ready: true, detail: '已内建' },
        {
          id: 'browser',
          label: '本机浏览器引擎',
          ready: health.browser.found,
          detail: health.browser.found ? `复用 ${health.browser.name}` : '未检测到 Chrome / Edge',
        },
        {
          id: 'ffmpeg',
          label: 'FFmpeg（视频抽帧、裁剪与合成）',
          ready: ffmpeg.installed,
          detail: ffmpeg.installed ? '已就绪' : '未检测到',
        },
      ],
    };
  },

  installRuntime: async (): Promise<RuntimeSetupResp> => api.runtimeStatus(),

  // ---- AI 业务能力（创意 / 提示词 / 洗稿 / 出图） ----
  genTishici: (body: any) => tauriInvoke<TishiciResp>('gen_tishici', { req: body }),
  xigaoRecognize: (body: any) => tauriInvoke<XigaoResp>('xigao_recognize', { req: body }),
  xigaoRewrite: (body: any) => tauriInvoke<XigaoResp>('xigao_rewrite', { req: body }),
  creativeDirections: (body: {
    link?: string;
    title?: string;
    sourceText?: string;
    sourceKind?: string;
    integration: string;
  }) =>
    tauriInvoke<{ directions?: string[]; model?: string; error?: string }>('creative_directions', { req: body }),
  creativeGenerate: (body: {
    link?: string;
    title?: string;
    sourceText?: string;
    sourceKind?: string;
    integration: string;
    direction: string;
    requirement?: string;
  }) =>
    tauriInvoke<{ out?: string; model?: string; error?: string }>('creative_generate', { req: body }),
  creativeOptimize: (body: { content: string; hint: string }) =>
    tauriInvoke<{ out?: string; model?: string; error?: string }>('creative_optimize', { req: body }),
  paibanFormat: (body: {
    content: string;
    title?: string;
    mode?: 'preserve' | 'polish';
    freeDesign?: boolean;
    themeId?: string;
    themeName?: string;
    themeDesc?: string;
    themeLayout?: string;
    themeGuide?: string;
    instruction?: string;
    images?: { id: string; name: string; caption?: string }[];
  }) =>
    tauriInvoke<{
      out?: string;
      model?: string;
      suggestedThemeId?: string | null;
      customAccent?: string | null;
      customLayout?: string | null;
      error?: string;
    }>('paiban_format', { req: body }),
  paibanOptimize: (body: {
    markdown: string;
    hint: string;
    themeName?: string;
    themeLayout?: string;
    themeGuide?: string;
    images?: { id: string; name: string; caption?: string }[];
  }) => tauriInvoke<{ out?: string; model?: string; error?: string }>('paiban_optimize', { req: body }),
  chutu: (body: any) => {
    const rawRefs = Array.isArray(body?.refImgs)
      ? body.refImgs
      : body?.refImg
        ? [{ type: 'image', data: body.refImg, mime: 'image/png' }]
        : [];
    return tauriInvoke<ChutuResp>('chutu_generate', {
      req: {
        prompt: body?.prompt || '',
        provider: body?.provider || 'api',
        size: body?.size,
        quality: body?.quality,
        optimizeHint: body?.optimizeHint,
        refImgs: rawRefs.map((item: any) => ({
          type: item?.type || 'image',
          data: item?.data || '',
          mime: item?.mime || 'image/png',
        })),
      },
    });
  },
  chutuProviders: () =>
    tauriInvoke<{ codex: { available: boolean; message: string; version?: string }; api: { available: boolean; message: string } }>(
      'chutu_providers',
    ),

  // ---- 本地素材库（纯 Rust 磁盘扫描 + docx/xlsx 导出解析） ----
  listLibrary: () => tauriInvoke<LibraryResp>('list_library'),
  setLibraryRoot: (rootDir: string) => tauriInvoke<LibraryResp>('set_library_root', { rootDir }),
  initializeLibrary: () => tauriInvoke<LibraryResp>('initialize_library'),
  openLibraryFile: (folder: string, name: string, reveal = false) =>
    tauriInvoke<{ ok: boolean }>('open_library_file', { folder, name, reveal }),
  readLibraryImageDataUrl: (folder: string, name: string) =>
    tauriInvoke<string>('read_library_image_data_url', { folder, name }),

  chooseLibraryRoot: async (): Promise<string | null> => {
    if (!isTauriRuntime()) return null;
    const selected = await open({ directory: true, multiple: false, title: '选择本地素材库目录' });
    return typeof selected === 'string' ? selected : null;
  },

  chooseXhsDownloadDir: async (): Promise<string | null> => {
    if (!isTauriRuntime()) return null;
    const selected = await open({ directory: true, multiple: false, title: '选择改写素材缓存目录' });
    return typeof selected === 'string' ? selected : null;
  },

  getAppVersion: async (): Promise<string> => {
    const h = await api.getHealth();
    return h.appVersion;
  },

  checkForUpdates: async (): Promise<CheckUpdateResp> => {
    if (!isTauriRuntime()) {
      return { ok: false, available: false, currentVersion: '3.2.0', reason: 'not-packaged' };
    }
    return tauriInvoke<CheckUpdateResp>('check_for_updates');
  },
  installUpdate: async (): Promise<void> => {
    await tauriInvoke('install_pending_update');
  },
  getUpdateStatus: async (): Promise<UpdateStatus> => {
    if (!isTauriRuntime()) return { phase: 'idle', percent: 0 };
    return tauriInvoke<UpdateStatus>('get_update_status');
  },
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => {
    if (!isTauriRuntime()) return () => {};
    let disposed = false;
    let unlistenFn: (() => void) | null = null;
    void tauriListen<UpdateStatus>('update-status', (payload) => {
      if (!disposed) callback(payload);
    }).then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlistenFn = fn;
      }
    });
    return () => {
      disposed = true;
      unlistenFn?.();
    };
  },

  exportLib: async (body: { folder: string; name: string; kind: string; content?: string; data?: string; topics?: any[] }): Promise<{ ok: boolean; files: LibFile[]; error?: string }> => {
    const res = await tauriInvoke<LibraryResp>('export_library_file', { payload: body });
    return { ok: true, files: res.files };
  },

  downloadWord: async (body: { name: string; content: string }) => {
    const res = await tauriInvoke<{ fileName: string; base64: string }>('build_word_download', {
      name: body.name,
      content: body.content,
    });
    return base64ToBlob(
      res.base64,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
  },

  /** 系统原生「另存为」导出 Excel（macOS / Windows 双平台可靠落盘） */
  saveTopicsExcel: async (defaultName: string, topics: any[]): Promise<string | null> => {
    const cleanName = defaultName.endsWith('.xlsx') ? defaultName : `${defaultName}.xlsx`;
    const filePath = await save({
      title: '导出选题表 Excel',
      defaultPath: cleanName,
      filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }],
    });
    if (!filePath) return null;
    await tauriInvoke('save_topics_xlsx', { path: filePath, topics });
    return filePath;
  },

  /** 系统原生「另存为」导出分镜脚本 Excel */
  saveScriptExcel: async (defaultName: string, content: string): Promise<string | null> => {
    const cleanName = defaultName.endsWith('.xlsx') ? defaultName : `${defaultName}.xlsx`;
    const filePath = await save({
      title: '导出分镜脚本 Excel',
      defaultPath: cleanName,
      filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }],
    });
    if (!filePath) return null;
    await tauriInvoke('save_script_xlsx', { path: filePath, content });
    return filePath;
  },

  /** 系统原生「另存为」导出 Word（替代在 WKWebView 中失效的 <a download>） */
  saveWordFile: async (defaultName: string, content: string): Promise<string | null> => {
    const cleanName = defaultName.endsWith('.docx') ? defaultName : `${defaultName}.docx`;
    const filePath = await save({
      title: '导出 Word 文档',
      defaultPath: cleanName,
      filters: [{ name: 'Word 文档', extensions: ['docx'] }],
    });
    if (!filePath) return null;
    await tauriInvoke('save_word_docx', { path: filePath, content });
    return filePath;
  },

  /** 系统原生「另存为」导出图片 */
  saveImageFile: async (defaultName: string, b64OrDataUrl: string): Promise<string | null> => {
    const ext = /^data:image\/jpe?g;/i.test(b64OrDataUrl) ? 'jpg'
      : /^data:image\/webp;/i.test(b64OrDataUrl) ? 'webp' : 'png';
    const cleanName = defaultName.replace(/\.(png|jpe?g|webp)$/i, '') + '.' + ext;
    const filePath = await save({
      title: '保存图片',
      defaultPath: cleanName,
      filters: [{ name: ext.toUpperCase() + ' 图片', extensions: [ext] }],
    });
    if (!filePath) return null;
    await tauriInvoke('save_image_base64', { path: filePath, data: b64OrDataUrl });
    return filePath;
  },

  /** 系统原生「另存为」导出独立公众号排版 HTML（若已配置素材库则默认定位到素材库「排版」文件夹） */
  saveHtmlFile: async (
    defaultName: string,
    htmlContent: string,
    defaultDir?: string | null,
  ): Promise<string | null> => {
    const cleanName = /\.html?$/i.test(defaultName) ? defaultName : `${defaultName}.html`;
    if (!isTauriRuntime()) {
      const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = cleanName;
      a.click();
      URL.revokeObjectURL(url);
      return cleanName;
    }
    const normalizedDir = defaultDir ? defaultDir.replace(/[\\/]+$/, '') : '';
    const defaultPath = normalizedDir ? `${normalizedDir}/${cleanName}` : cleanName;
    const filePath = await save({
      title: '导出公众号排版 HTML',
      defaultPath,
      filters: [{ name: 'HTML 网页', extensions: ['html'] }],
    });
    if (!filePath) return null;
    await tauriInvoke('save_html_file', { path: filePath, content: htmlContent });
    return filePath;
  },

  parseWord: (body: { name: string; data: string }) =>
    tauriInvoke<{ text?: string; error?: string }>('parse_word_base64', { name: body.name, data: body.data }),

  readLibraryWord: (folder: string, name: string) =>
    tauriInvoke<{ text?: string; error?: string }>('read_library_word', { folder, name }),

  // ---- 热榜（优先聚焦抖音 + 小红书，Rust 整点缓存） ----
  getHot: async (platform?: string): Promise<any> => {
    if (platform) {
      const items = await tauriInvoke<any[]>('get_hot_rank_by_platform', { platform });
      return { items, live: true };
    }
    const all = await tauriInvoke<{ items: Record<string, any[]>; failed: string[]; hourKey: string }>('get_hot_ranks');
    return { items: all.items, failed: all.failed, live: true, message: all.failed?.length ? `部分平台拉取失败：${all.failed.join('、')}` : undefined };
  },

  // ---- Phase 3 已接通：Rust 原生 CDP 引擎（零 Python / 零 Playwright） ----
  getSearch: (kw: string, platform: string): Promise<any> =>
    tauriInvoke('search_content', { kw, platform }),
  scrapeStatus: (): Promise<{ electron: boolean; platforms: Record<string, boolean> }> =>
    tauriInvoke('scrape_status'),
  scrapeCooldowns: (scope: 'topic' | 'rewrite'): Promise<PlatformCooldowns> =>
    tauriInvoke('scrape_cooldowns', { scope }),
  scrapeLogin: (platform: string): Promise<{ ok: boolean; connected: boolean; platforms: Record<string, boolean>; error?: string }> =>
    tauriInvoke('scrape_login', { platform }),
  scrapeLoginQr: (platform: string): Promise<QrResp> =>
    tauriInvoke('scrape_login_qr', { platform }),
  scrapeLoginSession: (platform: string): Promise<SessionResp> =>
    tauriInvoke('scrape_login_session', { platform }),
  scrapeLogout: (platform: string): Promise<boolean> =>
    tauriInvoke('scrape_logout', { platform }),
  openVerifyWindow: (platform: string, kw?: string): Promise<boolean> =>
    tauriInvoke('open_verify_window', { platform, kw: kw || null }),

  // ---- Phase 4 已接通：Rust 原生抖音/小红书无水印下载器与来源识别（彻底替代 wechat-mp-tools） ----
  xigaoRecognizeLink: (body: { link: string; platform?: string }): Promise<any> =>
    tauriInvoke('xigao_recognize_link', { link: body.link }),
  xigaoDouyinStart: (link: string): Promise<any> =>
    tauriInvoke('xigao_douyin_start', { link }),
  xigaoDouyinStatus: (taskId: string): Promise<any> =>
    tauriInvoke('xigao_douyin_status', { taskId }),
  xigaoDouyinSource: (body: { path: string; title?: string }): Promise<any> =>
    tauriInvoke('xigao_douyin_source', { path: body.path, title: body.title ?? null }),
  xigaoXhsStart: (link: string): Promise<any> =>
    tauriInvoke('xigao_xhs_start', { link }),
  xigaoXhsStatus: (taskId: string): Promise<any> =>
    tauriInvoke('xigao_xhs_status', { taskId }),
  xigaoXhsSource: (body: { path: string; title?: string }): Promise<any> =>
    tauriInvoke('xigao_xhs_source', { path: body.path, title: body.title ?? null }),
  xigaoRecognizeSource: (sourceId: string): Promise<any> =>
    tauriInvoke('xigao_recognize_source', { sourceId }),

  // ---- 轻量级 AI 无限画布（本地多画布持久化 + 文本/生图/Seedance&即梦视频生成） ----
  canvasList: (): Promise<CanvasSummary[]> => tauriInvoke('canvas_list'),
  canvasLoad: (id: string): Promise<CanvasDocument> => tauriInvoke('canvas_load', { id }),
  canvasSaveAsset: async (args: { dataUrl: string; ext?: string; prefix?: string }): Promise<{
    localPath: string; fileName: string; sizeBytes: number; dataUrl?: string;
  }> => {
    if (isTauriRuntime()) return tauriInvoke('canvas_save_asset', args);
    const { dataUrl, prefix = 'compose', ext = dataUrl.split(/[;/]/)[1] } = args;
    return { localPath: '', fileName: `${prefix}_${Date.now()}.${ext}`,
      sizeBytes: atob(dataUrl.split(',')[1]).length, dataUrl };
  },
  canvasSave: (doc: CanvasDocument): Promise<CanvasSummary> => tauriInvoke('canvas_save', { doc }),
  canvasDelete: (id: string): Promise<void> => tauriInvoke('canvas_delete', { id }),
  canvasRunText: (req: { prompt: string; upstreamTexts?: string[]; systemHint?: string }): Promise<{ text: string; model: string }> =>
    tauriInvoke('canvas_run_text', { req }),
  canvasRunImage: (req: { prompt: string; aspect?: string; refImages?: string[] }): Promise<ChutuResp> =>
    tauriInvoke('canvas_run_image', { req }),
  canvasVideoStart: (req: VideoGenReq): Promise<VideoStartResp> =>
    tauriInvoke('canvas_video_start', { req }),
  canvasVideoStatus: (taskId: string): Promise<VideoStatusResp> =>
    tauriInvoke('canvas_video_status', { taskId }),
  canvasAiPlan: (req: CanvasAiPlanReq): Promise<CanvasAiPlanResp> =>
    tauriInvoke('canvas_ai_plan', { req }),
  canvasAiOptimize: (req: {
    canvasName: string;
    instruction: string;
    nodes: {
      id: string;
      type: string;
      title: string;
      content?: string;
      prompt?: string;
      output?: string;
      aspect?: string;
      duration?: number;
      resolution?: string;
      generateAudio?: boolean;
      transition?: string;
      composePreset?: string;
      composeWidth?: number;
      composeHeight?: number;
      composeLayerCount?: number;
      hasMedia?: boolean;
    }[];
    edges: { source: string; target: string }[];
    aspect?: string;
  }): Promise<CanvasAiPlanResp> => tauriInvoke('canvas_ai_optimize', { req }),
  canvasMergeVideos: (req: {
    clips: { title: string; url: string }[];
    outputName?: string;
    aspect?: string;
    transition?: 'cut' | 'fade';
  }): Promise<{ localPath: string; fileName: string; fileSize: number; clipCount: number }> =>
    tauriInvoke('canvas_merge_videos', { req }),
  canvasTrimVideo: (req: {
    videoUrl: string;
    mode?: 'manual' | 'ai';
    startSec?: number;
    endSec?: number;
    instruction?: string;
    outputName?: string;
  }): Promise<{
    localPath: string;
    fileName: string;
    fileSize: number;
    startSec: number;
    endSec: number;
    durationSec: number;
    originalDurationSec: number;
    reason: string;
  }> => tauriInvoke('canvas_trim_video', { req }),
  saveCanvasVideoFile: async (defaultName: string, videoUrl: string): Promise<string | null> => {
    const cleanName = /\.mp4$/i.test(defaultName) ? defaultName : `${defaultName}.mp4`;
    if (!isTauriRuntime()) {
      const a = document.createElement('a');
      a.href = videoUrl;
      a.download = cleanName;
      a.target = '_blank';
      a.click();
      return cleanName;
    }
    const filePath = await save({
      title: '保存生成视频',
      defaultPath: cleanName,
      filters: [{ name: 'MP4 视频', extensions: ['mp4'] }],
    });
    if (!filePath) return null;
    await tauriInvoke('canvas_save_video', { videoUrl, path: filePath });
    return filePath;
  },
};
