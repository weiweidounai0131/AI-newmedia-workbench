import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Spinner, Textarea } from '@heroui/react';
import {
  useApp,
  setPaiban,
  setView,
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
  getWechatTheme,
  getThemePromptGuide,
  recommendThemesForText,
  renderWechatArticle,
  buildStandaloneWechatHtml,
  copyWechatRichHtml,
  type FontFamilyPreset,
  type FontSizePreset,
} from '../lib/wechatFormat';

interface UnifiedImageAsset {
  id: string;
  source: 'chutu' | 'library' | 'upload';
  name: string;
  src: string;
  folder?: string;
}

const DEMO_ARTICLE = `# 为什么轻量化原生工具，正在成为创作者的新生产力底座？

做新媒体内容最消耗心力的，往往不是灵光一闪的写作瞬间，而是每天在十几个网页标签、解析工具与 AI 对话窗口之间来回切换。

> [!important] 核心洞察
> 真正提升日更效率的，不是再多收藏 20 个零散网页，而是把**选题、洗稿、生图、排版与本地归档**收束在同一条零摩擦工作流里。

## 从 1.3 GB 到 6.5 MB 的轻量化跃迁

过去桌面工具动辄捆绑完整浏览器内核与 Python 虚拟环境，不仅启动缓慢，还常常因为环境依赖让创作者望而却步。

:::stat
6.5 MB | macOS 原生客户端体积
99%+ | 较传统架构瘦身幅度
38 套 | 内置微信兼容视觉主题
:::

## 一条高效内容流水线的三个关键节点

:::steps[30 分钟完成一篇高质感公众号推文]
热点捕捉 | 每天打开工作台扫一眼四平台风向，把高潜选题一键收入选题表。
洗稿与配图 | 链接自动解析核心结构，流式重构个人观点，顺手调用多协议模型生成专属配图。
一键视觉排版 | 勾选素材图片，AI 自动完成语义分节与插图落位，复制即贴进公众号后台。
:::

:::quote[内容创作者实践笔记]
好的排版不是堆砌花哨的特效，而是替读者建立清晰的信息层级与呼吸节奏。
:::

:::byline[写在最后]
你平时做一篇图文，卡得最久的是找选题、写初稿，还是最后一步调排版？欢迎在评论区聊聊你的工作流。
:::`;

const SNIPPETS: { label: string; code: string }[] = [
  { label: '+ 卷首导语', code: '\n\n:::intro\n在这里用 1~2 句话提炼本文最吸引人的核心看点。\n:::\n' },
  { label: '+ 重点提示', code: '\n\n> [!important] 核心观点\n> 在这里填写需要突出展示的核心结论。\n' },
  { label: '+ 实用建议', code: '\n\n> [!tip] 实用贴士\n> 在这里填写给读者的行动建议。\n' },
  { label: '+ 金句卡', code: '\n\n:::quote[作者 / 来源]\n在这里写下一句值得读者划线收藏的金句。\n:::\n' },
  { label: '+ 数据卡', code: '\n\n:::stat\n98% | 关键指标一\n3.5x | 关键指标二\n10 分钟 | 关键指标三\n:::\n' },
  { label: '+ 步骤卡', code: '\n\n:::steps[实操步骤]\n第一步 | 明确动作说明\n第二步 | 明确动作说明\n:::\n' },
  { label: '+ 对比卡', code: '\n\n:::compare[方案对比]\n传统方式 | 耗时繁琐、效果不稳定\n推荐方式 | 一键直出、省时省心\n:::\n' },
  { label: '+ 文末寄语', code: '\n\n:::byline[写在最后]\n感谢阅读，欢迎点赞、在看或在评论区分享你的想法。\n:::\n' },
];

