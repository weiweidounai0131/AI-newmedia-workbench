import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Spinner } from '@heroui/react';
import {
  useApp,
  setPaiban,
  exportHtmlToLib,
  loadLibrary,
  type LibFile,
} from '../store/appStore';
import { api } from '../api/client';
import { Icon } from '../icons';
import { useToastMsg } from '../lib/ui';
import {
  WECHAT_THEMES,
  WECHAT_THEME_GROUPS,
  FONT_STACKS,
  getThemePromptGuide,
  recommendThemesForText,
  resolveEffectiveTheme,
  renderWechatArticle,
  buildStandaloneWechatHtml,
  copyWechatRichHtml,
  type FontFamilyPreset,
  type FontSizePreset,
} from '../lib/wechatFormat';

interface PickerImageAsset {
  id: string;
  source: 'library' | 'upload';
  name: string;
  src: string;
  folder?: string;
}

interface ContainerSnippet {
  id: string;
  label: string;
  desc: string;
  build: (selected: string) => string;
}

interface EditorHistorySnapshot {
  title: string;
  sourceText: string;
  formattedMd: string;
  themeId: string;
  styleSource: 'theme' | 'free';
  customOverride: {
    accent?: string;
    layout?: 'standard' | 'card' | 'timeline' | 'hero';
    name?: string;
  } | null;
}

type ToolbarMenu =
  | null
  | 'fontSize'
  | 'fontFamily'
  | 'textColor'
  | 'bgColor'
  | 'align'
  | 'paraGap'
  | 'lineHeight'
  | 'letterSpacing'
  | 'list'
  | 'container';

const DEMO_ARTICLE = `# 为什么轻量化原生工具，正在成为创作者的新生产力底座？

:::intro[引言]
做新媒体内容最消耗心力的，往往不是灵光一闪的写作瞬间，而是每天在十几个网页标签、解析工具与 AI 对话窗口之间来回切换。
:::

过去桌面工具动辄捆绑完整浏览器内核与运行环境，不仅启动缓慢，还常常因为环境依赖让创作者望而却步。把**选题、洗稿、生图、排版与本地归档**收束在同一条零摩擦工作流里，才能真正释放日更效率。

1. 每天打开工作台扫一眼四平台风向，把高潜选题一键收入选题表。
2. 链接自动解析核心结构，流式重构个人观点，顺手调用多协议模型生成专属配图。
3. 自由挑选主题或让 AI 自由设计，复制即贴进公众号后台。

> [!warning] 小提醒
> 粘贴进微信公众号编辑器后，若包含本地大图，可先确认图片已成功转存后再发布。`;

const INLINE_FONT_SIZES = ['13px', '14px', '15px', '16px', '17px', '18px', '20px', '22px'];
const INLINE_FONT_FAMILIES: { id: FontFamilyPreset; label: string }[] = [
  { id: 'default', label: '默认字体' },
  { id: 'serif', label: '宋体' },
  { id: 'kaiti', label: '楷体' },
  { id: 'rounded', label: '圆体' },
];
const TEXT_COLORS = [
  { name: '深黑', value: '#1f2329' },
  { name: '深灰', value: '#595959' },
  { name: '浅灰', value: '#8c8c8c' },
  { name: '微信绿', value: '#07c160' },
  { name: '商务蓝', value: '#2563eb' },
  { name: '中国红', value: '#dc2626' },
  { name: '暖橙', value: '#ea580c' },
  { name: '琥珀', value: '#d97706' },
  { name: '优雅紫', value: '#7c3aed' },
  { name: '青碧', value: '#0d9488' },
];
const BG_HIGHLIGHTS = [
  { name: '柔黄', value: '#fef08a' },
  { name: '浅绿', value: '#d1fae5' },
  { name: '冰蓝', value: '#dbeafe' },
  { name: '淡粉', value: '#fce7f3' },
  { name: '浅橙', value: '#ffedd5' },
  { name: '淡紫', value: '#ede9fe' },
  { name: '浅灰', value: '#f3f4f6' },
];

/** 从选中文本自动剥离「小提醒：/注意：/核心观点：」前缀，避免标题与正文重复 */
function splitLabelPrefix(raw: string, defaultTitle: string): { title: string; body: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { title: defaultTitle, body: '' };
  const m = trimmed.match(/^([^\n:：]{2,12})[:：]\s*([\s\S]+)$/);
  if (m && m[2].trim()) {
    return { title: m[1].trim(), body: m[2].trim() };
  }
  return { title: defaultTitle, body: trimmed };
}

function buildCalloutBlock(kind: 'important' | 'tip' | 'warning' | 'note', defaultTitle: string, sel: string): string {
  const { title, body } = splitLabelPrefix(sel, defaultTitle);
  const content = body || '在这里填写需要突出展示的内容。';
  return `> [!${kind}] ${title}\n${content
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .map((l) => `> ${l.replace(/^>\s*/, '')}`)
    .join('\n')}`;
}

function buildStepsFromSelection(sel: string): string {
  const lines = sel
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return `:::steps[操作步骤]\n第一步 | 明确动作说明\n第二步 | 明确动作说明\n:::`;
  }
  const formatted = lines.map((line, idx) => {
    if (line.includes('|') || line.includes('｜')) return line;
    const cleaned = line.replace(/^(?:\d+[.、)）]|[-*•])\s*/, '').trim();
    return `步骤 ${idx + 1} | ${cleaned || line}`;
  });
  return `:::steps[操作步骤]\n${formatted.join('\n')}\n:::`;
}

const CONTAINER_SNIPPETS: ContainerSnippet[] = [
  {
    id: 'intro',
    label: '引言导读',
    desc: '左色条 + 柔渐变导语框',
    build: (sel) => `:::intro[引言]\n${sel.trim() || '在这里输入 1~2 句精炼导语。'}\n:::`,
  },
  {
    id: 'warning',
    label: '小提醒',
    desc: '琥珀警告 / 避坑提醒框',
    build: (sel) => buildCalloutBlock('warning', '小提醒', sel),
  },
  {
    id: 'tip',
    label: '实用贴士',
    desc: '翠绿实用建议提示框',
    build: (sel) => buildCalloutBlock('tip', '实用贴士', sel),
  },
  {
    id: 'important',
    label: '核心观点',
    desc: '紫色重点结论卡片',
    build: (sel) => buildCalloutBlock('important', '核心观点', sel),
  },
  {
    id: 'note',
    label: '补充说明',
    desc: '蓝色背景说明提示框',
    build: (sel) => buildCalloutBlock('note', '补充说明', sel),
  },
  {
    id: 'steps',
    label: '步骤卡片',
    desc: '多步操作序号流程卡',
    build: (sel) => buildStepsFromSelection(sel),
  },
  {
    id: 'center-quote',
    label: '居中金句',
    desc: '顶部色线居中金句卡',
    build: (sel) =>
      (sel.trim() || '写下一句值得读者划线收藏的高光金句。')
        .split('\n')
        .filter((l) => l.trim().length > 0)
        .map((l) => `>>> ${l.replace(/^>+\s*/, '')}`)
        .join('\n'),
  },
  {
    id: 'quote',
    label: '引用金句',
    desc: '带大引号与署名金句卡',
    build: (sel) => `:::quote[来源 / 署名]\n${sel.trim() || '在这里写下一句深度金句。'}\n:::`,
  },
  {
    id: 'stat',
    label: '数据指标',
    desc: '大字数值横排数据卡',
    build: (sel) =>
      `:::stat\n${sel.trim() || '98% | 关键指标一\n3.5x | 关键指标二\n10 分钟 | 关键指标三'}\n:::`,
  },
  {
    id: 'compare',
    label: '方案对比',
    desc: '双列左右对比卡片',
    build: (sel) =>
      `:::compare[方案对比]\n${sel.trim() || '传统做法 | 耗时繁琐、效果不稳定\n推荐做法 | 一键直出、省时省心'}\n:::`,
  },
  {
    id: 'timeline',
    label: '时间线',
    desc: '纵向节点脉络时间轴',
    build: (sel) =>
      `:::timeline[时间脉络]\n${sel.trim() || '阶段一 | 关键节点内容\n阶段二 | 关键节点内容'}\n:::`,
  },
  {
    id: 'dialogue',
    label: '对话气泡',
    desc: '左右交替问答气泡',
    build: (sel) =>
      `:::dialogue[对话实录]\n${sel.trim() || '提问者: 你的核心问题是什么？\n受访者: 直接给出最关键的解答。'}\n:::`,
  },
  {
    id: 'byline',
    label: '文末寄语',
    desc: '柔色边栏总结寄语',
    build: (sel) => `:::byline[写在最后]\n${sel.trim() || '感谢阅读，欢迎在评论区聊聊你的想法。'}\n:::`,
  },
  {
    id: 'end',
    label: 'END 结束符',
    desc: '居中分隔线 + 互动引导',
    build: (sel) => `:::end[${sel.trim() || '觉得有用，点个赞或在看吧'}]\n:::`,
  },
];

