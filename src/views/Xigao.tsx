import { useEffect, useMemo, useRef, useState, Fragment } from 'react';
import { Button, Textarea, Input, Chip, Modal, ModalContent, ModalHeader, ModalBody, ModalFooter, Spinner } from '@heroui/react';
import { useApp, setXigao, setSettings, exportTextToLib, addXigaoTableRecord, clearXigaoTable, importToPaiban, openCanvasAiWithScript, type LibFile, type Topic } from '../store/appStore';
import { api } from '../api/client';
import { Icon } from '../icons';
import { ActivePill, AiStreamBox, SpringProgress } from '../motion';
import { copyText, useToastMsg } from '../lib/ui';
import { extractHttpUrl } from '../lib/link';
import {
  compressImageFile,
  extractVideoFrames,
  parseMarkdownWithTables,
  readLocalDocumentText,
} from '../lib/mediaExtract';
import { LibraryImportModal, TopicImportModal } from '../components/ImportModals';

function platformFromLink(link: string): string {
  try {
    const host = new URL(extractHttpUrl(link)).hostname.toLowerCase();
    if (host.includes('douyin.com')) return '抖音';
    if (host.includes('xiaohongshu.com') || host.includes('xhslink.com')) return '小红书';
  } catch { /* 链接尚未输入完整 */ }
  return '';
}
function formatRemain(seconds: number): string {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function sourceTitle(text: string): string {
  const line = text
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => item && !/^#/.test(item) && !/^(文字（OCR）|画面描述|标题|正文)[：:]/.test(item))
    || text.trim();
  return line
    .replace(/^(文字（OCR）|画面描述|标题|正文)[：:]\s*/u, '')
    .split(/[。！？!?]/u)[0]
    .replace(/[\\/:*?"<>|]/g, '＿')
    .trim()
    .slice(0, 36) || '未命名内容';
}

function extractRewriteTitle(rawOut: string, fallback = ''): string {
  const cleanTitle = (s: string) =>
    s
      .replace(/^[-*#>\s]+/, '')
      .replace(/\*\*/g, '')
      .replace(/^(建议标题|视频标题|改写标题|标题|成片标题|主题标题)\s*[：:]\s*/u, '')
      .replace(/^[「『《【"'"“]+|[」』》】"'"”]+$/gu, '')
      .replace(/[\\/:*?"<>|]/g, '＿')
      .trim()
      .slice(0, 32);

  const lines = (rawOut || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // 1) 优先找明确的「建议标题：」「标题：」行
  for (const l of lines.slice(0, 10)) {
    const stripped = l.replace(/^[-*#>\s]+/, '').replace(/\*\*/g, '');
    if (/^(建议标题|视频标题|改写标题|成片标题|标题)\s*[：:]/u.test(stripped)) {
      const t = cleanTitle(stripped);
      if (t.length >= 2) return t;
    }
  }
  // 2) 次优找「视频主题与风格定位：」的前半句
  for (const l of lines.slice(0, 8)) {
    const stripped = l.replace(/^[-*#>\s]+/, '').replace(/\*\*/g, '');
    if (/^视频主题/u.test(stripped)) {
      const body = stripped.replace(/^[^：:]+[：:]\s*/u, '').split(/[，,。；;（(]/u)[0] || '';
      const t = cleanTitle(body);
      if (t.length >= 2) return t;
    }
  }
  // 3) 兜底跳过 Markdown 表格与元数据标签行，取首行有效正文
  for (const l of lines.slice(0, 12)) {
    if (l.startsWith('|') || /^[-:|\s]+$/.test(l)) continue;
    const stripped = l.replace(/^[-*#>\s]+/, '').replace(/\*\*/g, '');
    if (/^(核心视觉资产|一、|二、|三、)/u.test(stripped)) continue;
    const t = cleanTitle(stripped.split(/[。！？!?\n]/u)[0] || '');
    if (t.length >= 2) return t;
  }
  return cleanTitle(fallback) || '未命名内容';
}

export default function Xigao() {
  const x = useApp((s) => s.xigao);
  const settings = useApp((s) => s.settings);
  const xigaoTable = useApp((s) => s.xigaoTable);
  const topics = useApp((s) => s.xuanti.topics);
  const lib = useApp((s) => s.lib);
  const toast = useToastMsg();
  const [tab, setTab] = useState<'work' | 'lib'>('work');
  const [optimizeHint, setOptimizeHint] = useState('');
  const [topicImportOpen, setTopicImportOpen] = useState(false);
  const [libImportOpen, setLibImportOpen] = useState(false);
  const docFileRef = useRef<HTMLInputElement>(null);
  const imgFileRef = useRef<HTMLInputElement>(null);
  const videoFileRef = useRef<HTMLInputElement>(null);
  const localMediaBusy = x.localMediaBusy;
  const localMediaStatus = x.localMediaStatus;
  const [cooldowns, setCooldowns] = useState<Record<string, { expiresAt: number }>>({});
  const [clock, setClock] = useState(Date.now());
  const [wordExporting, setWordExporting] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState(0);
  const [streamDraft, setStreamDraft] = useState('');
  const [ffmpegModalOpen, setFfmpegModalOpen] = useState(false);
  const [ffmpegOs, setFfmpegOs] = useState<'macos' | 'windows' | 'linux'>('macos');
  const [ffmpegChecking, setFfmpegChecking] = useState(false);
  const [ffmpegHintError, setFfmpegHintError] = useState('');
  const [cacheDirModalOpen, setCacheDirModalOpen] = useState(false);
  const [cacheDirSaving, setCacheDirSaving] = useState(false);
  const [cacheDirUseDefaultOnce, setCacheDirUseDefaultOnce] = useState(false);

  useEffect(() => {
    if (x.rewriteLoading) setStreamDraft('');
  }, [x.rewriteLoading]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void api
      .listen<{ channel: string; text: string; done: boolean }>('ai-stream', (ev) => {
        if (ev.channel === 'xigao-rewrite') {
          setStreamDraft(ev.text || '');
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void api
      .listen<{ taskId: string; percent: number; message: string; status: string }>('download-progress', (ev) => {
        if (!x.parseTaskId || ev.taskId === x.parseTaskId) {
          setDownloadPercent(ev.percent);
          if (ev.message) setXigao({ parseStatusText: ev.message });
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, [x.parseTaskId]);
  const loading = x.rewriteLoading;
  const req = x.rewriteRequirement;
  const parseStatus = x.parseStatus;
  const parseStatusText = x.parseStatusText;
  const douyinModalOpen = x.parseModalOpen && x.parseTaskPlatform === '抖音';
  const xhsModalOpen = x.parseModalOpen && x.parseTaskPlatform === '小红书';
  const douyinTaskError = x.parseTaskPlatform === '抖音' ? x.parseTaskError : '';
  const xhsTaskError = x.parseTaskPlatform === '小红书' ? x.parseTaskError : '';
  const douyinTaskStatus = x.parseTaskPlatform === '抖音' ? x.parseTaskStatus : 'idle';
  const xhsTaskStatus = x.parseTaskPlatform === '小红书' ? x.parseTaskStatus : 'idle';

  async function refreshCooldowns() {
    try {
      const r = await api.scrapeCooldowns('rewrite');
      setCooldowns(r.platforms || {});
    } catch { /* 不影响其他本地编辑功能 */ }
  }

  useEffect(() => {
    refreshCooldowns();
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // 下载任务的编号和状态都在共享状态中：即使离开洗稿页，重新回来也会继续轮询同一任务。
  useEffect(() => {
    if (x.parseStatus !== 'loading' || !x.parseTaskId || !x.parseTaskPlatform) return;
    let stopped = false;
    const poll = async () => {
      try {
        const isDouyin = x.parseTaskPlatform === '抖音';
        const task = isDouyin ? await api.xigaoDouyinStatus(x.parseTaskId) : await api.xigaoXhsStatus(x.parseTaskId);
        if (stopped) return;
        if (task.status === 'completed' && task.result?.path) {
          const source = isDouyin
            ? await api.xigaoDouyinSource({ path: task.result.path, title: task.result.title })
            : await api.xigaoXhsSource({ path: task.result.path, title: task.result.title });
          if (stopped) return;
          if (source.error || !source.sourceId || (isDouyin && !source.feedback)) throw new Error(source.error || '下载完成，但未能导入改写工作台');
          const successText = isDouyin ? '解析成功：抖音视频已下载，可以开始识别内容' : '解析成功：小红书图片和文案已下载，可以开始识别内容';
          setXigao({
            stage: 'source', recog: '', recogMsg: '', mediaType: isDouyin ? 'video' : 'image', vlModel: '本地解析',
            importTitle: source.title || x.importTitle, sourceId: source.sourceId, sourceFeedback: source.feedback || null,
            parseStatus: 'success', parseStatusText: successText, parseTaskId: '', parseTaskStatus: 'completed', parseTaskError: '', parseModalOpen: false,
          });
          toast(isDouyin ? '抖音解析成功，已下载视频；现在可以开始 AI 识别' : '小红书图文解析成功，现在可以开始 AI 识别', 'success');
        } else if (task.status === 'failed') {
          const message = task.error || (isDouyin ? '抖音视频下载失败' : '小红书图文下载失败');
          setXigao({ parseStatus: 'error', parseStatusText: `解析失败：${message}`, parseTaskStatus: 'failed', parseTaskError: message });
        } else {
          setXigao({ parseTaskStatus: task.status || 'running' });
        }
      } catch (error: any) {
        if (!stopped) {
          const message = error?.message || '下载状态读取失败';
          setXigao({ parseStatus: 'error', parseStatusText: `解析失败：${message}`, parseTaskStatus: 'failed', parseTaskError: message });
        }
      }
    };
    void poll();
    const timer = window.setInterval(() => { void poll(); }, 1_000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [x.parseStatus, x.parseTaskId, x.parseTaskPlatform]);

  const isLink = x.mode === 'link';
  const isMedia = x.mode === 'media';
  const hasOut = !!x.out.trim();
  const linkPlatform = platformFromLink(x.link) || x.platform;
  const linkRemain = Math.max(0, Math.ceil(((cooldowns[linkPlatform]?.expiresAt || 0) - clock) / 1000));
  const importableLibFiles = useMemo(
    () => lib.filter((f) => f.kind === 'w' || f.kind === 'i' || (f.kind === 'x' && f.folder !== '选题')),
    [lib],
  );
  const parsedOutSections = useMemo(() => parseMarkdownWithTables(x.out || ''), [x.out]);
  const outHasTable = useMemo(() => parsedOutSections.some((s) => s.kind === 'table'), [parsedOutSections]);
  const isVideoModeEffective =
    x.outputMode === 'script' || (x.outputMode !== 'article' && x.mediaType === 'video');
  const isScriptOutput = outHasTable || isVideoModeEffective;

  async function runRewite(optimize = false, sourceOverride?: string) {
    if (x.rewriteLoading) return toast('AI 改写仍在进行中，请等待完成后再操作', 'warning');
    if (optimize && !optimizeHint.trim()) return toast('请先填写优化意见', 'warning');
    const src = (sourceOverride ?? (optimize ? x.out : x.src)).trim();
    if (!src) return toast(optimize ? '暂无可优化的改写内容' : '请先准备待改写的原内容', 'warning');
    setXigao({ rewriteLoading: true });
    try {
      const r = await api.xigaoRewrite({
        source: src,
        req,
        optimizeHint: optimize ? optimizeHint.trim() : undefined,
        sourceKind: x.mediaType || (x.mode === 'link' ? 'link' : 'text'),
        outputMode: x.outputMode || 'auto',
      });
      if (r.error) throw new Error(r.error);
      const outText = r.out || '';
      const aiTitle = extractRewriteTitle(outText, x.outTitle || x.importTitle || sourceTitle(x.recog || x.src));
      setXigao({ out: outText, outTitle: aiTitle, stage: 'done' });
      toast(optimize ? '已按意见优化' : isVideoModeEffective ? '视频分镜脚本已生成（已自动拟定标题）' : '内容改写完成（已自动拟定标题）', 'success');
    } catch (e: any) {
      toast(e?.message || '改写失败', 'danger');
    } finally {
      setXigao({ rewriteLoading: false });
    }
  }

  async function handleLocalDocUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setXigao({ localMediaBusy: true, localMediaStatus: `正在读取文稿「${file.name}」…` });
    try {
      const text = await readLocalDocumentText(file);
      if (!text) throw new Error('文稿内容为空');
      setXigao({
        mode: 'draft',
        src: text,
        stage: 'review',
        recog: text,
        recogMsg: `已导入本地文稿「${file.name}」，请确认内容并填写改写要求。`,
        mediaType: file.name.toLowerCase().endsWith('.xlsx') ? 'video' : 'article',
        vlModel: '本地文稿',
        importTitle: file.name.replace(/\.[^.]+$/, ''),
        out: '',
        localPreviews: [],
      });
      toast(`已导入本地文稿「${file.name}」`, 'success');
    } catch (err: any) {
      toast(err?.message || '读取文稿失败', 'danger');
    } finally {
      setXigao({ localMediaBusy: false, localMediaStatus: '' });
    }
  }

  async function handleLocalImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []).slice(0, 6);
    e.target.value = '';
    if (!files.length) return;
    setXigao({
      mode: 'media',
      localMediaBusy: true,
      localMediaStatus: `正在准备 ${files.length} 张图片预览…`,
    });
    try {
      const compressed = await Promise.all(files.map((f) => compressImageFile(f)));
      const prevParts = x.pendingMediaKind === 'image' ? x.pendingMediaParts : [];
      const merged = [...prevParts, ...compressed].slice(0, 6);
      setXigao({
        mode: 'media',
        mediaType: 'image',
        pendingMediaKind: 'image',
        pendingMediaName:
          merged.length === 1
            ? files[0].name
            : `${files[0].name} 等 ${merged.length} 张图片`,
        pendingMediaDurationSec: 0,
        pendingMediaParts: merged,
        localPreviews: merged.map((c) => c.dataUrl),
        importTitle: files[0].name.replace(/\.[^.]+$/, ''),
      });
      toast(`已上传 ${merged.length} 张图片，确认无误后点击「AI 识别内容」`, 'success');
    } catch (err: any) {
      toast(err?.message || '读取图片失败', 'danger');
    } finally {
      setXigao({ localMediaBusy: false, localMediaStatus: '' });
    }
  }

  async function handleLocalVideoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setXigao({
      mode: 'media',
      localMediaBusy: true,
      localMediaStatus: `正在从视频「${file.name}」提取预览帧…`,
    });
    try {
      const { frames, durationSec } = await extractVideoFrames(file, 6, 960);
      setXigao({
        mode: 'media',
        mediaType: 'video',
        pendingMediaKind: 'video',
        pendingMediaName: file.name,
        pendingMediaDurationSec: Math.round(durationSec),
        pendingMediaParts: frames,
        localPreviews: frames.map((f) => f.dataUrl),
        importTitle: file.name.replace(/\.[^.]+$/, ''),
        outputMode: 'auto',
      });
      toast(`视频已载入（约 ${Math.round(durationSec)}s · ${frames.length} 帧），确认后点击「AI 识别内容」`, 'success');
    } catch (err: any) {
      toast(err?.message || '视频解析预览失败', 'danger');
    } finally {
      setXigao({ localMediaBusy: false, localMediaStatus: '' });
    }
  }

  async function confirmPendingMediaRecognition() {
    if (!x.pendingMediaParts.length || !x.pendingMediaKind) {
      return toast('请先上传图片或视频', 'warning');
    }
    const isVid = x.pendingMediaKind === 'video';
    setXigao({
      mode: 'media',
      stage: 'recognizing',
      mediaType: isVid ? 'video' : 'image',
      recog: '',
      recogMsg: '',
      out: '',
      outTitle: '',
      localMediaBusy: true,
      localMediaStatus: isVid
        ? `AI 正在按视频分镜逻辑深度识别「${x.pendingMediaName}」（${x.pendingMediaParts.length} 帧）…`
        : `AI 正在用视觉模型识别 ${x.pendingMediaParts.length} 张图片…`,
    });
    try {
      const res = await api.xigaoRecognize({
        mediaType: isVid ? 'video' : 'image',
        parts: x.pendingMediaParts.map((c) => ({ type: 'image', data: c.base64, mime: c.mime })),
      });
      if (res.error || !res.recog?.trim()) {
        throw new Error(res.error || (isVid ? '视频识别未返回内容' : '图片识别未返回内容'));
      }
      setXigao({
        stage: 'review',
        recog: res.recog.trim(),
        recogMsg: isVid
          ? `已按视频分镜模式完成识别（${x.pendingMediaName} · 约 ${x.pendingMediaDurationSec}s），改写将自动输出分镜脚本表格与标题。`
          : `已识别 ${x.pendingMediaParts.length} 张图片，请确认识别内容后改写。`,
        mediaType: isVid ? 'video' : 'image',
        vlModel: res.model || (isVid ? '视频识别' : '图片识别'),
        outputMode: isVid ? 'auto' : x.outputMode,
      });
      toast(
        isVid ? '视频内容识别完成，改写将自动生成分镜脚本表格' : '图片内容识别完成',
        'success',
      );
    } catch (err: any) {
      setXigao({ stage: 'idle' });
      toast(
        err?.message || (isVid ? '视频识别失败，请检查「设置 → 视频识别」配置' : '图片识别失败，请检查「设置 → 图片识别」配置'),
        'danger',
      );
    } finally {
      setXigao({ localMediaBusy: false, localMediaStatus: '' });
    }
  }

  function removePendingPreview(index: number) {
    const nextParts = x.pendingMediaParts.filter((_, idx) => idx !== index);
    setXigao({
      pendingMediaParts: nextParts,
      localPreviews: nextParts.map((p) => p.dataUrl),
      ...(nextParts.length === 0 ? { pendingMediaKind: '', pendingMediaName: '', pendingMediaDurationSec: 0 } : {}),
    });
  }

  function clearPendingMedia() {
    setXigao({
      pendingMediaKind: '',
      pendingMediaName: '',
      pendingMediaDurationSec: 0,
      pendingMediaParts: [],
      localPreviews: [],
    });
  }

  function openLibImport() {
    if (!importableLibFiles.length) {
      return toast('素材库暂无可导入的文稿、分镜表或图片', 'warning');
    }
    setLibImportOpen(true);
  }

  async function importLibraryFile(picked: LibFile) {
    setLibImportOpen(false);
    setXigao({ localMediaBusy: true });
    try {
      if (picked.kind === 'w' || picked.kind === 'x') {
        setXigao({ localMediaStatus: `正在读取素材库文件「${picked.name}」…` });
        const res = await api.readLibraryWord(picked.folder, picked.name);
        if (res.error || !res.text?.trim()) throw new Error(res.error || '读取文件失败');
        setXigao({
          mode: 'draft',
          src: res.text.trim(),
          stage: 'review',
          recog: res.text.trim(),
          recogMsg: `已从素材库导入「${picked.name}」，请确认内容并填写改写要求。`,
          mediaType: picked.kind === 'x' ? 'video' : 'article',
          vlModel: picked.kind === 'x' ? '素材库分镜表' : '素材库文稿',
          importTitle: picked.name.replace(/\.(docx|xlsx)$/i, ''),
          out: '',
          localPreviews: [],
        });
        toast(`已从素材库导入「${picked.name}」`, 'success');
      } else {
        setXigao({
          mode: 'media',
          localMediaStatus: `正在载入素材库图片「${picked.name}」…`,
        });
        const dataUrl = await api.readLibraryImageDataUrl(picked.folder, picked.name);
        const comma = dataUrl.indexOf(',');
        const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
        const mimeMatch = /^data:([^;]+);/i.exec(dataUrl);
        const item = { dataUrl, base64: b64, mime: mimeMatch ? mimeMatch[1] : 'image/png' };
        const prevParts = x.pendingMediaKind === 'image' ? x.pendingMediaParts : [];
        const merged = [...prevParts, item].slice(0, 6);
        setXigao({
          mode: 'media',
          mediaType: 'image',
          pendingMediaKind: 'image',
          pendingMediaName: merged.length === 1 ? picked.name : `${picked.name} 等 ${merged.length} 张图片`,
          pendingMediaDurationSec: 0,
          pendingMediaParts: merged,
          localPreviews: merged.map((p) => p.dataUrl),
          importTitle: picked.name.replace(/\.[^.]+$/, ''),
        });
        toast(`已载入素材库图片「${picked.name}」，确认后点击「AI 识别内容」`, 'success');
      }
    } catch (err: any) {
      toast(err?.message || '从素材库导入失败', 'danger');
    } finally {
      setXigao({ localMediaBusy: false, localMediaStatus: '' });
    }
  }

  // 链接解析：抖音、小红书均由 Rust 本地原生引擎下载后再识别。
  async function runRecognize(skipFfmpegCheck = false, skipCacheDirCheck = false) {
    if (x.parseStatus === 'loading') return toast('链接仍在解析中，请等待完成后再操作', 'warning');
    const rawLink = x.link.trim();
    const link = extractHttpUrl(rawLink);
    if (!link) return toast('请粘贴平台分享文本或其中的 http(s) 链接', 'warning');
    const detectedPlatform = platformFromLink(link) || x.platform;
    if (!detectedPlatform) return toast('暂时只能解析抖音或小红书链接', 'warning');

    // 若用户首次引导时跳过了缓存目录设置，实际需要下载视频/图文缓存时弹窗提醒
    if (!skipCacheDirCheck && !cacheDirUseDefaultOnce && !settings?.xhsDownloadDir) {
      setCacheDirModalOpen(true);
      return;
    }

    // 抖音视频洗稿需要本机 FFmpeg 抽取关键画面帧，未安装时先弹窗引导安装，装完点击继续即可无缝恢复
    if (detectedPlatform === '抖音' && !skipFfmpegCheck) {
      try {
        const ff = await api.checkFfmpeg();
        if (!ff.installed) {
          setFfmpegOs(ff.os === 'windows' ? 'windows' : ff.os === 'linux' ? 'linux' : 'macos');
          setFfmpegHintError('');
          setFfmpegModalOpen(true);
          return;
        }
      } catch {
        /* 探测异常时不阻断主流程 */
      }
    }

    // “解析链接”仅负责获取并准备来源；真正的 AI 识别由下方按钮单独触发。
    setXigao({
      link, platform: detectedPlatform, stage: 'idle', recog: '', recogMsg: '', mediaType: '', vlModel: '', sourceId: '', sourceFeedback: null,
      parseStatus: 'loading', parseStatusText: '正在解析链接，请稍候…', parseTaskId: '', parseTaskPlatform: detectedPlatform as '抖音' | '小红书', parseTaskStatus: 'starting', parseTaskError: '', parseModalOpen: false,
    });
    try {
      if (detectedPlatform === '抖音') {
        const task = await api.xigaoDouyinStart(link);
        if (task.error || !task.taskId) throw new Error(task.error || '未能启动抖音视频下载');
        setXigao({ parseTaskId: task.taskId, parseTaskPlatform: '抖音', parseTaskStatus: 'starting', parseModalOpen: true, parseStatusText: '正在后台解析并下载抖音无水印视频…' });
        toast('正在后台下载抖音无水印视频', 'default');
        return;
      }
      const task = await api.xigaoXhsStart(link);
      if (task.error || !task.taskId) throw new Error(task.error || '未能启动小红书图文下载');
      setXigao({ parseTaskId: task.taskId, parseTaskPlatform: '小红书', parseTaskStatus: 'starting', parseModalOpen: true, parseStatusText: '正在后台解析并下载小红书图文…' });
      toast('正在后台下载小红书图片和文案', 'default');
      return;
    } catch (e: any) {
      const message = e?.message || '来源检查失败';
      setXigao({ stage: 'idle', recog: '', recogMsg: '', mediaType: '', vlModel: '', sourceId: '', sourceFeedback: null, parseStatus: 'error', parseStatusText: `解析失败：${message}`, parseTaskStatus: 'failed', parseTaskError: message, parseModalOpen: true });
      toast(message, 'danger');
    } finally {
      refreshCooldowns();
    }
  }

  // 解析成功后点击「AI 识别内容」，才调用视觉/文字 AI。
  async function runSourceRecognition() {
    if (!x.sourceId) return toast('请先完成内容来源解析', 'warning');
    setXigao({ stage: 'recognizing', recog: '', recogMsg: '' });
    try {
      const r = await api.xigaoRecognizeSource(x.sourceId);
      if (r.error) throw new Error(r.error);
      const isVid = (r.mediaType || x.mediaType) === 'video';
      setXigao({
        stage: 'review',
        recog: r.recog || '',
        recogMsg:
          r.message ||
          (isVid
            ? '视频内容已按分镜视角识别完成，改写将自动生成专业分镜脚本表格。'
            : '已完成内容识别，请确认后开始改写。'),
        mediaType: r.mediaType || x.mediaType,
        vlModel: r.model || '',
        sourceFeedback: r.feedback || x.sourceFeedback,
      });
      toast(isVid ? '视频内容识别完成，改写将输出分镜脚本表格' : '已完成内容识别，请确认后改写', 'success');
    } catch (e: any) {
      setXigao({ stage: 'source' });
      toast(e?.message || '内容识别失败', 'danger');
    }
  }

  // 手动贴入的原内容无需再访问任何平台；统一进入右侧的人工确认与改写步骤。
  function usePastedDraft() {
    const content = x.src.trim();
    if (!content) return toast('请先粘贴或上传原内容', 'warning');
    setXigao({
      stage: 'review', recog: content, recogMsg: '原内容已导入，请校对内容并填写改写要求。',
      mediaType: 'article', vlModel: '手动导入', out: '',
    });
  }

  // 确认识别内容 → 交给 AI 改写
  async function confirmAndRewrite() {
    if (!x.recog.trim()) return toast('识别内容为空，无法改写', 'warning');
    await runRewite(false, x.recog);
  }

  const effectiveOutTitle = useMemo(
    () =>
      (x.outTitle || '').trim() ||
      extractRewriteTitle(x.out, x.importTitle || sourceTitle(x.recog || x.src)),
    [x.outTitle, x.out, x.importTitle, x.recog, x.src],
  );

  async function exportToLibrary() {
    if (!hasOut) return toast('请先完成改写再保存', 'warning');
    const title = effectiveOutTitle.replace(/[\\/:*?"<>|]/g, '＿').trim() || '未命名内容';
    const link = x.mode === 'link' ? x.link : '';
    const topic = topics.find((item) => item.link === link);
    const asExcel = isScriptOutput;
    const prefix = asExcel ? '分镜脚本+' : '改写+';
    const ext = asExcel ? '.xlsx' : '.docx';
    const fileName = `${prefix}${title}${ext}`;
    const platformLabel =
      topic?.platform ||
      platformFromLink(link) ||
      x.platform ||
      (x.mode === 'media' ? (x.mediaType === 'video' ? '本地视频' : '本地图片') : '本地导入');
    setWordExporting(true);
    try {
      await exportTextToLib('洗稿', fileName, x.out);
      addXigaoTableRecord({
        title,
        link,
        content: x.out,
        source: topic?.source || '—',
        platform: platformLabel,
        fileName,
      });
      toast(`已存素材库并写入改写表 · ${title}`, 'success');
    } catch (error: any) {
      toast(error?.message || '存素材库失败', 'danger');
    } finally {
      setWordExporting(false);
    }
  }

  async function downloadOutput(content: string, title: string, asExcel: boolean) {
    if (!content.trim()) return toast('没有可导出的改写内容', 'warning');
    setWordExporting(true);
    try {
      const safe =
        title
          .replace(/[\\/:*?"<>|]/g, '_')
          .replace(/\.(docx|xlsx)$/i, '')
          .trim() || '未命名内容';
      if (asExcel) {
        const defaultName =
          safe.startsWith('分镜脚本+') || safe.startsWith('视频脚本+')
            ? `${safe}.xlsx`
            : `分镜脚本+${safe}.xlsx`;
        const saved = await api.saveScriptExcel(defaultName, content);
        if (saved) toast('分镜脚本 Excel 已导出保存', 'success');
      } else {
        const defaultName =
          safe.startsWith('改写+') || safe.startsWith('洗稿+')
            ? `${safe}.docx`
            : `改写+${safe}.docx`;
        const saved = await api.saveWordFile(defaultName, content);
        if (saved) toast('Word 文档已导出保存', 'success');
      }
    } catch (error: any) {
      toast(error?.message || (asExcel ? 'Excel 导出失败' : 'Word 导出失败'), 'danger');
    } finally {
      setWordExporting(false);
    }
  }

  const importableTopics = topics
    .filter((topic) => topic.source === '搜索' && Boolean(topic.link))
    .sort((a, b) => Number(b.id.slice(1)) - Number(a.id.slice(1)));

  function openTopicImport() {
    if (!importableTopics.length) {
      return toast('选题表暂无可识别的搜索内容链接（热榜话题请前往「借势」模块使用）', 'warning');
    }
    setTopicImportOpen(true);
  }

  function importSelectedTopic(topic: Topic) {
    setXigao({ link: topic.link, platform: topic.platform || '', importTitle: topic.title, mode: 'link', stage: 'idle', recog: '', out: '' });
    setXigao({ parseStatus: 'idle', parseStatusText: '已导入链接，请先解析链接', parseTaskId: '', parseTaskPlatform: '', parseTaskStatus: 'idle', parseTaskError: '', parseModalOpen: false });
    setTopicImportOpen(false);
    toast(`已导入选题「${topic.title}」的链接`, 'success');
  }

  return (
    <div className="xuanti-wrap">
      <div className="xuanti-tabs" role="tablist">
        <button className={`xuanti-tab ${tab === 'work' ? 'active' : ''}`} onClick={() => setTab('work')}>
          {tab === 'work' && <ActivePill layoutId="xigao-tab-pill" className="xuanti-tab-pill" />}
          <Icon name="pen" className="ic" size={18} /> <span>改写</span>
        </button>
        <button className={`xuanti-tab ${tab === 'lib' ? 'active' : ''}`} onClick={() => setTab('lib')}>
          {tab === 'lib' && <ActivePill layoutId="xigao-tab-pill" className="xuanti-tab-pill" />}
          <Icon name="inbox" className="ic" size={18} /> <span>改写表</span>
          {xigaoTable.length > 0 && <span className="count">{xigaoTable.length}</span>}
        </button>
      </div>

      {tab === 'work' && (
        <div className="flow-steps" aria-label="内容改写流程">
          {['准备内容来源', 'AI 识别内容', '人工确认内容', isVideoModeEffective ? 'AI 生成分镜脚本' : 'AI 改写'].map((s, i, arr) => {
            const curIdx = x.stage === 'recognizing' ? 1 : x.stage === 'source' ? 1 : x.stage === 'review' ? 2 : x.stage === 'done' ? 3 : 0;
            const done = i < curIdx;
            const cur = i === curIdx;
            return (
              <Fragment key={s}>
                <div className={`fstep ${done ? 'done' : ''} ${cur ? 'cur' : ''}`}>
                  <i>{done ? '✓' : i + 1}</i>
                  <span>{s}</span>
                </div>
                {i < arr.length - 1 && <em className="fsep" aria-hidden="true" />}
              </Fragment>
            );
          })}
        </div>
      )}

      {tab === 'work' && (
        <div className="two-col">
          <div>
            <div className="panel">
              <div className="panel-head">
                <h3>
                  <Icon name="pen" className="ic" size={18} /> 内容来源
                </h3>
                <div className="spacer" />
                <Button size="sm" variant="bordered" className="topic-outline-button" onPress={openTopicImport}>
                  <Icon name="target" className="ic" size={13} /> 选题表
                </Button>
                <Button size="sm" variant="bordered" className="topic-outline-button" onPress={openLibImport}>
                  <Icon name="archive" className="ic" size={13} /> 素材库
                </Button>
              </div>
              <div className="panel-body">
                {/* 隐藏文件选择器 */}
                <input ref={docFileRef} type="file" accept=".docx,.doc,.xlsx,.txt,.md" hidden onChange={handleLocalDocUpload} />
                <input ref={imgFileRef} type="file" accept="image/*" multiple hidden onChange={handleLocalImageUpload} />
                <input ref={videoFileRef} type="file" accept="video/*" hidden onChange={handleLocalVideoUpload} />

                <div className="src-mode src-mode-3">
                  <button
                    className={`src-mode-btn ${x.mode === 'link' ? 'active' : ''}`}
                    onClick={() => setXigao({ mode: 'link' })}
                  >
                    贴内容链接
                  </button>
                  <button
                    className={`src-mode-btn ${x.mode === 'draft' ? 'active' : ''}`}
                    onClick={() => setXigao({ mode: 'draft' })}
                  >
                    贴文字 / 传文稿
                  </button>
                  <button
                    className={`src-mode-btn ${x.mode === 'media' ? 'active' : ''}`}
                    onClick={() => setXigao({ mode: 'media' })}
                  >
                    传图片 / 传视频
                    {localMediaBusy && <span className="mode-busy-dot" aria-label="识别中" />}
                  </button>
                </div>

                {x.mode === 'draft' && (
                  <div className="field">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                      <label style={{ margin: 0 }}>原内容（粘贴正文或上传 Word/TXT/MD）</label>
                      <Button size="sm" variant="bordered" className="topic-outline-button" isLoading={localMediaBusy} onPress={() => docFileRef.current?.click()}>
                        <Icon name="upload" size={13} /> 上传文稿
                      </Button>
                    </div>
                    <Textarea
                      value={x.src}
                      onValueChange={(v) => setXigao({ src: v })}
                      minRows={6}
                      placeholder="在此粘贴原内容正文，或点击右上角「素材库」/ 上传本地文稿…"
                    />
                  </div>
                )}

                {x.mode === 'media' && (
                  <div className="field">
                    <label>本地上传图片或视频（上传预览后，点击下方按钮确认识别）</label>
                    <div className="media-upload-grid">
                      <button
                        type="button"
                        className="media-upload-card"
                        disabled={localMediaBusy}
                        onClick={() => imgFileRef.current?.click()}
                      >
                        <Icon name="image" size={20} />
                        <strong>上传图片识别</strong>
                        <span>支持 1~6 张图文截图 / 海报</span>
                      </button>
                      <button
                        type="button"
                        className="media-upload-card is-video"
                        disabled={localMediaBusy}
                        onClick={() => videoFileRef.current?.click()}
                      >
                        <Icon name="video" size={20} />
                        <strong>上传视频拆解脚本</strong>
                        <span>自动抽帧识别，改写输出分镜表</span>
                      </button>
                    </div>
                    {localMediaBusy && (
                      <div className="media-recog-status">
                        <Spinner size="sm" />
                        <span>{localMediaStatus || '正在处理上传的媒体内容…'}</span>
                      </div>
                    )}
                    {x.pendingMediaParts.length > 0 && (
                      <div className="media-pending-card">
                        <div className="media-pending-head">
                          <span className="media-pending-badge">
                            <Icon name={x.pendingMediaKind === 'video' ? 'video' : 'image'} size={13} />
                            {x.pendingMediaKind === 'video'
                              ? `待识别视频 · ${x.pendingMediaName}（约 ${x.pendingMediaDurationSec}s · ${x.pendingMediaParts.length} 帧）`
                              : `待识别图片（${x.pendingMediaParts.length} 张）`}
                          </span>
                          <button
                            type="button"
                            className="media-pending-clear"
                            disabled={localMediaBusy}
                            onClick={clearPendingMedia}
                          >
                            清空重选
                          </button>
                        </div>
                        <div className="media-thumb-strip">
                          {x.pendingMediaParts.map((item, idx) => (
                            <div key={idx} className="media-thumb-item">
                              <img src={item.dataUrl} alt={`待识别画面 ${idx + 1}`} />
                              {x.pendingMediaKind === 'image' && !localMediaBusy && (
                                <button
                                  type="button"
                                  className="media-thumb-del"
                                  title="移除这张图片"
                                  onClick={() => removePendingPreview(idx)}
                                >
                                  ×
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                        <div className="tiny" style={{ color: 'var(--text-3)' }}>
                          {x.pendingMediaKind === 'video'
                            ? '已抽取关键帧预览，确认是目标视频后点击下方「AI 识别内容」开始识别。'
                            : '可继续点击「上传图片」追加（最多 6 张），确认无误后点击下方「AI 识别内容」。'}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {x.mode === 'link' && (
                  <div className="field">
                    <label>原内容链接</label>
                    <Input
                      value={x.link}
                      onValueChange={(v) => {
                        setXigao({ link: v, stage: 'idle', recog: '', recogMsg: '', mediaType: '', vlModel: '', sourceId: '', sourceFeedback: null });
                        setXigao({ parseStatus: 'idle', parseStatusText: '链接已修改，请重新解析', parseTaskId: '', parseTaskPlatform: '', parseTaskStatus: 'idle', parseTaskError: '', parseModalOpen: false });
                      }}
                      placeholder="粘贴平台分享文本或 URL（抖音视频 / 小红书图文均可）"
                    />
                    <span className="hint">支持直接粘贴平台分享文案，系统会自动提取其中的链接；抖音视频识别后改写将自动输出分镜脚本表格。</span>
                    <div className={`link-parse-action ${parseStatus}`}>
                      <Button size="sm" variant="bordered" color="primary" isLoading={parseStatus === 'loading' && !douyinModalOpen && !xhsModalOpen} isDisabled={!x.link.trim() || linkRemain > 0 || parseStatus === 'loading'} onPress={() => void runRecognize()}>
                        <Icon name="spark" className="ic" size={14} /> {linkRemain > 0 ? `冷却中 · ${formatRemain(linkRemain)}` : '解析链接'}
                      </Button>
                      <span role="status">{parseStatusText}</span>
                    </div>
                  </div>
                )}

                {isLink ? (
                  <Button color="primary" className="w-full" isLoading={x.stage === 'recognizing' && Boolean(x.sourceId)} isDisabled={x.stage !== 'source' || !x.sourceId} onPress={runSourceRecognition}>
                    AI 识别内容
                  </Button>
                ) : isMedia ? (
                  <Button
                    color="primary"
                    className="w-full"
                    isLoading={localMediaBusy}
                    isDisabled={localMediaBusy || x.pendingMediaParts.length === 0}
                    onPress={() => void confirmPendingMediaRecognition()}
                  >
                    {x.pendingMediaParts.length > 0
                      ? x.pendingMediaKind === 'video'
                        ? `确认并识别视频（${x.pendingMediaParts.length} 帧）`
                        : `确认并识别图片（${x.pendingMediaParts.length} 张）`
                      : '请先上传图片或视频'}
                  </Button>
                ) : (
                  <Button color="primary" className="w-full" onPress={usePastedDraft}>
                    确认原内容
                  </Button>
                )}
              </div>
            </div>
          </div>
          <div>
            <div className="panel recog-panel">
                <div className="panel-head">
                  <h3>
                    <Icon name="eye" className="ic" size={18} /> 识别内容 · 待你确认
                  </h3>
                  <div className="spacer" />
                  {x.mediaType && (
                    <span className="vl-tag">
                      {x.mediaType === 'video' ? '视频分镜源' : x.mediaType === 'image' ? '图文源' : '文本源'} · {x.vlModel}
                    </span>
                  )}
                </div>
                <div className="panel-body">
                  {isLink && x.stage === 'source' ? (
                    <div className="out-box empty">链接已解析完成。点击左侧「AI 识别内容」后，{x.mediaType === 'video' ? '将从本地视频抽取关键画面并按分镜视角拆解' : '将逐张读取本地图片与文案'}。</div>
                  ) : x.stage === 'recognizing' || localMediaBusy ? (
                    <AiStreamBox
                      streaming
                      content=""
                      placeholder=""
                      streamingLabel={
                        localMediaStatus ||
                        (x.mediaType === 'video' ? '正在抽取视频关键帧并按导演分镜逻辑深度识别…' : '正在逐图识别图文内容…')
                      }
                      subLabel="多模态识别"
                      lines={4}
                      minHeight={168}
                    />
                  ) : (x.stage === 'review' || x.stage === 'done') && x.recog ? (
                    <>
                      {x.recogMsg && <div className="info-box" role="status">{x.recogMsg}</div>}
                      <Textarea
                        aria-label="可编辑识别内容"
                        className="output-editor"
                        value={x.recog}
                        onValueChange={(v) => setXigao({ recog: v })}
                        minRows={8}
                        maxRows={16}
                      />
                      <div className="rewrite-action">
                        <div className="field">
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                            <label style={{ margin: 0 }}>改写要求（你定方向）</label>
                            <div className="hb-seg" role="group" aria-label="改写输出形式">
                              {(
                                [
                                  { id: 'auto', label: x.mediaType === 'video' ? '自动（分镜表）' : '自动' },
                                  { id: 'script', label: '视频分镜脚本表' },
                                  { id: 'article', label: '图文文案' },
                                ] as const
                              ).map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  className={`hb-seg-btn ${(x.outputMode || 'auto') === opt.id ? 'active' : ''}`}
                                  onClick={() => setXigao({ outputMode: opt.id })}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>
                          <Input
                            value={req}
                            onValueChange={(value) => setXigao({ rewriteRequirement: value })}
                            placeholder={
                              isVideoModeEffective
                                ? '例：改成 30 秒带货短视频脚本，节奏紧凑，前 3 秒强情绪钩子。'
                                : '例：改小红书种草口语风，保留核心干货并结构化分段。'
                            }
                          />
                        </div>
                        <Button color="primary" className="w-full" isLoading={loading} isDisabled={loading} onClick={() => { void confirmAndRewrite(); }}>
                          {isVideoModeEffective ? '确认并生成分镜脚本表' : '确认并改写'}
                        </Button>
                      </div>
                    </>
                  ) : x.stage === 'review' && x.recogMsg ? (
                    <div className="out-box empty">{x.recogMsg}</div>
                  ) : (
                    <div className="out-box empty">
                      {isLink
                        ? '填入链接后点击「解析链接」，解析完成后再点击「AI 识别内容」'
                        : isMedia
                          ? '在左侧上传图片或视频并预览确认后，点击「确认并识别」开始视觉识别'
                          : '贴入或上传原内容后，点击左侧「确认原内容」，再填写改写要求。'}
                    </div>
                  )}
                </div>
              </div>

            <div className="panel">
              <div className="panel-head">
                <h3>
                  <Icon name="pen" className="ic" size={18} /> {hasOut && isScriptOutput ? '改写分镜脚本' : '改写内容'}
                </h3>
                <div className="spacer" />
                {hasOut && !loading && (
                  <>
                    <Button
                      size="sm"
                      variant="bordered"
                      className="topic-outline-button"
                      onPress={() => {
                        copyText(x.out);
                        toast(isScriptOutput ? '已复制分镜脚本源码' : '已复制改写内容', 'success');
                      }}
                    >
                      <Icon name="copy" className="ic" size={13} /> 复制
                    </Button>
                    {isScriptOutput ? (
                      <Button
                        size="sm"
                        color="primary"
                        variant="flat"
                        onPress={() => {
                          openCanvasAiWithScript({
                            title: effectiveOutTitle,
                            content: x.out,
                          });
                          toast('已载入分镜脚本，进入画布 AI 辅助搭流', 'success');
                        }}
                      >
                        <Icon name="video" className="ic" size={14} /> 去做视频
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="bordered"
                        className="topic-outline-button"
                        onPress={() => {
                          importToPaiban({
                            title: effectiveOutTitle,
                            content: x.out,
                            sourceLabel: '来自改写模块',
                          });
                          toast('已导入新媒体排版，可勾选配图并选择主题', 'success');
                        }}
                      >
                        <Icon name="layout" className="ic" size={14} /> 去排版
                      </Button>
                    )}
                    <Button size="sm" color="primary" isLoading={wordExporting} isDisabled={wordExporting} onPress={() => { void exportToLibrary(); }}>
                      <Icon name="archive" className="ic" size={14} /> 存素材库
                    </Button>
                    <Button
                      size="sm"
                      variant="bordered"
                      isLoading={wordExporting}
                      isDisabled={wordExporting}
                      onPress={() => downloadOutput(x.out, effectiveOutTitle, isScriptOutput)}
                    >
                      <Icon name={isScriptOutput ? 'table' : 'file'} className="ic" size={14} /> {isScriptOutput ? '导出 Excel' : '导出 Word'}
                    </Button>
                  </>
                )}
              </div>
              <div className="panel-body">
                {!loading && hasOut && (
                  <div className="rewrite-title-bar">
                    <span className="rewrite-title-label">
                      <Icon name="spark" size={13} /> 标题
                    </span>
                    <Input
                      size="sm"
                      aria-label="改写标题（存素材库与改写表共用）"
                      value={x.outTitle}
                      onValueChange={(v) => setXigao({ outTitle: v })}
                      placeholder={effectiveOutTitle}
                    />
                    <span className="tiny rewrite-title-hint">AI 自动拟定，存素材库与改写表同步使用</span>
                  </div>
                )}
                {!loading && hasOut && outHasTable ? (
                  <div className="script-table-render">
                    {parsedOutSections.map((sec, idx) =>
                      sec.kind === 'table' ? (
                        <div key={idx} className="script-table-scroll">
                          <table className="script-table">
                            <thead>
                              <tr>
                                {(sec.headers || []).map((h, hi) => (
                                  <th key={hi}>{h}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {(sec.rows || []).map((row, ri) => (
                                <tr key={ri}>
                                  {row.map((cell, ci) => (
                                    <td key={ci} className={ci === 0 ? 'col-shot' : ci === 1 ? 'col-dur' : ''}>
                                      {cell}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div key={idx} className="script-meta-block">
                          {sec.text}
                        </div>
                      ),
                    )}
                  </div>
                ) : (
                  <AiStreamBox
                    streaming={loading}
                    content={loading ? streamDraft : x.out}
                    placeholder={isVideoModeEffective ? '确认上方视频识别内容后，AI 将生成专业分镜脚本表格' : '确认上方识别内容后，AI 自动改写输出'}
                    streamingLabel={
                      streamDraft
                        ? isVideoModeEffective
                          ? 'AI 正在流式生成短视频分镜脚本表格…'
                          : 'AI 正在流式输出改写内容…'
                        : 'AI 正在按要求重构表达…'
                    }
                    subLabel="实时生成"
                    lines={5}
                    minHeight={168}
                  />
                )}
                <div className="optimize">
                  <div>
                    <div className="lab">不满意？输入修改意见，AI 即优化</div>
                    <Input
                      aria-label="改写优化意见"
                      value={optimizeHint}
                      onValueChange={setOptimizeHint}
                      placeholder={isVideoModeEffective ? '例：把镜头三改为特写慢镜，口播更有悬念' : '例：再口语一点，增强开头吸引力'}
                      size="sm"
                    />
                  </div>
                  <Button size="sm" isDisabled={!hasOut || loading} variant="bordered" onPress={() => runRewite(true)}>
                    <Icon name="refresh" className="ic" size={14} /> AI 优化
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <Modal isOpen={douyinModalOpen || xhsModalOpen} onOpenChange={(open) => setXigao({ parseModalOpen: open })} size="lg" scrollBehavior="inside">
        <ModalContent>
          <ModalHeader>{douyinModalOpen ? '抖音无水印视频解析与下载' : '小红书图文解析与下载'}</ModalHeader>
          <ModalBody>
            <div className="douyin-tool-intro">
              {douyinModalOpen
                ? '正在通过本地引擎解析并下载抖音无水印视频，下载完成后自动解锁 AI 识别。'
                : '正在通过本地引擎解析并下载小红书图文，下载完成后自动解锁 AI 识别。'}
            </div>
            {(douyinTaskError || xhsTaskError) && (
              <div className="source-feedback danger" role="alert">
                <div className="source-feedback-title">
                  <Icon name="alert" className="ic" size={15} /> {douyinModalOpen ? '抖音下载失败' : '小红书下载失败'}
                </div>
                <div>{douyinTaskError || xhsTaskError}</div>
              </div>
            )}
            {!(douyinTaskError || xhsTaskError) && (
              <div className="card" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {(douyinTaskStatus !== 'completed' && xhsTaskStatus !== 'completed') && <Spinner size="sm" color="primary" />}
                    <strong>{x.parseStatusText || '正在解析并下载素材，请稍候…'}</strong>
                  </div>
                  <span className="tiny" style={{ fontWeight: 700, color: 'var(--accent)', flexShrink: 0 }}>
                    {Math.round(douyinTaskStatus === 'completed' || xhsTaskStatus === 'completed' ? 100 : downloadPercent)}%
                  </span>
                </div>
                <SpringProgress percent={douyinTaskStatus === 'completed' || xhsTaskStatus === 'completed' ? 100 : Math.max(8, downloadPercent)} />
                <div className="tiny" style={{ color: 'var(--text-3)' }}>
                  下载全程在后台静默完成，共享工作台账号状态。
                </div>
              </div>
            )}
          </ModalBody>
          <ModalFooter className="flex items-center justify-between gap-3">
            <span className="tiny" style={{ color: 'var(--text-3)' }}>
              {douyinTaskStatus === 'completed' || xhsTaskStatus === 'completed'
                ? '下载成功，正在返回工作台…'
                : douyinTaskError || xhsTaskError
                  ? '请关闭弹窗后检查登录态或重试'
                  : '正在下载素材…'}
            </span>
            <Button variant="light" onPress={() => setXigao({ parseModalOpen: false })}>关闭</Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      <TopicImportModal
        isOpen={topicImportOpen}
        onClose={() => setTopicImportOpen(false)}
        topics={topics}
        mode="searchOnly"
        onSelect={importSelectedTopic}
      />

      <LibraryImportModal
        isOpen={libImportOpen}
        onClose={() => setLibImportOpen(false)}
        files={lib}
        allowedKinds={['w', 'x', 'i']}
        excludeFolders={['选题', '排版']}
        defaultFolder="洗稿"
        title="素材库"
        description="按文件夹浏览选择文稿、分镜表或图片（图片将自动视觉识别）"
        onSelect={(file) => void importLibraryFile(file)}
      />

      {tab === 'lib' && (
        <div className="panel">
          <div className="panel-head">
            <h3>
              <Icon name="inbox" className="ic" size={18} /> 改写表
            </h3>
            <div className="spacer" />
            <Button size="sm" color="danger" isDisabled={!xigaoTable.length} onPress={() => { clearXigaoTable(); toast('改写表已清空', 'default'); }}>
              <Icon name="trash" className="ic" size={14} /> 清空
            </Button>
          </div>
          <div className="panel-body">
            <div className="table-wrap">
              <table className="topic-table">
                <thead>
                  <tr>
                    <th>序列</th>
                    <th>原内容标题</th>
                    <th>来源</th>
                    <th>原内容链接</th>
                    <th>改写后文件</th>
                  </tr>
                </thead>
                <tbody>
                  {xigaoTable.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="empty-row">
                        还没有改写记录 · 完成改写后点「存素材库」即可保存
                      </td>
                    </tr>
                  ) : (
                    xigaoTable.map((f, i) => {
                      const isRowScript =
                        (f.fileName || '').toLowerCase().endsWith('.xlsx') ||
                        parseMarkdownWithTables(f.content || '').some((s) => s.kind === 'table');
                      return (
                        <tr key={f.id}>
                          <td className="seq">{i + 1}</td>
                          <td className="t-title">{f.title}</td>
                          <td>{f.source === '—' ? '—' : <span className={`topic-source topic-source-${f.source === '热榜' ? 'hot' : 'search'}`}>{f.source}</span>}</td>
                          <td>{f.link ? <a className="t-link" href={f.link} target="_blank" rel="noreferrer">打开 ↗</a> : '—'}</td>
                          <td>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, maxWidth: '100%' }}>
                              <a
                                className="t-link"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}
                                onClick={() => void downloadOutput(f.content, f.fileName || f.title, isRowScript)}
                              >
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {f.fileName || `${isRowScript ? '分镜脚本+' : '改写+'}${f.title}.${isRowScript ? 'xlsx' : 'docx'}`}
                                </span>
                                <Icon name="download" className="ic" size={14} style={{ flexShrink: 0 }} />
                              </a>
                              {isRowScript ? (
                                <a
                                  className="t-link"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }}
                                  onClick={() => {
                                    openCanvasAiWithScript({ title: f.title, content: f.content });
                                    toast('已带入分镜脚本，进入画布 AI 辅助搭流', 'success');
                                  }}
                                >
                                  <Icon name="video" className="ic" size={13} /> 去做视频
                                </a>
                              ) : (
                                <a
                                  className="t-link"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }}
                                  onClick={() => {
                                    importToPaiban({
                                      title: f.title,
                                      content: f.content,
                                      sourceLabel: `来自改写表 · ${f.title}`,
                                    });
                                    toast('已导入新媒体排版', 'success');
                                  }}
                                >
                                  <Icon name="layout" className="ic" size={13} /> 去排版
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      <Modal isOpen={ffmpegModalOpen} onOpenChange={setFfmpegModalOpen} size="md" isDismissable={!ffmpegChecking}>
        <ModalContent>
          {(onClose) => {
            const installCmd =
              ffmpegOs === 'windows'
                ? 'winget install Gyan.FFmpeg'
                : ffmpegOs === 'linux'
                  ? 'sudo apt install -y ffmpeg'
                  : 'brew install ffmpeg';
            const stepText =
              ffmpegOs === 'windows'
                ? '打开系统「终端 / PowerShell」，复制执行下方命令等待安装完成即可：'
                : '打开系统「终端（Terminal）」，复制执行下方命令等待安装完成即可：';
            return (
              <>
                <ModalHeader>解析抖音视频前需先安装 FFmpeg</ModalHeader>
                <ModalBody>
                  <p style={{ margin: 0, lineHeight: 1.7 }}>
                    抖音视频改写需要通过本机 <b>FFmpeg</b> 从下载好的视频中抽取关键画面帧，再交由 AI 识别画面与口播内容。只需安装一次，后续永久可用。
                  </p>
                  <div className="tiny" style={{ color: 'var(--text-3)' }}>{stepText}</div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border)',
                      background: 'var(--surface-2)',
                    }}
                  >
                    <code style={{ flex: 1, fontFamily: 'var(--mono)', fontSize: 13, userSelect: 'all' }}>
                      {installCmd}
                    </code>
                    <Button
                      size="sm"
                      variant="bordered"
                      className="topic-outline-button"
                      onPress={() => {
                        copyText(installCmd);
                        toast('安装命令已复制到剪贴板', 'success');
                      }}
                    >
                      <Icon name="copy" className="ic" size={14} /> 复制命令
                    </Button>
                  </div>
                  <div className="tiny" style={{ color: 'var(--text-3)', lineHeight: 1.6 }}>
                    {ffmpegOs === 'windows' ? (
                      <>
                        也可前往{' '}
                        <a className="t-link" href="https://ffmpeg.org/download.html" target="_blank" rel="noreferrer">
                          FFmpeg 官网下载页
                        </a>{' '}
                        手动下载并配置环境变量。
                      </>
                    ) : (
                      <>
                        若电脑未安装 Homebrew，可先在终端安装 Homebrew 或前往{' '}
                        <a className="t-link" href="https://ffmpeg.org/download.html" target="_blank" rel="noreferrer">
                          FFmpeg 官网下载页
                        </a>{' '}
                        获取。
                      </>
                    )}
                  </div>
                  {ffmpegHintError && (
                    <div className="source-feedback danger" role="alert">
                      <div className="source-feedback-title">
                        <Icon name="alert" className="ic" size={15} />
                        <span>{ffmpegHintError}</span>
                      </div>
                    </div>
                  )}
                </ModalBody>
                <ModalFooter>
                  <Button variant="light" isDisabled={ffmpegChecking} onPress={onClose}>
                    取消
                  </Button>
                  <Button
                    color="primary"
                    isLoading={ffmpegChecking}
                    onPress={async () => {
                      setFfmpegChecking(true);
                      setFfmpegHintError('');
                      try {
                        const res = await api.checkFfmpeg();
                        if (res.installed) {
                          setFfmpegModalOpen(false);
                          toast('已检测到 FFmpeg，正在继续解析抖音视频…', 'success');
                          void runRecognize(true, true);
                        } else {
                          setFfmpegHintError(
                            ffmpegOs === 'windows'
                              ? '暂未检测到 FFmpeg，请确认安装命令已执行完毕；若已安装请尝试重启一次工作台后再试。'
                              : '暂未检测到 FFmpeg，请确认终端中 brew install ffmpeg 已执行完毕后再点击重试。',
                          );
                        }
                      } catch {
                        setFfmpegHintError('检测 FFmpeg 状态失败，请重试。');
                      } finally {
                        setFfmpegChecking(false);
                      }
                    }}
                  >
                    我已安装，继续解析
                  </Button>
                </ModalFooter>
              </>
            );
          }}
        </ModalContent>
      </Modal>

      {/* 未设置洗稿素材缓存目录时的按需提醒弹窗 */}
      <Modal
        isOpen={cacheDirModalOpen}
        onOpenChange={(open) => {
          if (!open && !cacheDirSaving) setCacheDirModalOpen(false);
        }}
        size="md"
      >
        <ModalContent>
          {(onClose) => (
            <>
              <ModalHeader className="flex items-center gap-2">
                <Icon name="folder" className="ic" size={18} />
                <span>请先设置改写素材缓存目录</span>
              </ModalHeader>
              <ModalBody>
                <p style={{ margin: 0, lineHeight: 1.65, fontSize: 13.5, color: 'var(--text-2)' }}>
                  你尚未指定改写素材缓存目录，该目录用于保存抖音无水印视频和小红书图文下载缓存，方便本地查找与定期清理。
                </p>
                <div className="tiny" style={{ color: 'var(--text-3)' }}>
                  你也可以先暂用默认本地缓存目录继续本次解析，后续随时可在「设置 → 改写素材缓存目录」中修改。
                </div>
              </ModalBody>
              <ModalFooter>
                <Button variant="light" isDisabled={cacheDirSaving} onPress={onClose}>
                  取消
                </Button>
                <Button
                  variant="bordered"
                  className="topic-outline-button"
                  isDisabled={cacheDirSaving}
                  onPress={() => {
                    setCacheDirUseDefaultOnce(true);
                    setCacheDirModalOpen(false);
                    toast('将暂用默认本地缓存目录继续本次解析', 'default');
                    void runRecognize(false, true);
                  }}
                >
                  暂用默认目录继续
                </Button>
                <Button
                  color="primary"
                  isLoading={cacheDirSaving}
                  onPress={async () => {
                    setCacheDirSaving(true);
                    try {
                      const chosen = await api.chooseXhsDownloadDir();
                      if (!chosen) return;
                      await api.setXhsDownloadDir(chosen);
                      const next = await api.getSettings();
                      setSettings(next);
                      setCacheDirModalOpen(false);
                      toast(`改写素材缓存目录已保存：${chosen}`, 'success');
                      void runRecognize(false, true);
                    } catch (e: any) {
                      toast(e?.message || '保存缓存目录失败，请重试', 'danger');
                    } finally {
                      setCacheDirSaving(false);
                    }
                  }}
                >
                  选择缓存目录并继续
                </Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>
    </div>
  );
}