export default function Paiban() {
  const paiban = useApp((s) => s.paiban);
  const xigaoOut = useApp((s) => s.xigao.out);
  const xigaoTable = useApp((s) => s.xigaoTable);
  const creativeOut = useApp((s) => s.creative.out);
  const creativeTitle = useApp((s) => s.creative.title);
  const creativeTable = useApp((s) => s.creativeTable);
  const chutuHistory = useApp((s) => s.chutu.history);
  const chutuCurrentB64 = useApp((s) => s.chutu.b64);
  const lib = useApp((s) => s.lib);
  const toast = useToastMsg();

  const [editorTab, setEditorTab] = useState<'source' | 'markdown'>(
    paiban.formattedMd && paiban.formattedMd !== paiban.sourceText ? 'markdown' : 'source',
  );
  const [themeGroup, setThemeGroup] = useState<string>('all');
  const [assetFilter, setAssetFilter] = useState<'all' | 'chutu' | 'library' | 'upload'>('all');
  const [libThumbMap, setLibThumbMap] = useState<Record<string, string>>({});
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [galleryModalOpen, setGalleryModalOpen] = useState(false);
  const [promptInfoOpen, setPromptInfoOpen] = useState(false);
  const [optimizeHint, setOptimizeHint] = useState('');
  const [generatingKind, setGeneratingKind] = useState<'format' | 'optimize'>('format');
  const [streamDraft, setStreamDraft] = useState('');
  const [archiving, setArchiving] = useState(false);

  const mdTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const themeScrollerRef = useRef<HTMLDivElement | null>(null);
  const activeReqIdRef = useRef(0);
  const streamDraftRef = useRef('');

  // 自动拉取本地素材库，加载图片缩略图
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
    libImages.slice(0, 24).forEach((file) => {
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

  // 主题切换时自动将高亮胶囊滚动至可视区
  useEffect(() => {
    const scroller = themeScrollerRef.current;
    if (!scroller) return;
    const activeBtn = scroller.querySelector<HTMLButtonElement>('.paiban-theme-pill.active');
    activeBtn?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  }, [paiban.themeId, themeGroup]);

  // 汇总出图成品 + 本地素材库图片 + 本地上传图片
  const allAssets = useMemo<UnifiedImageAsset[]>(() => {
    const list: UnifiedImageAsset[] = [];
    const seen = new Set<string>();

    if (chutuCurrentB64 && chutuHistory.length === 0) {
      const id = 'chutu-latest';
      seen.add(id);
      list.push({
        id,
        source: 'chutu',
        name: '最新出图成品.png',
        src: `data:image/png;base64,${chutuCurrentB64}`,
      });
    }
    for (const item of chutuHistory) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      list.push({
        id: item.id,
        source: 'chutu',
        name: item.name,
        src: item.dataUrl,
      });
    }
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
  }, [chutuCurrentB64, chutuHistory, paiban.uploadedAssets, libImages, libThumbMap]);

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
        .filter((x): x is UnifiedImageAsset => Boolean(x)),
    [paiban.selectedAssetIds, allAssets],
  );

  const visibleThemes = useMemo(
    () => (themeGroup === 'all' ? WECHAT_THEMES : WECHAT_THEMES.filter((t) => t.category === themeGroup)),
    [themeGroup],
  );

  const activeTheme = useMemo(() => getWechatTheme(paiban.themeId), [paiban.themeId]);
  const themeGuide = useMemo(() => getThemePromptGuide(activeTheme), [activeTheme]);
  const recommendedThemes = useMemo(
    () => recommendThemesForText(paiban.sourceText || paiban.formattedMd),
    [paiban.sourceText, paiban.formattedMd],
  );

  const activeMarkdown = paiban.generating
    ? streamDraft || paiban.formattedMd || paiban.sourceText
    : paiban.formattedMd || paiban.sourceText;

  // 使用 deferred value 缓解长文高频流式生成时的预览重排压力
  const deferredMarkdown = useDeferredValue(activeMarkdown);

  const rendered = useMemo(
    () =>
      renderWechatArticle(deferredMarkdown || '', {
        themeId: paiban.themeId,
        fontSize: paiban.fontSize,
        fontFamily: paiban.fontFamily,
        darkPreview: paiban.darkPreview,
        autoCjkSpacing: true,
        assetMap,
      }),
    [deferredMarkdown, paiban.themeId, paiban.fontSize, paiban.fontFamily, paiban.darkPreview, assetMap],
  );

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
          uploadedAssets: [{ id, name: f.name, dataUrl }, ...paiban.uploadedAssets].slice(0, 12),
          selectedAssetIds: [...paiban.selectedAssetIds, id],
        });
      };
      reader.readAsDataURL(f);
    });
    e.target.value = '';
    toast(`已添加 ${files.length} 张本地配图并自动勾选`, 'success');
  }

  function insertIntoMarkdown(snippet: string) {
    const base = paiban.formattedMd || paiban.sourceText;
    const next = base ? `${base.trimEnd()}${snippet}` : snippet.trimStart();
    setPaiban({ formattedMd: next });
    setEditorTab('markdown');
  }

  function insertImageManually(asset: UnifiedImageAsset) {
    const caption = (paiban.assetCaptions[asset.id] || asset.name.replace(/\.\w+$/, '')).trim();
    insertIntoMarkdown(`\n\n![${caption}](asset://${asset.id})\n`);
    toast(`已插入配图「${asset.name}」到排版正文`, 'success');
  }

  async function importDocFromLibrary(file: LibFile) {
    try {
      const r = await api.readLibraryWord(file.folder, file.name);
      if (r.error || !r.text) throw new Error(r.error || '文档内容为空');
      const cleanTitle = file.name.replace(/\.docx$/i, '');
      setPaiban({
        title: cleanTitle,
        sourceText: r.text,
        formattedMd: r.text,
        sourceLabel: `来自素材库 · ${file.folder}/${file.name}`,
      });
      setEditorTab('source');
      setImportModalOpen(false);
      toast(`已导入素材库文档「${cleanTitle}」`, 'success');
    } catch (e: any) {
      toast(e?.message || '读取素材库文档失败', 'danger');
    }
  }

  function importRawContent(title: string, content: string, sourceLabel: string) {
    setPaiban({
      title: title || '未命名文章',
      sourceText: content,
      formattedMd: content,
      sourceLabel,
    });
    setEditorTab('source');
    setImportModalOpen(false);
    toast(`已导入「${title || sourceLabel}」`, 'success');
  }

  function buildSelectedImagesPayload() {
    return selectedAssets.map((a) => ({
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

  /** 手动停止当前排版/优化并采用已流式生成的文本（防止极端网关异常下界面久等） */
  function stopAndAcceptCurrent() {
    activeReqIdRef.current += 1;
    const partial = streamDraftRef.current.trim();
    if (partial) {
      setPaiban({ formattedMd: ensureAllSelectedImagesPresent(partial), generating: false });
      toast('已停止等待，并采用当前已生成的排版结果', 'success');
    } else {
      setPaiban({ generating: false });
      toast('已取消本次 AI 排版请求', 'warning');
    }
    streamDraftRef.current = '';
    setStreamDraft('');
  }

  async function runAiPaiban() {
    const raw = (paiban.sourceText || paiban.formattedMd).trim();
    if (!raw) {
      toast('请先粘贴正文，或从「洗稿 / 创意 / 素材库」导入一篇文稿', 'warning');
      return;
    }
    const reqId = ++activeReqIdRef.current;
    streamDraftRef.current = '';
    setStreamDraft('');
    setGeneratingKind('format');
    setEditorTab('markdown');
    setPaiban({ generating: true });
    try {
      const res = await api.paibanFormat({
        content: raw,
        title: paiban.title.trim() || undefined,
        mode: paiban.mode,
        themeId: activeTheme.id,
        themeName: activeTheme.name,
        themeDesc: activeTheme.description,
        themeLayout: themeGuide.layoutType,
        themeGuide: themeGuide.promptText,
        instruction: paiban.instruction.trim() || undefined,
        images: buildSelectedImagesPayload(),
      });
      if (activeReqIdRef.current !== reqId) return;
      if (res.error) throw new Error(res.error);
      const out = ensureAllSelectedImagesPresent(res.out || '');
      setPaiban({ formattedMd: out, model: res.model || '', generating: false });
      toast(
        selectedAssets.length
          ? `已按「${activeTheme.name}」完成排版（编排 ${selectedAssets.length} 张配图）`
          : `已按「${activeTheme.name}」完成智能排版`,
        'success',
      );
    } catch (e: any) {
      if (activeReqIdRef.current !== reqId) return;
      setPaiban({ generating: false });
      toast(e?.message || 'AI 排版失败，请检查「设置」中的文本模型配置', 'danger');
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
      toast('当前排版源码为空，请先执行 AI 智能排版', 'warning');
      return;
    }
    if (!hint) {
      toast('请先输入你的排版优化意见', 'warning');
      return;
    }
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
        images: buildSelectedImagesPayload(),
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
      toast(
        rendered.imageCount > 0
          ? '已复制公众号富文本！去微信后台粘贴即可（若本地大图被微信过滤，可同步「导出 HTML」或单图上传）'
          : '已复制公众号兼容富文本，去微信公众号编辑器直接粘贴即可',
        'success',
      );
    } else {
      toast('剪贴板写入失败，请尝试「导出 HTML」后在浏览器中全选复制', 'warning');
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
    setPaiban({
      title: '为什么轻量化原生工具，正在成为创作者的新生产力底座？',
      sourceText: DEMO_ARTICLE,
      formattedMd: DEMO_ARTICLE,
      sourceLabel: '内置排版示例',
    });
    setEditorTab('markdown');
    toast('已载入公众号排版示例，点击右侧 38 套主题可实时预览效果', 'success');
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
              <Icon name="pen" className="ic" size={14} /> 一键导入最新洗稿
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

      {/* 主双栏布局：左侧文稿与图片池 + 右侧38套主题实时画廊预览 */}
      <div className="paiban-grid">
        {/* 左栏 */}
        <div className="paiban-left">
          <div className="panel">
            <div className="panel-head">
              <h3>
                <Icon name="layout" className="ic" size={17} /> 正文与 AI 智能排版
              </h3>
              <div className="spacer" />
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

            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Input
                size="sm"
                aria-label="文章标题"
                value={paiban.title}
                onValueChange={(v) => setPaiban({ title: v })}
                placeholder="输入文章标题（导出文件名与主标题参考）"
              />

              {editorTab === 'source' ? (
                <>
                  <Textarea
                    aria-label="待排版原始文稿"
                    minRows={10}
                    maxRows={16}
                    value={paiban.sourceText}
                    isReadOnly={paiban.generating}
                    onValueChange={(v) =>
                      setPaiban({
                        sourceText: v,
                        formattedMd:
                          !paiban.formattedMd || paiban.formattedMd === paiban.sourceText ? v : paiban.formattedMd,
                      })
                    }
                    placeholder="可直接粘贴公众号/自媒体正文，或点击上方「导入洗稿 / 创意 / 素材库」一键带入…"
                  />

                  {/* 原始文稿专属底部栏：首次 AI 智能排版（原稿保真 / 轻润色节奏） */}
                  <div className="paiban-ai-bar">
                    <div className="paiban-theme-link-tip">
                      <span>
                        已联动主题 <b>「{activeTheme.name}」</b> · {themeGuide.summary}
                      </span>
                      <button
                        type="button"
                        className="paiban-link-btn"
                        onClick={() => setPromptInfoOpen(true)}
                      >
                        查看排版提示词
                      </button>
                    </div>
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
                        placeholder="可选：多用步骤卡片 / 控制在 4 节内 / 结尾加互动…"
                        style={{ flex: 1 }}
                      />
                    </div>
                    <div className="paiban-ai-actions">
                      <span className="tiny" style={{ color: 'var(--text-3)' }}>
                        {selectedAssets.length > 0
                          ? `已勾选 ${selectedAssets.length} 张配图，AI 将结合主题自动分节并落位插图`
                          : '使用独立「公众号排版专家提示词」并复用当前文本模型'}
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
                          isLoading={paiban.generating}
                          isDisabled={paiban.generating || !(paiban.sourceText || paiban.formattedMd).trim()}
                          onPress={() => void runAiPaiban()}
                        >
                          <Icon name="spark" className="ic" size={14} />{' '}
                          {paiban.generating ? 'AI 正在排版…' : 'AI 智能排版'}
                        </Button>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <Textarea
                    ref={mdTextareaRef}
                    aria-label="公众号排版 Markdown 源码"
                    minRows={10}
                    maxRows={16}
                    value={paiban.generating ? streamDraft || paiban.formattedMd : paiban.formattedMd}
                    isReadOnly={paiban.generating}
                    onValueChange={(v) => setPaiban({ formattedMd: v })}
                    placeholder="AI 排版结果将流式写入此处；你也可以直接编辑 Markdown 或点击下方快捷组件，右侧 0 毫秒同步渲染…"
                  />
                  <div className="paiban-snippets">
                    {SNIPPETS.map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        className="paiban-snippet-btn"
                        disabled={paiban.generating}
                        onClick={() => insertIntoMarkdown(s.code)}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>

                  {/* 排版源码专属底部栏：基于当前源码定向 AI 优化 */}
                  <div className="paiban-ai-bar">
                    <div className="paiban-theme-link-tip">
                      <span>
                        当前源码优化（基于现有排版局部调整，保留其余卡片与图片）
                      </span>
                      <button
                        type="button"
                        className="paiban-link-btn"
                        onClick={() => setPromptInfoOpen(true)}
                      >
                        联动规则
                      </button>
                    </div>
                    <div className="paiban-ai-row">
                      <Input
                        size="sm"
                        aria-label="排版优化意见"
                        value={optimizeHint}
                        onValueChange={setOptimizeHint}
                        isDisabled={paiban.generating}
                        placeholder="不满意？输入修改意见，例：把三步操作改成 :::steps 步骤卡片、小标题更抓人…"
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
                        onPress={() => void runAiPaiban()}
                        title="依据当前右侧选中的主题骨架，重新编排整篇原始文稿"
                      >
                        <Icon name="refresh" className="ic" size={13} /> 按「{activeTheme.name}」重排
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
                          isLoading={paiban.generating}
                          isDisabled={paiban.generating || !optimizeHint.trim() || !(paiban.formattedMd || paiban.sourceText).trim()}
                          onPress={() => void runAiOptimize()}
                        >
                          <Icon name="wand" className="ic" size={14} />{' '}
                          {paiban.generating
                            ? generatingKind === 'optimize'
                              ? 'AI 正在优化…'
                              : 'AI 正在排版…'
                            : 'AI 优化排版'}
                        </Button>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* 图片素材勾选池：自动聚合 出图 + 素材库图片 + 本地上传 */}
          <div className="panel">
            <div className="panel-head">
              <h3>
                <Icon name="image" className="ic" size={17} /> 配图素材池
                {selectedAssets.length > 0 && (
                  <span className="paiban-count-badge">已选 {selectedAssets.length}</span>
                )}
              </h3>
              <div className="spacer" />
              <div className="paiban-mini-tabs">
                {(
                  [
                    ['all', '全部'],
                    ['chutu', '出图'],
                    ['library', '素材库'],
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
                <Icon name="plus" className="ic" size={13} /> 上传
                <input type="file" accept="image/*" multiple onChange={handleUploadImage} hidden />
              </label>
            </div>

            <div className="panel-body">
              {filteredAssets.length === 0 ? (
                <div className="paiban-asset-empty">
                  <span>暂无可用图片素材，可前往「出图」生成、同步本地素材库，或点右上角上传本地图片。</span>
                  <Button
                    size="sm"
                    variant="bordered"
                    className="topic-outline-button"
                    onPress={() => setView('chutu')}
                  >
                    去出图模块
                  </Button>
                </div>
              ) : (
                <div className="paiban-asset-grid">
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
                            {asset.source === 'chutu' ? '出图' : asset.source === 'upload' ? '本地' : '素材库'}
                          </span>
                        </div>
                        <div className="paiban-asset-meta">
                          <span className="paiban-asset-name" title={asset.name}>
                            {asset.name}
                          </span>
                          <button
                            type="button"
                            className="paiban-asset-insert"
                            title="直接插入到排版源码末尾"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              insertImageManually(asset);
                            }}
                          >
                            插入
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* 已选图片的自定义图注说明（帮 AI 找准落位） */}
              {selectedAssets.length > 0 && (
                <div className="paiban-selected-captions">
                  <div className="tiny" style={{ color: 'var(--text-3)', marginBottom: 6 }}>
                    已勾选 {selectedAssets.length} 张图（可补充简短场景说明，AI 排版时会精准匹配段落）：
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {selectedAssets.map((asset, idx) => (
                      <div key={asset.id} className="paiban-caption-row">
                        <span className="paiban-caption-idx">{idx + 1}</span>
                        <span className="paiban-caption-file" title={asset.name}>
                          {asset.name}
                        </span>
                        <Input
                          size="sm"
                          aria-label={`图片 ${asset.name} 说明`}
                          value={paiban.assetCaptions[asset.id] || ''}
                          onValueChange={(v) =>
                            setPaiban({
                              assetCaptions: { ...paiban.assetCaptions, [asset.id]: v },
                            })
                          }
                          placeholder="如：放在效率对比数据后作为主视觉"
                          style={{ flex: 1 }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 右栏：38 套主题画廊 + 微信公众号可独立滚动实时预览 */}
        <div className="paiban-right">
          <div className="panel paiban-preview-panel">
            <div className="panel-head">
              <h3>
                <Icon name="eye" className="ic" size={17} /> 公众号实时预览
                <span className="paiban-theme-active-chip">
                  <i style={{ background: activeTheme.colors.accent }} />
                  {activeTheme.name}
                </span>
              </h3>
              <div className="spacer" />
              <Button
                size="sm"
                variant="bordered"
                className="topic-outline-button"
                onPress={() => setGalleryModalOpen(true)}
              >
                <Icon name="layers" className="ic" size={14} /> 全部 38 套主题
              </Button>
            </div>

            {/* 主题分组 + 智能推荐 + 快捷主题切换条 */}
            <div className="paiban-theme-strip-wrap">
              {/* 契合本文推荐主题条 */}
              <div className="paiban-recommend-row">
                <span className="paiban-recommend-label">
                  <Icon name="spark" className="ic" size={12} /> 契合推荐
                </span>
                {recommendedThemes.map((rec) => {
                  const isActive = rec.theme.id === paiban.themeId;
                  return (
                    <button
                      key={rec.theme.id}
                      type="button"
                      className={`paiban-recommend-chip ${isActive ? 'active' : ''}`}
                      title={rec.reason}
                      onClick={() => setPaiban({ themeId: rec.theme.id })}
                    >
                      <i style={{ background: rec.theme.colors.accent }} />
                      <span>{rec.theme.name}</span>
                      <em>{rec.reason}</em>
                    </button>
                  );
                })}
              </div>

              <div className="paiban-group-pills">
                <button
                  type="button"
                  className={themeGroup === 'all' ? 'active' : ''}
                  onClick={() => setThemeGroup('all')}
                >
                  全部 ({WECHAT_THEMES.length})
                </button>
                {WECHAT_THEME_GROUPS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className={themeGroup === g.id ? 'active' : ''}
                    onClick={() => setThemeGroup(g.id)}
                  >
                    {g.label}
                  </button>
                ))}
              </div>

              <div className="paiban-theme-scroller" ref={themeScrollerRef}>
                {visibleThemes.map((t) => {
                  const isActive = t.id === paiban.themeId;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`paiban-theme-pill ${isActive ? 'active' : ''}`}
                      title={t.description}
                      onClick={() => setPaiban({ themeId: t.id })}
                    >
                      <span
                        className="paiban-swatch"
                        style={{
                          background: t.colors.accent,
                          boxShadow: `inset 0 0 0 2px ${t.colors.background || '#ffffff'}`,
                        }}
                      />
                      <span className="paiban-theme-name">{t.name}</span>
                      {t.layout && <span className="paiban-theme-layout">{t.layout}</span>}
                    </button>
                  );
                })}
              </div>

              {/* 阅读参数微调条：字号 / 字体 / 设备宽度 / 暗夜模拟 */}
              <div className="paiban-controls-row">
                <div className="paiban-ctrl-group">
                  <span className="tiny">字号</span>
                  {([15, 16, 17] as FontSizePreset[]).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      className={paiban.fontSize === sz ? 'active' : ''}
                      onClick={() => setPaiban({ fontSize: sz })}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
                <div className="paiban-ctrl-group">
                  <span className="tiny">字体</span>
                  {(
                    [
                      ['default', '默认'],
                      ['serif', '宋体'],
                      ['kaiti', '楷体'],
                      ['rounded', '圆体'],
                    ] as [FontFamilyPreset, string][]
                  ).map(([ff, label]) => (
                    <button
                      key={ff}
                      type="button"
                      className={paiban.fontFamily === ff ? 'active' : ''}
                      onClick={() => setPaiban({ fontFamily: ff })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="spacer" />
                <div className="paiban-ctrl-group">
                  <button
                    type="button"
                    className={paiban.previewDevice === 'mobile' ? 'active' : ''}
                    title="手机端宽度 (414px)"
                    onClick={() => setPaiban({ previewDevice: 'mobile' })}
                  >
                    <Icon name="smartphone" className="ic" size={13} /> 手机
                  </button>
                  <button
                    type="button"
                    className={paiban.previewDevice === 'desktop' ? 'active' : ''}
                    title="PC 微信宽度 (677px)"
                    onClick={() => setPaiban({ previewDevice: 'desktop' })}
                  >
                    <Icon name="monitor" className="ic" size={13} /> 宽屏
                  </button>
                  <button
                    type="button"
                    className={paiban.darkPreview ? 'active' : ''}
                    title="模拟微信客户端暗黑模式"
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
                    ? `AI 正在按修改意见优化「${activeTheme.name}」排版源码…`
                    : `AI 正在联动「${activeTheme.name}（${themeGuide.layoutLabel}）」实时编排结构与配图…`}
                </span>
                <button type="button" className="paiban-link-btn" onClick={stopAndAcceptCurrent}>
                  停止并采用
                </button>
              </div>
            )}

            {/* 公众号实时预览画布（独立滚轮滚动，绝不裁切底部内容） */}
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
                    dangerouslySetInnerHTML={{ __html: rendered.html }}
                  />
                </div>
              ) : (
                <div className="paiban-empty-stage">
                  <Icon name="layout" className="ic" size={38} />
                  <h4>新媒体公众号排版工作台</h4>
                  <p>
                    支持一键导入「洗稿 / 创意」文案、勾选「出图 / 素材库」配图，由 AI 自动联动 38 套主题骨架与语义卡片模板，复制即贴进微信公众号后台。
                  </p>
                  <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                    <Button size="sm" color="primary" onPress={() => setImportModalOpen(true)}>
                      导入现有文稿
                    </Button>
                    <Button
                      size="sm"
                      variant="bordered"
                      className="topic-outline-button"
                      onPress={loadDemo}
                    >
                      载入排版示例体验
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <div className="paiban-preview-footer">
              <span>
                主题：<b>{activeTheme.name}</b> · {themeGuide.layoutLabel}
              </span>
              <span className="paiban-stats">
                {rendered.wordCount} 字 · {rendered.imageCount} 图
                {rendered.footnoteCount > 0 ? ` · ${rendered.footnoteCount} 外链脚注` : ''}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 排版提示词与主题联动说明弹窗 */}
      <Modal isOpen={promptInfoOpen} onOpenChange={setPromptInfoOpen} size="2xl" scrollBehavior="inside">
        <ModalContent>
          {(onClose) => (
            <>
              <ModalHeader>AI 排版提示词与主题卡片联动说明</ModalHeader>
              <ModalBody style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="paiban-info-callout">
                  <strong>不会走洗稿改写提示词！</strong>
                  <p>
                    排版模块仅复用「设置 → 文字改写」里配置的<b>文本大模型通道与密钥</b>，后端执行的是完全独立的
                    <b>「微信公众号视觉排版总监」专属 System Prompt</b>，并会把你右侧当前选中的主题骨架与推荐卡片实时注入。
                  </p>
                </div>

                <div>
                  <div className="paiban-modal-sec-title">
                    当前联动主题：{activeTheme.name}（{themeGuide.layoutLabel}）
                  </div>
                  <div className="paiban-recommended-cards">
                    {themeGuide.recommendedCards.map((c) => (
                      <span key={c} className="paiban-card-tag">
                        {c}
                      </span>
                    ))}
                  </div>
                  <pre className="paiban-prompt-pre">{themeGuide.promptText}</pre>
                </div>

                <div>
                  <div className="paiban-modal-sec-title">核心联动机制</div>
                  <ul className="paiban-info-list">
                    <li>
                      <b>卡片流主题（暖光卡片 / 苹果极简 / 赛博霓虹）</b>：每个 <code>##</code> 二级章节会被渲染成独立圆角视觉卡片，AI 会自动把正文拆为 3~5 张精华卡片。
                    </li>
                    <li>
                      <b>时间轴主题（时间线·翠绿）</b>：每个 <code>##</code> 自动带时间节点圆点与垂直连线，AI 会按步骤/阶段脉络编排。
                    </li>
                    <li>
                      <b>杂志头图主题（英雄·靛紫 / 暗色沉浸 / 极简留白·禅）</b>：<code>#</code> 主标题自动渲染为头版 Hero，AI 会优先搭配 <code>:::intro</code> 卷首导语与 <code>:::quote</code> 金句卡。
                    </li>
                    <li>
                      <b>自动序号主题（数据简报）</b>：渲染器自动给 <code>##</code> 加编号徽章，AI 会自动避免手动重复编号，并优先提炼 <code>:::stat</code> 数据指标卡和表格。
                    </li>
                  </ul>
                </div>
              </ModalBody>
              <ModalFooter>
                <Button color="primary" size="sm" onPress={onClose}>
                  知道了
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
                公众号主题画廊（共 {WECHAT_THEMES.length} 套 · 源自 xiaohu-wechat-format）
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
                          const isActive = t.id === paiban.themeId;
                          return (
                            <button
                              key={t.id}
                              type="button"
                              className={`paiban-gallery-card ${isActive ? 'active' : ''}`}
                              onClick={() => {
                                setPaiban({ themeId: t.id });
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