export default function Paiban() {
  const paiban = useApp((s) => s.paiban);
  const xigaoOut = useApp((s) => s.xigao.out);
  const xigaoTable = useApp((s) => s.xigaoTable);
  const creativeOut = useApp((s) => s.creative.out);
  const creativeTitle = useApp((s) => s.creative.title);
  const creativeTable = useApp((s) => s.creativeTable);
  const lib = useApp((s) => s.lib);
  const toast = useToastMsg();

  const [editorTab, setEditorTab] = useState<'source' | 'markdown'>(
    paiban.formattedMd && paiban.formattedMd !== paiban.sourceText ? 'markdown' : 'source',
  );
  const [assetFilter, setAssetFilter] = useState<'all' | 'library' | 'upload'>('all');
  const [libThumbMap, setLibThumbMap] = useState<Record<string, string>>({});
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [imageModalOpen, setImageModalOpen] = useState(false);
  const [insertAsGallery, setInsertAsGallery] = useState(false);
  const [galleryModalOpen, setGalleryModalOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<ToolbarMenu>(null);
  const [popoverLeft, setPopoverLeft] = useState(0);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [optimizeHint, setOptimizeHint] = useState('');
  const [generatingKind, setGeneratingKind] = useState<'format' | 'free' | 'optimize'>('format');
  const [streamDraft, setStreamDraft] = useState('');
  const [archiving, setArchiving] = useState(false);

  const sourceTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mdTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const cursorRef = useRef<{ source: [number, number]; markdown: [number, number] }>({
    source: [0, 0],
    markdown: [0, 0],
  });
  const activeReqIdRef = useRef(0);
  const streamDraftRef = useRef('');
  const autoAppliedSourceRef = useRef('');

  // 撤销/重做历史栈（纯快捷键 Cmd+Z / Ctrl+Z / Cmd+Shift+Z，不在界面放后退按钮）
  const undoStackRef = useRef<EditorHistorySnapshot[]>([]);
  const redoStackRef = useRef<EditorHistorySnapshot[]>([]);
  const lastTypingSnapTimeRef = useRef(0);
  const paibanLatestRef = useRef(paiban);
  paibanLatestRef.current = paiban;

  function makeSnapshot(): EditorHistorySnapshot {
    const p = paibanLatestRef.current;
    return {
      title: p.title,
      sourceText: p.sourceText,
      formattedMd: p.formattedMd,
      themeId: p.themeId,
      styleSource: p.styleSource,
      customOverride: p.customOverride ? { ...p.customOverride } : null,
    };
  }

  function pushUndoSnapshot(force = true) {
    const now = Date.now();
    if (!force && now - lastTypingSnapTimeRef.current < 450) return;
    lastTypingSnapTimeRef.current = now;
    const snap = makeSnapshot();
    const prev = undoStackRef.current[undoStackRef.current.length - 1];
    if (
      prev &&
      prev.sourceText === snap.sourceText &&
      prev.formattedMd === snap.formattedMd &&
      prev.title === snap.title &&
      prev.themeId === snap.themeId &&
      prev.styleSource === snap.styleSource
    ) {
      return;
    }
    undoStackRef.current.push(snap);
    if (undoStackRef.current.length > 80) undoStackRef.current.shift();
    redoStackRef.current = [];
    setUndoCount(undoStackRef.current.length);
    setRedoCount(0);
  }

  function performUndo() {
    if (undoStackRef.current.length === 0) return;
    redoStackRef.current.push(makeSnapshot());
    const prev = undoStackRef.current.pop()!;
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    setPaiban(prev);
  }

  function performRedo() {
    if (redoStackRef.current.length === 0) return;
    undoStackRef.current.push(makeSnapshot());
    const next = redoStackRef.current.pop()!;
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    setPaiban(next);
  }

  // 全局监听 Cmd+Z / Ctrl+Z 撤销 与 Cmd+Shift+Z / Ctrl+Y 重做
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === 'INPUT') return;

      if (key === 'z' && !e.shiftKey) {
        if (undoStackRef.current.length === 0) return;
        e.preventDefault();
        performUndo();
      } else if ((key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey)) {
        if (redoStackRef.current.length === 0) return;
        e.preventDefault();
        performRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // 点击工具栏外部自动收起下拉弹层
  useEffect(() => {
    if (!openMenu) return;
    const onDocDown = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [openMenu]);

  // 拉取本地素材库，加载图片缩略图
  useEffect(() => {
    void loadLibrary();
  }, []);

  const libImages = useMemo(() => lib.filter((f) => f.folder === '图片' && f.kind === 'i'), [lib]);
  const libDocs = useMemo(
    () => lib.filter((f) => (f.folder === '洗稿' || f.folder === '创意') && f.kind === 'w'),
    [lib],
  );

  useEffect(() => {
    let active = true;
    libImages.slice(0, 36).forEach((file) => {
      const key = `lib-${file.name}`;
      if (libThumbMap[key]) return;
      void api
        .readLibraryImageDataUrl(file.folder, file.name)
        .then((url) => {
          if (active && url) {
            setLibThumbMap((prev) => ({ ...prev, [key]: url }));
          }
        })
        .catch(() => {});
    });
    return () => {
      active = false;
    };
  }, [libImages, libThumbMap]);

  // 订阅 AI 流式排版事件（后端 ai_proxy 推送累计全量 text 字段）
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void api
      .listen<{ channel?: string; text?: string; done?: boolean }>('ai-stream', (payload) => {
        if (disposed || payload?.channel !== 'paiban-out') return;
        if (typeof payload.text === 'string' && payload.text.length > 0) {
          streamDraftRef.current = payload.text;
          setStreamDraft(payload.text);
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // 新导入文稿时自动切换至「契合推荐」第一套主题（用户仍可随时手动改选或选 AI 自由设计）
  useEffect(() => {
    const src = paiban.sourceText.trim();
    if (!src || src === autoAppliedSourceRef.current) return;
    if (paiban.styleSource === 'free') return;
    autoAppliedSourceRef.current = src;
    const top = recommendThemesForText(src)[0];
    if (top && top.theme.id !== paiban.themeId) {
      setPaiban({ themeId: top.theme.id, customOverride: null });
    }
  }, [paiban.sourceText, paiban.styleSource, paiban.themeId]);

  // 配图资产池：仅包含本地素材库图片 + 本地上传图片（不包含出图）
  const allAssets = useMemo<PickerImageAsset[]>(() => {
    const list: PickerImageAsset[] = [];
    const seen = new Set<string>();
    for (const up of paiban.uploadedAssets) {
      if (seen.has(up.id)) continue;
      seen.add(up.id);
      list.push({
        id: up.id,
        source: 'upload',
        name: up.name,
        src: up.dataUrl,
      });
    }
    for (const file of libImages) {
      const id = `lib-${file.name}`;
      if (seen.has(id)) continue;
      seen.add(id);
      list.push({
        id,
        source: 'library',
        name: file.name,
        src: libThumbMap[id] || '',
        folder: file.folder,
      });
    }
    return list;
  }, [paiban.uploadedAssets, libImages, libThumbMap]);

  const filteredAssets = useMemo(
    () => (assetFilter === 'all' ? allAssets : allAssets.filter((a) => a.source === assetFilter)),
    [allAssets, assetFilter],
  );

  const assetMap = useMemo(() => {
    const map: Record<string, { src: string; name?: string }> = {};
    for (const a of allAssets) {
      map[a.id] = { src: a.src, name: a.name };
    }
    return map;
  }, [allAssets]);

  const selectedAssets = useMemo(
    () =>
      paiban.selectedAssetIds
        .map((id) => allAssets.find((a) => a.id === id))
        .filter((x): x is PickerImageAsset => Boolean(x)),
    [paiban.selectedAssetIds, allAssets],
  );

  const activeTheme = useMemo(
    () => resolveEffectiveTheme(paiban.themeId, paiban.customOverride),
    [paiban.themeId, paiban.customOverride],
  );
  const themeGuide = useMemo(() => getThemePromptGuide(activeTheme), [activeTheme]);
  const recommendedThemes = useMemo(
    () => recommendThemesForText(paiban.sourceText || paiban.formattedMd),
    [paiban.sourceText, paiban.formattedMd],
  );

  // 2×2 风格宫格：第一排 2 个主题，第二排第 1 个为第 3 个主题，第二排第 2 个固定为「AI 自由设计」
  const styleGridThemes = useMemo(() => {
    const top3 = recommendedThemes.slice(0, 3);
    const isCustomPicked =
      paiban.styleSource === 'theme' && !top3.some((r) => r.theme.id === paiban.themeId);
    if (isCustomPicked) {
      return [
        { theme: activeTheme, reason: '已选主题' },
        ...top3.slice(0, 2),
      ];
    }
    return top3;
  }, [recommendedThemes, paiban.styleSource, paiban.themeId, activeTheme]);

  const activeMarkdown = paiban.generating
    ? streamDraft || paiban.formattedMd || paiban.sourceText
    : paiban.formattedMd || paiban.sourceText;

  const deferredMarkdown = useDeferredValue(activeMarkdown);

  const rendered = useMemo(
    () =>
      renderWechatArticle(deferredMarkdown || '', {
        themeId: paiban.themeId,
        customOverride: paiban.customOverride,
        fontSize: paiban.fontSize,
        fontFamily: paiban.fontFamily,
        darkPreview: paiban.darkPreview,
        autoCjkSpacing: true,
        assetMap,
      }),
    [
      deferredMarkdown,
      paiban.themeId,
      paiban.customOverride,
      paiban.fontSize,
      paiban.fontFamily,
      paiban.darkPreview,
      assetMap,
    ],
  );

  function selectTheme(id: string) {
    setPaiban({ themeId: id, styleSource: 'theme', customOverride: null });
  }

  function selectFreeDesignStyle() {
    setPaiban({ styleSource: 'free' });
  }

  function rememberCursor(tab: 'source' | 'markdown', el: HTMLTextAreaElement) {
    cursorRef.current[tab] = [el.selectionStart ?? 0, el.selectionEnd ?? 0];
  }

  function getActiveEditorContext(tab: 'source' | 'markdown') {
    const isSource = tab === 'source';
    const text = isSource ? paiban.sourceText : paiban.formattedMd || paiban.sourceText;
    const el = isSource ? sourceTextareaRef.current : mdTextareaRef.current;

    let [start, end] = cursorRef.current[tab];
    if (el && document.activeElement === el) {
      start = el.selectionStart ?? start;
      end = el.selectionEnd ?? end;
    } else if (el && start === 0 && end === 0 && (el.selectionStart || el.selectionEnd)) {
      start = el.selectionStart ?? 0;
      end = el.selectionEnd ?? 0;
    }
    start = Math.max(0, Math.min(start, text.length));
    end = Math.max(start, Math.min(end, text.length));
    return { isSource, text, el, start, end };
  }

  function commitEditorText(
    tab: 'source' | 'markdown',
    next: string,
    selStart: number,
    selEnd: number,
  ) {
    pushUndoSnapshot(true);
    const isSource = tab === 'source';
    if (isSource) {
      const syncMd = !paiban.formattedMd || paiban.formattedMd === paiban.sourceText;
      setPaiban({
        sourceText: next,
        ...(syncMd ? { formattedMd: next } : {}),
      });
    } else {
      setPaiban({ formattedMd: next });
    }
    cursorRef.current[tab] = [selStart, selEnd];
    requestAnimationFrame(() => {
      const targetEl = isSource ? sourceTextareaRef.current : mdTextareaRef.current;
      if (targetEl) {
        targetEl.focus();
        targetEl.setSelectionRange(selStart, selEnd);
      }
    });
  }

  /**
   * 开关式行内格式切换（B / I / U / S）：
   * - 按一次包裹格式，并保持内部文字选中；
   * - 再按一次（无论选区在标记内还是包含了外层标记）自动取消该格式，绝不重复叠加！
   */
  function toggleInlineFormat(prefix: string, suffix: string, placeholder: string) {
    const { text, start, end } = getActiveEditorContext(editorTab);
    const selected = text.slice(start, end);
    const isSingleStar = prefix === '*' && suffix === '*';

    // 情况 1：选区紧贴外层已经被 prefix / suffix 包裹
    const hasOuter =
      start >= prefix.length &&
      end + suffix.length <= text.length &&
      text.slice(start - prefix.length, start) === prefix &&
      text.slice(end, end + suffix.length) === suffix &&
      (!isSingleStar ||
        !(
          start >= 2 &&
          text.slice(start - 2, start) === '**' &&
          text.slice(end, end + 2) === '**' &&
          !(start >= 3 && text.slice(start - 3, start) === '***' && text.slice(end, end + 3) === '***')
        ));

    if (hasOuter) {
      const next = `${text.slice(0, start - prefix.length)}${selected}${text.slice(end + suffix.length)}`;
      const nextStart = start - prefix.length;
      commitEditorText(editorTab, next, nextStart, nextStart + selected.length);
      return;
    }

    // 情况 2：用户把 prefix + 文字 + suffix 整个选中
    const hasInner =
      selected.length >= prefix.length + suffix.length &&
      selected.startsWith(prefix) &&
      selected.endsWith(suffix) &&
      (!isSingleStar || !(selected.startsWith('**') && selected.endsWith('**') && !selected.startsWith('***')));

    if (hasInner) {
      const unwrapped = selected.slice(prefix.length, selected.length - suffix.length);
      const next = `${text.slice(0, start)}${unwrapped}${text.slice(end)}`;
      commitEditorText(editorTab, next, start, start + unwrapped.length);
      return;
    }

    // 情况 3：尚未应用该格式 -> 包裹，并选中内部文字方便再次点击取消或叠加其它样式
    const inner = selected || placeholder;
    const replacement = `${prefix}${inner}${suffix}`;
    const next = `${text.slice(0, start)}${replacement}${text.slice(end)}`;
    const nextStart = start + prefix.length;
    commitEditorText(editorTab, next, nextStart, nextStart + inner.length);
  }

  /**
   * 合并/替换/清除行内 <span style="..."> 样式（用于字号 / 字体 / 文字颜色 / 文字背景高亮）：
   * - value 为空字符串时表示清除该属性（若 <span> 样式清空则彻底解包还原纯文本）；
   * - 避免无限套娃 <span style="..."><span style="...">。
   */
  function applyInlineSpanStyle(
    prop: string,
    value: string,
    extraProps?: Record<string, string>,
    placeholder = '样式文字',
  ) {
    const { text, start, end } = getActiveEditorContext(editorTab);
    const selected = text.slice(start, end);
    const propLower = prop.toLowerCase();
    const removeKeys = new Set([propLower, ...Object.keys(extraProps || {}).map((k) => k.toLowerCase())]);

    const rebuildSpan = (existingStyle: string, innerText: string): { out: string; innerOffset: number } => {
      const pairs = existingStyle
        .split(';')
        .map((p) => p.trim())
        .filter(Boolean)
        .filter((p) => {
          const idx = p.indexOf(':');
          if (idx <= 0) return false;
          return !removeKeys.has(p.slice(0, idx).trim().toLowerCase());
        });
      if (value) {
        pairs.push(`${prop}:${value}`);
        if (extraProps) {
          for (const [k, v] of Object.entries(extraProps)) {
            if (v) pairs.push(`${k}:${v}`);
          }
        }
      }
      if (pairs.length === 0) {
        return { out: innerText, innerOffset: 0 };
      }
      const openTag = `<span style="${pairs.join(';')};">`;
      return { out: `${openTag}${innerText}</span>`, innerOffset: openTag.length };
    };

    // 情况 1：选区紧贴外层正好是一个 <span style="...">...</span>
    const before = text.slice(0, start);
    const after = text.slice(end);
    const outerOpenMatch = before.match(/<span\s+style="([^"]+)"\s*>$/i);
    if (outerOpenMatch && /^<\/span>/i.test(after)) {
      const spanStart = start - outerOpenMatch[0].length;
      const spanEnd = end + '</span>'.length;
      const { out, innerOffset } = rebuildSpan(outerOpenMatch[1], selected);
      const next = `${text.slice(0, spanStart)}${out}${text.slice(spanEnd)}`;
      commitEditorText(editorTab, next, spanStart + innerOffset, spanStart + innerOffset + selected.length);
      return;
    }

    // 情况 2：用户把整个 <span style="...">...</span> 框选了
    const innerSpanMatch = selected.match(/^<span\s+style="([^"]+)"\s*>([\s\S]*)<\/span>$/i);
    if (innerSpanMatch) {
      const innerText = innerSpanMatch[2];
      const { out, innerOffset } = rebuildSpan(innerSpanMatch[1], innerText);
      const next = `${before}${out}${after}`;
      commitEditorText(editorTab, next, start + innerOffset, start + innerOffset + innerText.length);
      return;
    }

    // 情况 3：清除高亮时，若选中段内部嵌有背景高亮 <span>，也一并清理掉
    if (!value) {
      if (!selected) return;
      const cleaned = selected.replace(
        /<span\s+style="([^"]+)"\s*>([\s\S]*?)<\/span>/gi,
        (_, st: string, inner: string) => rebuildSpan(st, inner).out,
      );
      if (cleaned !== selected) {
        const next = `${before}${cleaned}${after}`;
        commitEditorText(editorTab, next, start, start + cleaned.length);
      }
      return;
    }

    // 情况 4：新建 <span>
    const inner = selected || placeholder;
    const { out, innerOffset } = rebuildSpan('', inner);
    const next = `${before}${out}${after}`;
    commitEditorText(editorTab, next, start + innerOffset, start + innerOffset + inner.length);
  }

  /** 段落级微信样式应用（对齐 / 首行缩进开关 / 段前段后距 / 行间距 / 字间距） */
  function applyParagraphStyle(prop: string, value: string, toggle = false) {
    const { text, start, end } = getActiveEditorContext(editorTab);
    let lineStart = text.lastIndexOf('\n', Math.max(0, start - 1));
    lineStart = lineStart === -1 ? 0 : lineStart + 1;
    let lineEnd = text.indexOf('\n', end);
    if (lineEnd === -1) lineEnd = text.length;

    const block = text.slice(lineStart, lineEnd);
    const propPrefix = `${prop.toLowerCase()}:`;
    const transformed = block
      .split('\n')
      .map((rawLine) => {
        if (!rawLine.trim()) return rawLine;
        const m = rawLine.trim().match(/^<p\s+style="([^"]+)"\s*>([\s\S]*)<\/p>$/i);
        if (m) {
          const allPairs = m[1]
            .split(';')
            .map((p) => p.trim())
            .filter(Boolean);
          const alreadyHas = allPairs.some((p) => p.toLowerCase().startsWith(propPrefix));
          const pairs = allPairs.filter((p) => !p.toLowerCase().startsWith(propPrefix));
          if (value && !(toggle && alreadyHas)) {
            pairs.push(`${prop}:${value}`);
          }
          return pairs.length > 0 ? `<p style="${pairs.join(';')}">${m[2]}</p>` : m[2];
        }
        return value ? `<p style="${prop}:${value}">${rawLine.trim()}</p>` : rawLine;
      })
      .join('\n');

    const next = `${text.slice(0, lineStart)}${transformed}${text.slice(lineEnd)}`;
    commitEditorText(editorTab, next, lineStart, lineStart + transformed.length);
  }

  /** 将当前行或选中多行转为无序/有序列表 */
  function applyListFormat(ordered: boolean) {
    const { text, start, end } = getActiveEditorContext(editorTab);
    let lineStart = text.lastIndexOf('\n', Math.max(0, start - 1));
    lineStart = lineStart === -1 ? 0 : lineStart + 1;
    let lineEnd = text.indexOf('\n', end);
    if (lineEnd === -1) lineEnd = text.length;

    const block = text.slice(lineStart, lineEnd);
    let seq = 1;
    const transformed = block
      .split('\n')
      .map((line) => {
        const clean = line.trim().replace(/^(?:\d+\.\s+|[-*+]\s+)/, '');
        if (!clean) return line;
        return ordered ? `${seq++}. ${clean}` : `- ${clean}`;
      })
      .join('\n');

    const next = `${text.slice(0, lineStart)}${transformed}${text.slice(lineEnd)}`;
    commitEditorText(editorTab, next, lineStart, lineStart + transformed.length);
  }

  /**
   * 精准在当前激活编辑框的光标位置插入块级元素（图片 / 语义容器）；
   * 若用户正选中了一段文字，直接将该段文字原地套用容器包裹，无需手动搬运！
   */
  function insertBlockAtCursor(
    tab: 'source' | 'markdown',
    buildBlock: (selectedText: string) => string,
  ) {
    const { text, start, end } = getActiveEditorContext(tab);
    const before = text.slice(0, start);
    const selected = text.slice(start, end);
    const after = text.slice(end);
    const body = buildBlock(selected);

    const lead = before.length === 0 ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const trail = after.length === 0 ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    const inserted = `${lead}${body}${trail}`;
    const next = `${before}${inserted}${after}`;
    const nextCursorPos = before.length + inserted.length;

    commitEditorText(tab, next, nextCursorPos, nextCursorPos);
  }

  function toggleAsset(id: string) {
    const cur = paiban.selectedAssetIds;
    if (cur.includes(id)) {
      setPaiban({ selectedAssetIds: cur.filter((x) => x !== id) });
    } else {
      setPaiban({ selectedAssetIds: [...cur, id] });
    }
  }

  function handleUploadImage(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    files.forEach((f) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (!dataUrl) return;
        const id = `up-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        setPaiban({
          uploadedAssets: [{ id, name: f.name, dataUrl }, ...paiban.uploadedAssets].slice(0, 24),
          selectedAssetIds: [...paiban.selectedAssetIds, id],
        });
      };
      reader.readAsDataURL(f);
    });
    e.target.value = '';
    toast(`已上传 ${files.length} 张本地图片并自动勾选`, 'success');
  }

  function batchInsertSelectedImagesToCursor() {
    if (selectedAssets.length === 0) {
      toast('请先勾选至少 1 张图片', 'warning');
      return;
    }
    const imgLines = selectedAssets.map((a) => {
      const cap = (paiban.assetCaptions[a.id] || a.name.replace(/\.\w+$/, '')).trim();
      return `![${cap}](asset://${a.id})`;
    });
    const block =
      insertAsGallery && selectedAssets.length >= 2
        ? `:::gallery[图集展示]\n${imgLines.join('\n')}\n:::`
        : imgLines.join('\n\n');

    insertBlockAtCursor(editorTab, () => block);
    setImageModalOpen(false);
    toast(`已在光标位置插入 ${selectedAssets.length} 张图片`, 'success');
  }

  async function importDocFromLibrary(file: LibFile) {
    try {
      const r = await api.readLibraryWord(file.folder, file.name);
      if (r.error || !r.text) throw new Error(r.error || '文档内容为空');
      pushUndoSnapshot(true);
      const cleanTitle = file.name.replace(/\.docx$/i, '');
      const top = recommendThemesForText(r.text)[0];
      autoAppliedSourceRef.current = r.text.trim();
      setPaiban({
        title: cleanTitle,
        sourceText: r.text,
        formattedMd: r.text,
        sourceLabel: `素材库 · ${file.folder}/${file.name}`,
        styleSource: 'theme',
        customOverride: null,
        ...(top ? { themeId: top.theme.id } : {}),
      });
      setEditorTab('source');
      setImportModalOpen(false);
      toast(`已导入「${cleanTitle}」，并推荐「${top?.theme.name || activeTheme.name}」主题`, 'success');
    } catch (e: any) {
      toast(e?.message || '读取素材库文档失败', 'danger');
    }
  }

  function importRawContent(title: string, content: string, sourceLabel: string) {
    pushUndoSnapshot(true);
    const top = recommendThemesForText(content)[0];
    autoAppliedSourceRef.current = content.trim();
    setPaiban({
      title: title || '未命名文章',
      sourceText: content,
      formattedMd: content,
      sourceLabel,
      styleSource: 'theme',
      customOverride: null,
      ...(top ? { themeId: top.theme.id } : {}),
    });
    setEditorTab('source');
    setImportModalOpen(false);
    toast(`已导入「${title || sourceLabel}」`, 'success');
  }

  function buildSelectedImagesPayload(rawText: string) {
    return selectedAssets
      .filter((a) => !rawText.includes(`asset://${a.id}`))
      .map((a) => ({
        id: a.id,
        name: a.name,
        caption: paiban.assetCaptions[a.id]?.trim() || undefined,
      }));
  }

  function ensureAllSelectedImagesPresent(md: string): string {
    let out = md.trim();
    for (const img of selectedAssets) {
      if (!out.includes(`asset://${img.id}`)) {
        const cap = (paiban.assetCaptions[img.id] || img.name.replace(/\.\w+$/, '')).trim();
        out += `\n\n![${cap}](asset://${img.id})`;
      }
    }
    return out;
  }

  function stopAndAcceptCurrent() {
    activeReqIdRef.current += 1;
    const partial = streamDraftRef.current
      .replace(/^\s*<!--\s*THEME:[\s\S]*?-->\s*/i, '')
      .trim();
    if (partial) {
      pushUndoSnapshot(true);
      setPaiban({ formattedMd: ensureAllSelectedImagesPresent(partial), generating: false });
      toast('已停止等待并采用当前已生成的排版结果', 'success');
    } else {
      setPaiban({ generating: false });
      toast('已取消本次 AI 排版', 'warning');
    }
    streamDraftRef.current = '';
    setStreamDraft('');
  }

  async function runAiPaiban(freeDesign = false) {
    const raw = (paiban.sourceText || paiban.formattedMd).trim();
    if (!raw) {
      toast('请先输入正文，或从「洗稿 / 创意 / 素材库」导入文稿', 'warning');
      return;
    }
    pushUndoSnapshot(true);
    const reqId = ++activeReqIdRef.current;
    streamDraftRef.current = '';
    setStreamDraft('');
    setGeneratingKind(freeDesign ? 'free' : 'format');
    setEditorTab('markdown');
    setPaiban({ generating: true });
    try {
      const res = await api.paibanFormat({
        content: raw,
        title: paiban.title.trim() || undefined,
        mode: paiban.mode,
        freeDesign,
        themeId: freeDesign ? undefined : activeTheme.id,
        themeName: freeDesign ? undefined : activeTheme.name,
        themeDesc: freeDesign ? undefined : activeTheme.description,
        themeLayout: freeDesign ? undefined : themeGuide.layoutType,
        themeGuide: freeDesign ? undefined : themeGuide.promptText,
        instruction: paiban.instruction.trim() || undefined,
        images: buildSelectedImagesPayload(raw),
      });
      if (activeReqIdRef.current !== reqId) return;
      if (res.error) throw new Error(res.error);
      const out = ensureAllSelectedImagesPresent(res.out || '');

      if (freeDesign) {
        const pickedBase =
          res.suggestedThemeId && WECHAT_THEMES.some((t) => t.id === res.suggestedThemeId)
            ? res.suggestedThemeId
            : paiban.themeId;
        const layoutVal =
          res.customLayout && ['standard', 'card', 'timeline', 'hero'].includes(res.customLayout)
            ? (res.customLayout as 'standard' | 'card' | 'timeline' | 'hero')
            : undefined;
        setPaiban({
          formattedMd: out,
          model: res.model || '',
          generating: false,
          themeId: pickedBase,
          customOverride: {
            accent: res.customAccent || undefined,
            layout: layoutVal,
            name: 'AI 自由设计',
          },
        });
        toast('AI 自由设计完成', 'success');
      } else {
        setPaiban({ formattedMd: out, model: res.model || '', generating: false });
        toast(`已按「${activeTheme.name}」完成排版`, 'success');
      }
    } catch (e: any) {
      if (activeReqIdRef.current !== reqId) return;
      setPaiban({ generating: false });
      toast(e?.message || 'AI 排版失败，请检查模型配置', 'danger');
    } finally {
      if (activeReqIdRef.current === reqId) {
        setPaiban({ generating: false });
        streamDraftRef.current = '';
        setStreamDraft('');
      }
    }
  }

  async function runAiOptimize() {
    const currentMd = (paiban.formattedMd || paiban.sourceText).trim();
    const hint = optimizeHint.trim();
    if (!currentMd) {
      toast('当前排版源码为空', 'warning');
      return;
    }
    if (!hint) {
      toast('请输入排版优化意见', 'warning');
      return;
    }
    pushUndoSnapshot(true);
    const reqId = ++activeReqIdRef.current;
    streamDraftRef.current = '';
    setStreamDraft('');
    setGeneratingKind('optimize');
    setPaiban({ generating: true });
    try {
      const res = await api.paibanOptimize({
        markdown: currentMd,
        hint,
        themeName: activeTheme.name,
        themeLayout: themeGuide.layoutType,
        themeGuide: themeGuide.promptText,
        images: buildSelectedImagesPayload(currentMd),
      });
      if (activeReqIdRef.current !== reqId) return;
      if (res.error) throw new Error(res.error);
      const out = ensureAllSelectedImagesPresent(res.out || '');
      setPaiban({ formattedMd: out, model: res.model || '', generating: false });
      setOptimizeHint('');
      toast('AI 排版优化完成', 'success');
    } catch (e: any) {
      if (activeReqIdRef.current !== reqId) return;
      setPaiban({ generating: false });
      toast(e?.message || 'AI 排版优化失败，请重试', 'danger');
    } finally {
      if (activeReqIdRef.current === reqId) {
        setPaiban({ generating: false });
        streamDraftRef.current = '';
        setStreamDraft('');
      }
    }
  }

  async function handleCopyWechat() {
    if (!activeMarkdown.trim()) {
      toast('当前还没有可复制的排版内容', 'warning');
      return;
    }
    const ok = await copyWechatRichHtml(rendered.html, rendered.plainText);
    if (ok) {
      toast('已复制公众号富文本，去微信公众号后台粘贴即可', 'success');
    } else {
      toast('剪贴板写入失败，可尝试「导出 HTML」后复制', 'warning');
    }
  }

  async function handleExportHtml() {
    if (!activeMarkdown.trim()) {
      toast('当前还没有可导出的排版内容', 'warning');
      return;
    }
    try {
      const title = paiban.title.trim() || '公众号排版成品';
      const fullHtml = buildStandaloneWechatHtml(title, rendered.html, activeTheme, paiban.darkPreview);
      const saved = await api.saveHtmlFile(`${title}-${activeTheme.name}.html`, fullHtml);
      if (saved) toast('独立 HTML 排版稿已保存', 'success');
    } catch (e: any) {
      toast(e?.message || '导出 HTML 失败', 'danger');
    }
  }

  async function handleArchiveHtml() {
    if (!activeMarkdown.trim()) {
      toast('当前还没有可归档的排版内容', 'warning');
      return;
    }
    setArchiving(true);
    try {
      const title = paiban.title.trim() || '公众号排版成品';
      const fullHtml = buildStandaloneWechatHtml(title, rendered.html, activeTheme, paiban.darkPreview);
      await exportHtmlToLib(`排版+${title}+${activeTheme.name}`, fullHtml);
      toast(`已归档至素材库 · 洗稿 / 排版+${title}+${activeTheme.name}.html`, 'success');
    } catch (e: any) {
      toast(e?.message || '请先在素材库设置本地目录', 'warning');
    } finally {
      setArchiving(false);
    }
  }

  function loadDemo() {
    pushUndoSnapshot(true);
    const top = recommendThemesForText(DEMO_ARTICLE)[0];
    autoAppliedSourceRef.current = DEMO_ARTICLE.trim();
    setPaiban({
      title: '为什么轻量化原生工具，正在成为创作者的新生产力底座？',
      sourceText: DEMO_ARTICLE,
      formattedMd: DEMO_ARTICLE,
      sourceLabel: '内置示例',
      styleSource: 'theme',
      customOverride: null,
      ...(top ? { themeId: top.theme.id } : {}),
    });
    setEditorTab('markdown');
    toast('已载入排版示例', 'success');
  }

  /** 微信公众号官方风格富文本编辑工具栏（带撤销/重做图标、B/I/U/S 开关切换、无色填充高亮、容器弹层智能防遮挡） */
  function renderWechatRichToolbar() {
    const toggleMenu = (
      m: Exclude<ToolbarMenu, null>,
      e: React.MouseEvent<HTMLButtonElement>,
      popWidth: number,
    ) => {
      if (openMenu === m) {
        setOpenMenu(null);
        return;
      }
      const tb = toolbarRef.current;
      if (tb) {
        const tbRect = tb.getBoundingClientRect();
        const btnRect = e.currentTarget.getBoundingClientRect();
        const actualPopW = Math.min(popWidth, tbRect.width);
        const rawLeft = btnRect.left - tbRect.left;
        const clamped = Math.max(0, Math.min(rawLeft, tbRect.width - actualPopW));
        setPopoverLeft(clamped);
      } else {
        setPopoverLeft(0);
      }
      setOpenMenu(m);
    };

    return (
      <div
        ref={toolbarRef}
        className="paiban-wx-toolbar"
        role="toolbar"
        aria-label="公众号富文本编辑工具栏"
      >
        {/* 撤销（后退） & 重做（前进） */}
        <button
          type="button"
          className="wx-tb-btn"
          disabled={paiban.generating || undoCount === 0}
          title="撤销上一步 (Cmd+Z)"
          onMouseDown={(e) => e.preventDefault()}
          onClick={performUndo}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.65">
            <path d="M5.5 4.5 2.5 7.2 5.5 9.9" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M3 7.2h6.2a3.3 3.3 0 1 1 0 6.6H7.2" strokeLinecap="round" />
          </svg>
        </button>
        <button
          type="button"
          className="wx-tb-btn"
          disabled={paiban.generating || redoCount === 0}
          title="重做下一步 (Cmd+Shift+Z)"
          onMouseDown={(e) => e.preventDefault()}
          onClick={performRedo}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.65">
            <path d="M10.5 4.5 13.5 7.2 10.5 9.9" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M13 7.2H6.8a3.3 3.3 0 1 0 0 6.6h2" strokeLinecap="round" />
          </svg>
        </button>

        <span className="wx-tb-sep" />

        {/* 字号（有选区时定向调整选中文字；无选区时切换全文默认字号） */}
        <button
          type="button"
          className={`wx-tb-btn text-btn ${openMenu === 'fontSize' ? 'open' : ''}`}
          disabled={paiban.generating}
          title="调整选中文字字号（未选中时调整全文字号）"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => toggleMenu('fontSize', e, 112)}
        >
          <span>{paiban.fontSize}px</span>
          <i className="wx-caret">▾</i>
        </button>

        {/* 字体（有选区时定向调整选中文字；无选区时切换全文默认字体） */}
        <button
          type="button"
          className={`wx-tb-btn text-btn ${openMenu === 'fontFamily' ? 'open' : ''}`}
          disabled={paiban.generating}
          title="调整选中文字字体（未选中时调整全文默认字体）"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => toggleMenu('fontFamily', e, 118)}
        >
          <span>
            {paiban.fontFamily === 'serif'
              ? '宋体'
              : paiban.fontFamily === 'kaiti'
                ? '楷体'
                : paiban.fontFamily === 'rounded'
                  ? '圆体'
                  : '字体'}
          </span>
          <i className="wx-caret">▾</i>
        </button>

        <span className="wx-tb-sep" />

        {/* B / I / U / S（点击一次应用，再点一次取消） */}
        <button
          type="button"
          className="wx-tb-btn"
          disabled={paiban.generating}
          title="加粗 / 取消加粗"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => toggleInlineFormat('**', '**', '加粗文字')}
        >
          <strong style={{ fontWeight: 800 }}>B</strong>
        </button>
        <button
          type="button"
          className="wx-tb-btn"
          disabled={paiban.generating}
          title="斜体 / 取消斜体"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => toggleInlineFormat('*', '*', '斜体文字')}
        >
          <em style={{ fontFamily: 'Georgia, serif', fontStyle: 'italic' }}>I</em>
        </button>
        <button
          type="button"
          className="wx-tb-btn"
          disabled={paiban.generating}
          title="下划线 / 取消下划线"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => toggleInlineFormat('<u>', '</u>', '下划线文字')}
        >
          <span style={{ textDecoration: 'underline', textUnderlineOffset: 2 }}>U</span>
        </button>
        <button
          type="button"
          className="wx-tb-btn"
          disabled={paiban.generating}
          title="删除线 / 取消删除线"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => toggleInlineFormat('~~', '~~', '删除文字')}
        >
          <span style={{ textDecoration: 'line-through' }}>S</span>
        </button>

        {/* 文字颜色 A */}
        <button
          type="button"
          className={`wx-tb-btn ${openMenu === 'textColor' ? 'open' : ''}`}
          disabled={paiban.generating}
          title="文字颜色"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => toggleMenu('textColor', e, 196)}
        >
          <span className="wx-color-a">A</span>
          <i className="wx-caret">▾</i>
        </button>

        {/* 文字背景高亮 ab */}
        <button
          type="button"
          className={`wx-tb-btn ${openMenu === 'bgColor' ? 'open' : ''}`}
          disabled={paiban.generating}
          title="文字背景高亮 / 清除高亮"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => toggleMenu('bgColor', e, 196)}
        >
          <span className="wx-bg-ab">ab</span>
          <i className="wx-caret">▾</i>
        </button>

        <span className="wx-tb-sep" />

        {/* 对齐方式 */}
        <button
          type="button"
          className={`wx-tb-btn ${openMenu === 'align' ? 'open' : ''}`}
          disabled={paiban.generating}
          title="段落对齐方式"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => toggleMenu('align', e, 114)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M2 3.5h12M2 7h9M2 10.5h12M2 14h8" strokeLinecap="round" />
          </svg>
          <i className="wx-caret">▾</i>
        </button>

        {/* 首行缩进（开关切换） */}
        <button
          type="button"
          className="wx-tb-btn"
          disabled={paiban.generating}
          title="段首缩进两字符 / 取消缩进"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => applyParagraphStyle('text-indent', '2em', true)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M2 3.5h12M6 7h8M6 10.5h8M2 14h12M2 7l2.5 1.8L2 10.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        {/* 段前/段后距 */}
        <button
          type="button"
          className={`wx-tb-btn ${openMenu === 'paraGap' ? 'open' : ''}`}
          disabled={paiban.generating}
          title="段前 / 段后距"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => toggleMenu('paraGap', e, 118)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M8 2v3M6.5 3.5 8 2l1.5 1.5M2 7.5h12M2 10.5h12M8 14v-2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <i className="wx-caret">▾</i>
        </button>

        {/* 行间距 */}
        <button
          type="button"
          className={`wx-tb-btn ${openMenu === 'lineHeight' ? 'open' : ''}`}
          disabled={paiban.generating}
          title="行间距"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => toggleMenu('lineHeight', e, 114)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M6.5 4h7.5M6.5 8h7.5M6.5 12h7.5M3.5 3v10M2 4.5 3.5 3 5 4.5M2 11.5 3.5 13 5 11.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <i className="wx-caret">▾</i>
        </button>

        {/* 字间距 */}
        <button
          type="button"
          className={`wx-tb-btn ${openMenu === 'letterSpacing' ? 'open' : ''}`}
          disabled={paiban.generating}
          title="字间距"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => toggleMenu('letterSpacing', e, 118)}
        >
          <span style={{ fontSize: 11.5, fontWeight: 600, letterSpacing: 0.5 }}>|A|</span>
          <i className="wx-caret">▾</i>
        </button>

        {/* 列表 */}
        <button
          type="button"
          className={`wx-tb-btn ${openMenu === 'list' ? 'open' : ''}`}
          disabled={paiban.generating}
          title="有序 / 无序列表"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => toggleMenu('list', e, 116)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="2.5" cy="4" r="1" fill="currentColor" stroke="none" />
            <circle cx="2.5" cy="8" r="1" fill="currentColor" stroke="none" />
            <circle cx="2.5" cy="12" r="1" fill="currentColor" stroke="none" />
            <path d="M5.5 4h8.5M5.5 8h8.5M5.5 12h8.5" strokeLinecap="round" />
          </svg>
          <i className="wx-caret">▾</i>
        </button>

        <span className="wx-tb-sep" />

        {/* 语义容器组件图标按钮：点击在工具栏正上方安全宽度内弹出，永不被左右遮挡 */}
        <button
          type="button"
          className={`wx-tb-btn container-btn ${openMenu === 'container' ? 'open' : ''}`}
          disabled={paiban.generating}
          title="插入或将选中文字套用为微信语义容器"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => toggleMenu('container', e, 360)}
        >
          <Icon name="layers" className="ic" size={13} />
          <span>容器</span>
          <i className="wx-caret">▾</i>
        </button>

        {/* ========== 所有下拉弹层统一锚定在工具栏宽度内，动态 clamp left，100% 零遮挡 ========== */}
        {openMenu === 'fontSize' && (
          <div
            className="wx-popover wx-list-pop"
            style={{ left: popoverLeft }}
            onMouseDown={(e) => e.preventDefault()}
          >
            {INLINE_FONT_SIZES.map((sz) => {
              const num = parseInt(sz, 10);
              return (
                <button
                  key={sz}
                  type="button"
                  className="wx-pop-row"
                  onClick={() => {
                    const { start, end } = getActiveEditorContext(editorTab);
                    if (end > start) {
                      applyInlineSpanStyle('font-size', sz, undefined, '字号文字');
                    } else if (num === 15 || num === 16 || num === 17) {
                      setPaiban({ fontSize: num as FontSizePreset });
                    } else {
                      applyInlineSpanStyle('font-size', sz, undefined, '字号文字');
                    }
                    setOpenMenu(null);
                  }}
                >
                  <span style={{ fontSize: sz }}>{sz}</span>
                </button>
              );
            })}
          </div>
        )}

        {openMenu === 'fontFamily' && (
          <div
            className="wx-popover wx-list-pop"
            style={{ left: popoverLeft }}
            onMouseDown={(e) => e.preventDefault()}
          >
            {INLINE_FONT_FAMILIES.map((ff) => (
              <button
                key={ff.id}
                type="button"
                className={`wx-pop-row ${paiban.fontFamily === ff.id ? 'active' : ''}`}
                style={{ fontFamily: FONT_STACKS[ff.id] }}
                onClick={() => {
                  const { start, end } = getActiveEditorContext(editorTab);
                  if (end > start) {
                    applyInlineSpanStyle(
                      'font-family',
                      ff.id === 'default' ? '' : FONT_STACKS[ff.id].replace(/"/g, "'"),
                      undefined,
                      ff.label,
                    );
                  } else {
                    setPaiban({ fontFamily: ff.id });
                  }
                  setOpenMenu(null);
                }}
              >
                {ff.label}
              </button>
            ))}
          </div>
        )}

        {openMenu === 'textColor' && (
          <div
            className="wx-popover wx-color-pop"
            style={{ left: popoverLeft }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <div className="wx-pop-title">文字颜色</div>
            <div className="wx-swatch-grid">
              <button
                type="button"
                className="wx-swatch-btn none-swatch"
                title="恢复默认文字颜色"
                onClick={() => {
                  applyInlineSpanStyle('color', '');
                  setOpenMenu(null);
                }}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <rect x="2" y="2" width="12" height="12" rx="2" stroke="currentColor" strokeWidth="1.3" />
                  <path d="M2.5 13.5 13.5 2.5" stroke="#ef4444" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </button>
              {TEXT_COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  className="wx-swatch-btn"
                  title={c.name}
                  style={{ background: c.value }}
                  onClick={() => {
                    applyInlineSpanStyle('color', c.value, undefined, '彩色文字');
                    setOpenMenu(null);
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {openMenu === 'bgColor' && (
          <div
            className="wx-popover wx-color-pop"
            style={{ left: popoverLeft }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <div className="wx-pop-title">文字背景高亮</div>
            <div className="wx-swatch-grid">
              {/* 无颜色填充图标（清除背景高亮） */}
              <button
                type="button"
                className="wx-swatch-btn none-swatch"
                title="无颜色填充（清除背景高亮）"
                onClick={() => {
                  applyInlineSpanStyle('background-color', '', { padding: '', 'border-radius': '' });
                  setOpenMenu(null);
                }}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <rect x="2" y="2" width="12" height="12" rx="2" stroke="currentColor" strokeWidth="1.3" />
                  <path d="M2.5 13.5 13.5 2.5" stroke="#ef4444" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </button>
              {BG_HIGHLIGHTS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  className="wx-swatch-btn light-swatch"
                  title={c.name}
                  style={{ background: c.value }}
                  onClick={() => {
                    applyInlineSpanStyle(
                      'background-color',
                      c.value,
                      { padding: '1px 4px', 'border-radius': '3px' },
                      '高亮文字',
                    );
                    setOpenMenu(null);
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {openMenu === 'align' && (
          <div
            className="wx-popover wx-list-pop"
            style={{ left: popoverLeft }}
            onMouseDown={(e) => e.preventDefault()}
          >
            {[
              ['left', '左对齐'],
              ['center', '居中对齐'],
              ['right', '右对齐'],
              ['justify', '两端对齐'],
            ].map(([val, label]) => (
              <button
                key={val}
                type="button"
                className="wx-pop-row"
                onClick={() => {
                  applyParagraphStyle('text-align', val);
                  setOpenMenu(null);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {openMenu === 'paraGap' && (
          <div
            className="wx-popover wx-list-pop"
            style={{ left: popoverLeft }}
            onMouseDown={(e) => e.preventDefault()}
          >
            {[
              ['margin-top', '0px', '段前 0px'],
              ['margin-top', '12px', '段前 12px'],
              ['margin-top', '24px', '段前 24px'],
              ['margin-bottom', '8px', '段后 8px'],
              ['margin-bottom', '18px', '段后 18px'],
              ['margin-bottom', '28px', '段后 28px'],
            ].map(([prop, val, label]) => (
              <button
                key={`${prop}-${val}`}
                type="button"
                className="wx-pop-row"
                onClick={() => {
                  applyParagraphStyle(prop, val);
                  setOpenMenu(null);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {openMenu === 'lineHeight' && (
          <div
            className="wx-popover wx-list-pop"
            style={{ left: popoverLeft }}
            onMouseDown={(e) => e.preventDefault()}
          >
            {['1.5', '1.75', '2.0', '2.25'].map((lh) => (
              <button
                key={lh}
                type="button"
                className="wx-pop-row"
                onClick={() => {
                  applyParagraphStyle('line-height', lh);
                  setOpenMenu(null);
                }}
              >
                行距 {lh}
              </button>
            ))}
          </div>
        )}

        {openMenu === 'letterSpacing' && (
          <div
            className="wx-popover wx-list-pop"
            style={{ left: popoverLeft }}
            onMouseDown={(e) => e.preventDefault()}
          >
            {[
              ['0px', '默认字距'],
              ['0.5px', '0.5px 微宽'],
              ['1px', '1px 舒适'],
              ['2px', '2px 宽松'],
            ].map(([val, label]) => (
              <button
                key={val}
                type="button"
                className="wx-pop-row"
                onClick={() => {
                  applyParagraphStyle('letter-spacing', val);
                  setOpenMenu(null);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {openMenu === 'list' && (
          <div
            className="wx-popover wx-list-pop"
            style={{ left: popoverLeft }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <button
              type="button"
              className="wx-pop-row"
              onClick={() => {
                applyListFormat(false);
                setOpenMenu(null);
              }}
            >
              • 无序列表
            </button>
            <button
              type="button"
              className="wx-pop-row"
              onClick={() => {
                applyListFormat(true);
                setOpenMenu(null);
              }}
            >
              1. 有序列表
            </button>
          </div>
        )}

        {openMenu === 'container' && (
          <div
            className="wx-popover wx-container-pop"
            style={{ left: popoverLeft }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <div className="wx-pop-title">选择语义容器（选中文字可直接套用）</div>
            <div className="wx-container-grid">
              {CONTAINER_SNIPPETS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="wx-container-item"
                  onClick={() => {
                    insertBlockAtCursor(editorTab, s.build);
                    setOpenMenu(null);
                  }}
                >
                  <strong>{s.label}</strong>
                  <span>{s.desc}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="paiban-page">
      {/* 顶部全局工作条 */}
      <div className="paiban-topbar">
        <div className="paiban-topbar-left">
          <Button
            size="sm"
            variant="bordered"
            className="topic-outline-button"
            onPress={() => setImportModalOpen(true)}
          >
            <Icon name="upload" className="ic" size={14} /> 导入洗稿 / 创意 / 素材库
          </Button>
          {xigaoOut && (
            <Button
              size="sm"
              variant="flat"
              color="primary"
              onPress={() => importRawContent('最新洗稿文案', xigaoOut, '来自洗稿模块')}
            >
              <Icon name="pen" className="ic" size={14} /> 导入最新洗稿
            </Button>
          )}
          <Button size="sm" variant="light" onPress={loadDemo}>
            <Icon name="spark" className="ic" size={14} /> 载入示例
          </Button>
          {paiban.sourceLabel && <span className="paiban-source-pill">{paiban.sourceLabel}</span>}
        </div>

        <div className="paiban-topbar-right">
          <Button
            size="sm"
            variant="bordered"
            className="topic-outline-button"
            isDisabled={!activeMarkdown.trim() || archiving}
            isLoading={archiving}
            onPress={() => void handleArchiveHtml()}
          >
            <Icon name="archive" className="ic" size={14} /> 归档素材库
          </Button>
          <Button
            size="sm"
            variant="bordered"
            className="topic-outline-button"
            isDisabled={!activeMarkdown.trim()}
            onPress={() => void handleExportHtml()}
          >
            <Icon name="download" className="ic" size={14} /> 导出 HTML
          </Button>
          <Button
            size="sm"
            color="primary"
            isDisabled={!activeMarkdown.trim()}
            onPress={() => void handleCopyWechat()}
          >
            <Icon name="copy" className="ic" size={14} /> 复制到公众号
          </Button>
        </div>
      </div>

      {/* 左右严格等高加高双大卡布局 */}
      <div className="paiban-grid">
        {/* 左卡：正文与 AI 智能排版 */}
        <div className="panel paiban-equal-panel">
          <div className="panel-head paiban-panel-head">
            <h3>
              <Icon name="layout" className="ic" size={17} /> <span>正文与 AI 智能排版</span>
            </h3>
            <div className="paiban-head-actions">
              <Button
                size="sm"
                variant="bordered"
                className="topic-outline-button"
                isDisabled={paiban.generating}
                onPress={() => {
                  void loadLibrary();
                  setImageModalOpen(true);
                }}
              >
                <Icon name="image" className="ic" size={14} /> 插入图片
                {selectedAssets.length > 0 && (
                  <span className="paiban-inline-badge">{selectedAssets.length}</span>
                )}
              </Button>
              <div className="paiban-mini-tabs">
                <button
                  type="button"
                  className={editorTab === 'source' ? 'active' : ''}
                  onClick={() => setEditorTab('source')}
                >
                  原始文稿
                </button>
                <button
                  type="button"
                  className={editorTab === 'markdown' ? 'active' : ''}
                  onClick={() => setEditorTab('markdown')}
                >
                  排版源码
                </button>
              </div>
            </div>
          </div>

          <div className="panel-body paiban-left-body">
            <Input
              size="sm"
              aria-label="文章标题"
              value={paiban.title}
              onValueChange={(v) => setPaiban({ title: v })}
              placeholder="输入文章标题（导出文件名与主标题参考）"
            />

            {editorTab === 'source' ? (
              <>
                <textarea
                  ref={sourceTextareaRef}
                  className="paiban-editor-textarea"
                  aria-label="待排版原始文稿"
                  readOnly={paiban.generating}
                  value={paiban.sourceText}
                  onChange={(ev) => {
                    pushUndoSnapshot(false);
                    const v = ev.target.value;
                    rememberCursor('source', ev.target);
                    setPaiban({
                      sourceText: v,
                      formattedMd:
                        !paiban.formattedMd || paiban.formattedMd === paiban.sourceText ? v : paiban.formattedMd,
                    });
                  }}
                  onSelect={(ev) => rememberCursor('source', ev.currentTarget)}
                  onMouseUp={(ev) => rememberCursor('source', ev.currentTarget)}
                  onKeyUp={(ev) => rememberCursor('source', ev.currentTarget)}
                  onClick={(ev) => rememberCursor('source', ev.currentTarget)}
                  onBlur={(ev) => rememberCursor('source', ev.currentTarget)}
                  placeholder="粘贴公众号 / 自媒体正文，或点左上角导入文稿；可在光标处点「插入图片」批量插入素材库或本地图片…"
                />

                {/* 风格选择模块：右上角仅「选择更多」；下方 2×2 网格（第一排2推荐，第二排第1推荐+第2 AI自由设计） */}
                <div className="paiban-style-picker">
                  <div className="paiban-style-head">
                    <span className="paiban-style-title">
                      <Icon name="spark" className="ic" size={13} /> 排版风格
                    </span>
                    <button
                      type="button"
                      className="paiban-style-action-btn"
                      disabled={paiban.generating}
                      onClick={() => setGalleryModalOpen(true)}
                    >
                      <Icon name="layers" className="ic" size={12} /> 选择更多
                    </button>
                  </div>
                  <div className="paiban-style-grid">
                    {styleGridThemes.map((rec) => {
                      const isActive = paiban.styleSource === 'theme' && rec.theme.id === paiban.themeId;
                      return (
                        <button
                          key={rec.theme.id}
                          type="button"
                          className={`paiban-style-card ${isActive ? 'active' : ''}`}
                          title={`${rec.theme.name}：${rec.reason}`}
                          disabled={paiban.generating}
                          onClick={() => selectTheme(rec.theme.id)}
                        >
                          <div className="paiban-style-card-top">
                            <i style={{ background: rec.theme.colors.accent }} />
                            <span>{rec.theme.name}</span>
                          </div>
                          <em>{rec.reason}</em>
                        </button>
                      );
                    })}
                    {/* 第二排第 2 个：AI 自由设计 */}
                    <button
                      type="button"
                      className={`paiban-style-card free-card ${paiban.styleSource === 'free' ? 'active' : ''}`}
                      disabled={paiban.generating}
                      onClick={selectFreeDesignStyle}
                      title="不套用固定模板，由 AI 自主搭配配色、版式骨架与克制的语义容器"
                    >
                      <div className="paiban-style-card-top">
                        <Icon name="wand" className="ic" size={13} />
                        <span>AI 自由设计</span>
                      </div>
                      <em>自主组合版式与配色</em>
                    </button>
                  </div>
                </div>

                {/* 原始文稿底部操作区：原稿保真/轻润色 + AI 智能排版 */}
                <div className="paiban-ai-bar">
                  <div className="paiban-ai-row">
                    <div className="paiban-mode-switch" role="group" aria-label="排版模式">
                      <button
                        type="button"
                        className={paiban.mode === 'preserve' ? 'active' : ''}
                        onClick={() => setPaiban({ mode: 'preserve' })}
                      >
                        原稿保真
                      </button>
                      <button
                        type="button"
                        className={paiban.mode === 'polish' ? 'active' : ''}
                        onClick={() => setPaiban({ mode: 'polish' })}
                      >
                        轻润色节奏
                      </button>
                    </div>
                    <Input
                      size="sm"
                      aria-label="额外排版要求"
                      value={paiban.instruction}
                      onValueChange={(v) => setPaiban({ instruction: v })}
                      placeholder="可选补充要求，如：只把小提醒做成警告卡片…"
                      style={{ flex: 1 }}
                    />
                  </div>
                  <div className="paiban-ai-actions">
                    <span className="paiban-selected-style-hint">
                      {paiban.styleSource === 'free' ? (
                        <>
                          <Icon name="wand" className="ic" size={12} /> 当前风格：<b>AI 自由设计</b>
                        </>
                      ) : (
                        <>
                          <i style={{ background: activeTheme.colors.accent }} /> 当前风格：<b>{activeTheme.name}</b>
                        </>
                      )}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {paiban.generating && (
                        <Button size="sm" variant="flat" color="warning" onPress={stopAndAcceptCurrent}>
                          停止并采用
                        </Button>
                      )}
                      <Button
                        color="primary"
                        size="sm"
                        isLoading={paiban.generating && (generatingKind === 'format' || generatingKind === 'free')}
                        isDisabled={paiban.generating || !(paiban.sourceText || paiban.formattedMd).trim()}
                        onPress={() => void runAiPaiban(paiban.styleSource === 'free')}
                      >
                        <Icon name="spark" className="ic" size={14} /> AI 智能排版
                      </Button>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <>
                <textarea
                  ref={mdTextareaRef}
                  className="paiban-editor-textarea"
                  aria-label="公众号排版 Markdown 源码"
                  readOnly={paiban.generating}
                  value={paiban.generating ? streamDraft || paiban.formattedMd : paiban.formattedMd}
                  onChange={(ev) => {
                    pushUndoSnapshot(false);
                    rememberCursor('markdown', ev.target);
                    setPaiban({ formattedMd: ev.target.value });
                  }}
                  onSelect={(ev) => rememberCursor('markdown', ev.currentTarget)}
                  onMouseUp={(ev) => rememberCursor('markdown', ev.currentTarget)}
                  onKeyUp={(ev) => rememberCursor('markdown', ev.currentTarget)}
                  onClick={(ev) => rememberCursor('markdown', ev.currentTarget)}
                  onBlur={(ev) => rememberCursor('markdown', ev.currentTarget)}
                  placeholder="AI 排版结果将流式写入此处；选中文字后可使用下方微信风格编辑工具栏定向调样式或套用语义容器…"
                />

                {/* 微信公众号官方风格富文本编辑工具栏 + 语义容器弹出图标 */}
                {renderWechatRichToolbar()}

                {/* 排版源码底部操作区：定向 AI 优化 */}
                <div className="paiban-ai-bar">
                  <div className="paiban-ai-row">
                    <Input
                      size="sm"
                      aria-label="排版优化意见"
                      value={optimizeHint}
                      onValueChange={setOptimizeHint}
                      isDisabled={paiban.generating}
                      placeholder="输入优化意见，例：把底下的小提醒改成警告卡片、其他保持普通段落…"
                      style={{ flex: 1 }}
                      onKeyDown={(ev) => {
                        if (ev.key === 'Enter' && !paiban.generating && optimizeHint.trim()) {
                          void runAiOptimize();
                        }
                      }}
                    />
                  </div>
                  <div className="paiban-ai-actions">
                    <Button
                      size="sm"
                      variant="bordered"
                      className="topic-outline-button"
                      isDisabled={paiban.generating || !(paiban.sourceText || paiban.formattedMd).trim()}
                      onPress={() => void runAiPaiban(paiban.styleSource === 'free')}
                    >
                      <Icon name="refresh" className="ic" size={13} /> 按当前风格重排
                    </Button>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {paiban.generating && (
                        <Button size="sm" variant="flat" color="warning" onPress={stopAndAcceptCurrent}>
                          停止并采用
                        </Button>
                      )}
                      <Button
                        color="primary"
                        size="sm"
                        isLoading={paiban.generating && generatingKind === 'optimize'}
                        isDisabled={
                          paiban.generating ||
                          !optimizeHint.trim() ||
                          !(paiban.formattedMd || paiban.sourceText).trim()
                        }
                        onPress={() => void runAiOptimize()}
                      >
                        <Icon name="wand" className="ic" size={14} /> AI 优化排版
                      </Button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* 右卡：微信公众号实时预览（与左卡严格等高） */}
        <div className="panel paiban-equal-panel paiban-preview-panel">
          <div className="panel-head paiban-panel-head">
            <h3>
              <Icon name="eye" className="ic" size={17} /> <span>公众号实时预览</span>
              <span className="paiban-theme-active-chip">
                <i style={{ background: activeTheme.colors.accent }} />
                {paiban.styleSource === 'free' && !paiban.customOverride ? 'AI 自由设计' : activeTheme.name}
              </span>
            </h3>
            <div className="paiban-head-actions">
              <Button
                size="sm"
                variant="bordered"
                className="topic-outline-button"
                onPress={() => setGalleryModalOpen(true)}
              >
                <Icon name="layers" className="ic" size={14} /> 切换主题
              </Button>
            </div>
          </div>

          <div className="paiban-theme-strip-wrap">
            <div className="paiban-controls-row">
              <div className="spacer" />
              <div className="paiban-ctrl-group">
                <button
                  type="button"
                  className={paiban.previewDevice === 'mobile' ? 'active' : ''}
                  onClick={() => setPaiban({ previewDevice: 'mobile' })}
                >
                  <Icon name="smartphone" className="ic" size={13} /> 手机
                </button>
                <button
                  type="button"
                  className={paiban.previewDevice === 'desktop' ? 'active' : ''}
                  onClick={() => setPaiban({ previewDevice: 'desktop' })}
                >
                  <Icon name="monitor" className="ic" size={13} /> 宽屏
                </button>
                <button
                  type="button"
                  className={paiban.darkPreview ? 'active' : ''}
                  onClick={() => setPaiban({ darkPreview: !paiban.darkPreview })}
                >
                  <Icon name={paiban.darkPreview ? 'moon' : 'sun'} className="ic" size={13} /> 暗夜
                </button>
              </div>
            </div>
          </div>

          {paiban.generating && (
            <div className="paiban-streaming-bar">
              <Spinner size="sm" color="primary" />
              <span>
                {generatingKind === 'optimize'
                  ? 'AI 正在按意见优化排版…'
                  : generatingKind === 'free'
                    ? 'AI 正在自由组合版式与配色…'
                    : `AI 正在按「${activeTheme.name}」排版…`}
              </span>
              <button type="button" className="paiban-link-btn" onClick={stopAndAcceptCurrent}>
                停止并采用
              </button>
            </div>
          )}

          {/* 结构性固定顶栏 + 正文独立滚轮滚动预览画布 */}
          <div className={`paiban-stage ${paiban.darkPreview ? 'is-dark' : ''}`}>
            {activeMarkdown.trim() ? (
              <div className={`paiban-canvas-shell ${paiban.previewDevice}`}>
                {paiban.previewDevice === 'mobile' && (
                  <div className={`paiban-phone-bar ${paiban.darkPreview ? 'is-dark' : ''}`}>
                    <span>9:41</span>
                    <strong>微信公众号预览</strong>
                    <span>•••</span>
                  </div>
                )}
                <div
                  className="paiban-canvas-body"
                  style={{
                    background: paiban.darkPreview ? '#19191c' : activeTheme.colors.background || '#ffffff',
                  }}
                  dangerouslySetInnerHTML={{ __html: rendered.html }}
                />
              </div>
            ) : (
              <div className="paiban-empty-stage">
                <Icon name="layout" className="ic" size={38} />
                <h4>新媒体公众号排版</h4>
                <p>
                  导入「洗稿 / 创意 / 素材库」文稿，选择契合推荐主题或「AI 自由设计」一键排版，复制即贴进公众号后台。
                </p>
                <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                  <Button size="sm" color="primary" onPress={() => setImportModalOpen(true)}>
                    导入文稿
                  </Button>
                  <Button
                    size="sm"
                    variant="bordered"
                    className="topic-outline-button"
                    onPress={loadDemo}
                  >
                    载入示例
                  </Button>
                </div>
              </div>
            )}
          </div>

          <div className="paiban-preview-footer">
            <span>
              当前样式：<b>{activeTheme.name}</b>
            </span>
            <span className="paiban-stats">
              {rendered.wordCount} 字 · {rendered.imageCount} 图
              {rendered.footnoteCount > 0 ? ` · ${rendered.footnoteCount} 外链脚注` : ''}
            </span>
          </div>
        </div>
      </div>

      {/* 插入图片弹窗（仅素材库 + 本地上传，支持多选批量插入到光标位置） */}
      <Modal isOpen={imageModalOpen} onOpenChange={setImageModalOpen} size="3xl" scrollBehavior="inside">
        <ModalContent>
          {(onClose) => (
            <>
              <ModalHeader style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span>插入配图（素材库 / 本地上传）</span>
                {selectedAssets.length > 0 && (
                  <span className="paiban-count-badge">已选 {selectedAssets.length} 张</span>
                )}
              </ModalHeader>
              <ModalBody style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <div className="paiban-mini-tabs">
                    {(
                      [
                        ['all', '全部'],
                        ['library', '素材库'],
                        ['upload', '本地上传'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={assetFilter === key ? 'active' : ''}
                        onClick={() => setAssetFilter(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <label className="paiban-upload-chip">
                    <Icon name="plus" className="ic" size={13} /> 上传本地图片（可多选）
                    <input type="file" accept="image/*" multiple onChange={handleUploadImage} hidden />
                  </label>
                  <div className="spacer" />
                  {selectedAssets.length > 0 && (
                    <Button
                      size="sm"
                      variant="light"
                      onPress={() => setPaiban({ selectedAssetIds: [] })}
                    >
                      清空勾选
                    </Button>
                  )}
                </div>

                {filteredAssets.length === 0 ? (
                  <div className="paiban-asset-empty">
                    <span>暂无图片素材，可点击上方「上传本地图片」，或在本地素材库的「图片」文件夹存入图片后刷新。</span>
                  </div>
                ) : (
                  <div className="paiban-asset-grid modal-grid">
                    {filteredAssets.map((asset) => {
                      const order = paiban.selectedAssetIds.indexOf(asset.id);
                      const checked = order >= 0;
                      return (
                        <div
                          key={asset.id}
                          className={`paiban-asset-card ${checked ? 'checked' : ''}`}
                          onClick={() => toggleAsset(asset.id)}
                        >
                          <div className="paiban-asset-thumb">
                            {asset.src ? (
                              <img src={asset.src} alt={asset.name} />
                            ) : (
                              <div className="paiban-asset-loading">
                                <Spinner size="sm" />
                              </div>
                            )}
                            <span className={`paiban-asset-check ${checked ? 'on' : ''}`}>
                              {checked ? order + 1 : ''}
                            </span>
                            <span className="paiban-asset-tag">
                              {asset.source === 'upload' ? '本地' : '素材库'}
                            </span>
                          </div>
                          <div className="paiban-asset-meta">
                            <span className="paiban-asset-name" title={asset.name}>
                              {asset.name}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {selectedAssets.length > 0 && (
                  <div className="paiban-selected-captions">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {selectedAssets.map((asset, idx) => (
                        <div key={asset.id} className="paiban-caption-row">
                          <span className="paiban-caption-idx">{idx + 1}</span>
                          <span className="paiban-caption-file" title={asset.name}>
                            {asset.name}
                          </span>
                          <Input
                            size="sm"
                            aria-label={`图片 ${asset.name} 图注`}
                            value={paiban.assetCaptions[asset.id] || ''}
                            onValueChange={(v) =>
                              setPaiban({
                                assetCaptions: { ...paiban.assetCaptions, [asset.id]: v },
                              })
                            }
                            placeholder="可选图注或 AI 自动配图落位说明…"
                            style={{ flex: 1 }}
                          />
                        </div>
                      ))}
                    </div>
                    {selectedAssets.length >= 2 && (
                      <div style={{ marginTop: 10 }}>
                        <Checkbox size="sm" isSelected={insertAsGallery} onValueChange={setInsertAsGallery}>
                          多图合并为「横向滑动图集画廊」插入
                        </Checkbox>
                      </div>
                    )}
                  </div>
                )}
              </ModalBody>
              <ModalFooter>
                <Button variant="light" onPress={onClose}>
                  取消
                </Button>
                <Button
                  variant="bordered"
                  className="topic-outline-button"
                  isDisabled={selectedAssets.length === 0}
                  onPress={() => {
                    onClose();
                    toast(`已保留 ${selectedAssets.length} 张配图，AI 智能排版时将自动匹配段落插入`, 'success');
                  }}
                >
                  交由 AI 自动落位 ({selectedAssets.length})
                </Button>
                <Button
                  color="primary"
                  isDisabled={selectedAssets.length === 0}
                  onPress={batchInsertSelectedImagesToCursor}
                >
                  批量插入到光标处 ({selectedAssets.length})
                </Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>

      {/* 多源文稿导入弹窗（洗稿 / 创意 / 本地素材库 Word） */}
      <Modal isOpen={importModalOpen} onOpenChange={setImportModalOpen} size="2xl" scrollBehavior="inside">
        <ModalContent>
          {(onClose) => (
            <>
              <ModalHeader>导入文稿到新媒体排版</ModalHeader>
              <ModalBody style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div>
                  <div className="paiban-modal-sec-title">来自洗稿模块</div>
                  {!xigaoOut && xigaoTable.length === 0 ? (
                    <div className="tiny" style={{ color: 'var(--text-3)' }}>
                      暂无洗稿记录，可先在「洗稿」页生成文案后一键导入。
                    </div>
                  ) : (
                    <div className="paiban-import-list">
                      {xigaoOut && (
                        <button
                          type="button"
                          className="paiban-import-item"
                          onClick={() => importRawContent('当前洗稿文案', xigaoOut, '来自洗稿模块')}
                        >
                          <div>
                            <strong>当前洗稿输出文案（最新）</strong>
                            <span>{xigaoOut.slice(0, 72)}…</span>
                          </div>
                          <span className="paiban-import-action">导入</span>
                        </button>
                      )}
                      {xigaoTable.map((rec) => (
                        <button
                          key={rec.id}
                          type="button"
                          className="paiban-import-item"
                          onClick={() => importRawContent(rec.title, rec.content, `来自洗稿表 · ${rec.date}`)}
                        >
                          <div>
                            <strong>{rec.title}</strong>
                            <span>
                              {rec.platform} · {rec.date} · {rec.content.slice(0, 56)}…
                            </span>
                          </div>
                          <span className="paiban-import-action">导入</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <div className="paiban-modal-sec-title">来自创意模块</div>
                  {!creativeOut && creativeTable.length === 0 ? (
                    <div className="tiny" style={{ color: 'var(--text-3)' }}>
                      暂无创意文案记录。
                    </div>
                  ) : (
                    <div className="paiban-import-list">
                      {creativeOut && (
                        <button
                          type="button"
                          className="paiban-import-item"
                          onClick={() =>
                            importRawContent(creativeTitle || '当前创意文案', creativeOut, '来自创意模块')
                          }
                        >
                          <div>
                            <strong>{creativeTitle || '当前创意输出文案'}</strong>
                            <span>{creativeOut.slice(0, 72)}…</span>
                          </div>
                          <span className="paiban-import-action">导入</span>
                        </button>
                      )}
                      {creativeTable.map((rec) => (
                        <button
                          key={rec.id}
                          type="button"
                          className="paiban-import-item"
                          onClick={() => importRawContent(rec.title, rec.content, `来自创意表 · ${rec.date}`)}
                        >
                          <div>
                            <strong>{rec.title}</strong>
                            <span>
                              {rec.date} · {rec.content.slice(0, 56)}…
                            </span>
                          </div>
                          <span className="paiban-import-action">导入</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <div className="paiban-modal-sec-title">来自本地素材库（.docx 文档）</div>
                  {libDocs.length === 0 ? (
                    <div className="tiny" style={{ color: 'var(--text-3)' }}>
                      本地素材库暂未扫描到洗稿/创意 Word 文档。
                    </div>
                  ) : (
                    <div className="paiban-import-list">
                      {libDocs.slice(0, 12).map((doc) => (
                        <button
                          key={`${doc.folder}/${doc.name}`}
                          type="button"
                          className="paiban-import-item"
                          onClick={() => void importDocFromLibrary(doc)}
                        >
                          <div>
                            <strong>{doc.name}</strong>
                            <span>
                              {doc.folder} · {doc.date}
                            </span>
                          </div>
                          <span className="paiban-import-action">读取并导入</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </ModalBody>
              <ModalFooter>
                <Button variant="light" onPress={onClose}>
                  关闭
                </Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>

      {/* 38 套完整主题画廊弹窗 */}
      <Modal isOpen={galleryModalOpen} onOpenChange={setGalleryModalOpen} size="4xl" scrollBehavior="inside">
        <ModalContent>
          {(onClose) => (
            <>
              <ModalHeader>
                公众号主题画廊（共 {WECHAT_THEMES.length} 套）
              </ModalHeader>
              <ModalBody>
                {WECHAT_THEME_GROUPS.map((g) => {
                  const list = WECHAT_THEMES.filter((t) => t.category === g.id);
                  return (
                    <div key={g.id} style={{ marginBottom: 18 }}>
                      <div className="paiban-modal-sec-title">
                        {g.label}（{list.length}）
                      </div>
                      <div className="paiban-gallery-grid">
                        {list.map((t) => {
                          const isActive = paiban.styleSource === 'theme' && t.id === paiban.themeId;
                          return (
                            <button
                              key={t.id}
                              type="button"
                              className={`paiban-gallery-card ${isActive ? 'active' : ''}`}
                              onClick={() => {
                                selectTheme(t.id);
                                onClose();
                              }}
                            >
                              <div
                                className="paiban-gallery-banner"
                                style={{
                                  background: t.colors.background || '#ffffff',
                                  borderBottom: `3px solid ${t.colors.accent}`,
                                }}
                              >
                                <span
                                  className="paiban-gallery-title-demo"
                                  style={{ color: t.colors.accent }}
                                >
                                  Aa {t.name}
                                </span>
                                {t.layout && (
                                  <span
                                    className="paiban-gallery-layout-tag"
                                    style={{ background: t.colors.accent }}
                                  >
                                    {t.layout}
                                  </span>
                                )}
                              </div>
                              <div className="paiban-gallery-desc">{t.description}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </ModalBody>
              <ModalFooter>
                <Button variant="light" onPress={onClose}>
                  关闭
                </Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>
    </div>
  );
}
