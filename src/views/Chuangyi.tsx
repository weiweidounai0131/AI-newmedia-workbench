import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  Radio,
  RadioGroup,
  Spinner,
  Textarea,
} from '@heroui/react';
import {
  addCreativeTableRecord,
  clearCreativeTable,
  exportTextToLib,
  importToPaiban,
  setCreative,
  useApp,
  type LibFile,
  type Topic,
} from '../store/appStore';
import { api } from '../api/client';
import { Icon } from '../icons';
import { AiStreamBox } from '../motion';
import { useToastMsg } from '../lib/ui';
import {
  compressImageFile,
  extractVideoFrames,
  readLocalDocumentText,
} from '../lib/mediaExtract';
import { LibraryImportModal, TopicImportModal } from '../components/ImportModals';

type ImportMode = 'link' | 'text' | 'image' | 'video';

export default function Chuangyi() {
  const creative = useApp((s) => s.creative);
  const creativeTable = useApp((s) => s.creativeTable);
  const topics = useApp((s) => s.xuanti.topics);
  const lib = useApp((s) => s.lib);
  const toast = useToastMsg();

  const [tab, setTab] = useState<'work' | 'table'>('work');
  const [importMode, setImportMode] = useState<ImportMode>(() =>
    creative.sourceKind === 'image' || creative.sourceKind === 'video' || creative.sourceKind === 'text'
      ? creative.sourceKind
      : 'link',
  );
  const [importOpen, setImportOpen] = useState(false);
  const [libImportOpen, setLibImportOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [optimizeHint, setOptimizeHint] = useState('');
  const [exporting, setExporting] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [recognizing, setRecognizing] = useState(false);
  const [recogHint, setRecogHint] = useState('');
  const [mediaPreviews, setMediaPreviews] = useState<string[]>([]);
  const [pendingMedia, setPendingMedia] = useState<{
    kind: '' | 'image' | 'video';
    name: string;
    durationSec: number;
    parts: { dataUrl: string; base64: string; mime: string }[];
  }>({ kind: '', name: '', durationSec: 0, parts: [] });
  const [streamOut, setStreamOut] = useState('');

  const docInputRef = useRef<HTMLInputElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (creative.stage === 'generating' || optimizing) setStreamOut('');
  }, [creative.stage, optimizing]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void api
      .listen<{ channel: string; text: string; done: boolean }>('ai-stream', (ev) => {
        if (ev.channel === 'creative-out') {
          setStreamOut(ev.text || '');
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, []);

  const importableLibFiles = useMemo(
    () => lib.filter((f) => f.kind === 'w' || f.kind === 'i'),
    [lib],
  );
  const directionsLoading = creative.stage === 'directionsLoading';
  const generating = creative.stage === 'generating';
  const hasOut = Boolean(creative.out.trim());
  const flowIndex =
    creative.stage === 'generating' || creative.stage === 'done'
      ? 2
      : creative.stage === 'directionsReady'
        ? 1
        : 0;

  function openTopicImport() {
    if (!topics.length) return toast('选题表暂无可导入内容，请先去「选题」模块采集', 'warning');
    setImportOpen(true);
  }

  function importTopic(topic: Topic) {
    setImportMode('link');
    setCreative({
      link: topic.link || '',
      title: topic.title,
      sourceText: topic.link ? '' : topic.title,
      sourceKind: 'link',
      sourceName: `${topic.platform} · ${topic.source}`,
      directions: [],
      selected: null,
      out: '',
      stage: 'idle',
    });
    setImportOpen(false);
    toast('已导入选题内容，可结合业务信息生成借势方向', 'success');
  }

  function openLibImport() {
    if (!importableLibFiles.length) {
      return toast('素材库暂无可导入的文稿或图片，请先配置或存素材库', 'warning');
    }
    setLibImportOpen(true);
  }

  async function loadFromLibraryFile(file: LibFile) {
    setRecognizing(true);
    try {
      if (file.kind === 'w') {
        setRecogHint(`正在读取素材库文稿「${file.name}」…`);
        const res = await api.readLibraryWord(file.folder, file.name);
        if (res.error || !res.text?.trim()) {
          throw new Error(res.error || '未能读取该文稿内容');
        }
        setImportMode('text');
        setMediaPreviews([]);
        setCreative({
          title: file.name.replace(/\.docx$/i, ''),
          sourceText: res.text.trim(),
          sourceKind: 'library',
          sourceName: `素材库 · ${file.name}`,
          directions: [],
          selected: null,
          out: '',
          stage: 'idle',
        });
        toast(`已从素材库导入文稿「${file.name}」`, 'success');
      } else if (file.kind === 'i') {
        setRecogHint(`正在用视觉模型识别素材库图片「${file.name}」…`);
        const dataUrl = await api.readLibraryImageDataUrl(file.folder, file.name);
        const comma = dataUrl.indexOf(',');
        const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
        const mimeMatch = /^data:([^;]+);/i.exec(dataUrl);
        const mime = mimeMatch ? mimeMatch[1] : 'image/png';
        setImportMode('image');
        setMediaPreviews([dataUrl]);
        const recog = await api.xigaoRecognize({
          mediaType: 'image',
          parts: [{ type: 'image', data: b64, mime }],
        });
        if (recog.error || !recog.recog?.trim()) {
          throw new Error(recog.error || '图片识别未返回内容');
        }
        setCreative({
          title: file.name.replace(/\.[^.]+$/, ''),
          sourceText: recog.recog.trim(),
          sourceKind: 'image',
          sourceName: `素材库图片 · ${file.name}`,
          directions: [],
          selected: null,
          out: '',
          stage: 'idle',
        });
        toast(`已识别素材库图片「${file.name}」`, 'success');
      }
    } catch (e: any) {
      toast(e?.message || '从素材库导入失败', 'danger');
    } finally {
      setRecognizing(false);
      setRecogHint('');
    }
  }

  async function handleDocUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRecognizing(true);
    setRecogHint(`正在解析文稿「${file.name}」…`);
    try {
      const text = await readLocalDocumentText(file);
      if (!text) throw new Error('文稿内容为空');
      setImportMode('text');
      setMediaPreviews([]);
      setCreative({
        title: file.name.replace(/\.[^.]+$/, ''),
        sourceText: text,
        sourceKind: 'text',
        sourceName: `本地文稿 · ${file.name}`,
        directions: [],
        selected: null,
        out: '',
        stage: 'idle',
      });
      toast(`已导入本地文稿「${file.name}」`, 'success');
    } catch (err: any) {
      toast(err?.message || '读取文稿失败', 'danger');
    } finally {
      setRecognizing(false);
      setRecogHint('');
    }
  }

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []).slice(0, 4);
    e.target.value = '';
    if (!files.length) return;
    setRecognizing(true);
    setRecogHint(`正在准备 ${files.length} 张参考图片预览…`);
    try {
      const compressed = await Promise.all(files.map((f) => compressImageFile(f)));
      const prev = pendingMedia.kind === 'image' ? pendingMedia.parts : [];
      const merged = [...prev, ...compressed].slice(0, 4);
      setImportMode('image');
      setMediaPreviews(merged.map((c) => c.dataUrl));
      setPendingMedia({
        kind: 'image',
        name: files[0].name.replace(/\.[^.]+$/, ''),
        durationSec: 0,
        parts: merged,
      });
      toast(`已上传 ${merged.length} 张图片，确认后点击「确认并识别图片」`, 'success');
    } catch (err: any) {
      toast(err?.message || '读取图片失败', 'danger');
    } finally {
      setRecognizing(false);
      setRecogHint('');
    }
  }

  async function handleVideoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRecognizing(true);
    setRecogHint(`正在从视频「${file.name}」提取预览帧…`);
    try {
      const { frames, durationSec } = await extractVideoFrames(file, 5, 960);
      setImportMode('video');
      setMediaPreviews(frames.map((f) => f.dataUrl));
      setPendingMedia({
        kind: 'video',
        name: file.name,
        durationSec: Math.round(durationSec),
        parts: frames,
      });
      toast(`视频已载入（约 ${Math.round(durationSec)}s · ${frames.length} 帧），确认后点击「确认并识别视频」`, 'success');
    } catch (err: any) {
      toast(err?.message || '视频预览提取失败', 'danger');
    } finally {
      setRecognizing(false);
      setRecogHint('');
    }
  }

  async function confirmPendingRecognition() {
    if (!pendingMedia.parts.length || !pendingMedia.kind) {
      return toast('请先上传图片或视频', 'warning');
    }
    const isVid = pendingMedia.kind === 'video';
    setRecognizing(true);
    setRecogHint(
      isVid
        ? `AI 正在识别视频「${pendingMedia.name}」（${pendingMedia.parts.length} 帧）…`
        : `AI 正在识别 ${pendingMedia.parts.length} 张参考图片…`,
    );
    try {
      const res = await api.xigaoRecognize({
        mediaType: isVid ? 'video' : 'image',
        parts: pendingMedia.parts.map((c) => ({ type: 'image', data: c.base64, mime: c.mime })),
      });
      if (res.error || !res.recog?.trim()) {
        throw new Error(res.error || (isVid ? '视频识别未返回内容' : '图片识别未返回内容'));
      }
      setCreative({
        title: pendingMedia.name.replace(/\.[^.]+$/, ''),
        sourceText: res.recog.trim(),
        sourceKind: isVid ? 'video' : 'image',
        sourceName: isVid
          ? `本地视频 · ${pendingMedia.name}（${pendingMedia.durationSec}s）`
          : `本地图片 ×${pendingMedia.parts.length}`,
        directions: [],
        selected: null,
        out: '',
        stage: 'idle',
      });
      toast(
        isVid ? '视频内容识别完成，已提炼要点供借势策划' : '图片内容识别完成，已填入参考内容',
        'success',
      );
    } catch (err: any) {
      toast(
        err?.message || (isVid ? '视频识别失败，请检查「设置 → 视频识别」配置' : '图片识别失败，请检查「设置 → 图片识别」配置'),
        'danger',
      );
    } finally {
      setRecognizing(false);
      setRecogHint('');
    }
  }

  async function generateDirections() {
    if (directionsLoading || generating || recognizing) return;
    if (!creative.link.trim() && !creative.sourceText.trim()) {
      return toast('请先导入或填写参考内容（链接 / 文稿 / 图片或视频识别内容）', 'warning');
    }
    if (!creative.integration.trim()) {
      return toast('请填写需要结合的公司、产品或传播信息', 'warning');
    }
    setCreative({ stage: 'directionsLoading', directions: [], selected: null, out: '' });
    try {
      const result = await api.creativeDirections({
        link: creative.link.trim(),
        title: creative.title.trim(),
        sourceText: creative.sourceText.trim(),
        sourceKind: creative.sourceKind,
        integration: creative.integration.trim(),
      });
      if (!result.directions || result.directions.length !== 4) {
        throw new Error(result.error || 'AI 未生成完整的 4 个借势方向');
      }
      setCreative({
        directions: result.directions,
        selected: null,
        stage: 'directionsReady',
        model: result.model || '',
      });
      toast('已生成 4 个借势方向，请选择一个继续创作', 'success');
    } catch (error: any) {
      setCreative({ stage: 'idle' });
      toast(error?.message || '借势方向生成失败', 'danger');
    }
  }

  async function generateContent() {
    if (generating || directionsLoading) return;
    if (creative.selected === null || !creative.directions[creative.selected]) {
      return toast('请先选择一个借势方向', 'warning');
    }
    setCreative({ stage: 'generating', out: '' });
    try {
      const result = await api.creativeGenerate({
        link: creative.link.trim(),
        title: creative.title.trim(),
        sourceText: creative.sourceText.trim(),
        sourceKind: creative.sourceKind,
        integration: creative.integration.trim(),
        direction: creative.directions[creative.selected],
        requirement: creative.requirement.trim(),
      });
      if (!result.out?.trim()) throw new Error(result.error || 'AI 未返回内容');
      setCreative({ out: result.out, stage: 'done', model: result.model || creative.model });
      toast('借势内容已生成', 'success');
    } catch (error: any) {
      setCreative({ stage: 'directionsReady' });
      toast(error?.message || 'AI 生成失败', 'danger');
    }
  }

  async function optimizeContent() {
    if (!hasOut) return toast('请先生成借势内容', 'warning');
    if (!optimizeHint.trim()) return toast('请先填写优化意见', 'warning');
    setOptimizing(true);
    try {
      const result = await api.creativeOptimize({
        content: creative.out,
        hint: optimizeHint.trim(),
      });
      if (!result.out?.trim()) throw new Error(result.error || 'AI 未返回优化内容');
      setCreative({ out: result.out, stage: 'done', model: result.model || creative.model });
      toast('已按意见优化借势内容', 'success');
    } catch (error: any) {
      toast(error?.message || 'AI 优化失败', 'danger');
    } finally {
      setOptimizing(false);
    }
  }

  function creativeFileBase() {
    return (
      creative.title ||
      creative.out.replace(/\s+/g, '').slice(0, 12) ||
      '未命名借势'
    ).replace(/[\\/:*?"<>|]/g, '_');
  }

  async function downloadWord(content = creative.out, title = creativeFileBase()) {
    if (!content.trim()) return toast('没有可导出的借势内容', 'warning');
    try {
      const safe =
        title.replace(/[\\/:*?"<>|]/g, '_').replace(/\.docx$/i, '').trim() || '未命名借势';
      const defaultName = safe.startsWith('借势+') ? `${safe}.docx` : `借势+${safe}.docx`;
      const saved = await api.saveWordFile(defaultName, content);
      if (saved) toast('Word 文档已导出保存', 'success');
    } catch (error: any) {
      toast(error?.message || '导出 Word 失败', 'danger');
    }
  }

  async function exportToLibrary() {
    if (!hasOut) return toast('请先生成借势内容再导出', 'warning');
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const title = creativeFileBase();
    const fileName = `借势+${title}+${stamp}.docx`;
    setExporting(true);
    try {
      // 物理子目录沿用既有素材库文件夹以确保老归档无缝兼容
      await exportTextToLib('创意', fileName, creative.out);
      addCreativeTableRecord({
        title,
        hotTitle: creative.title || creative.sourceName || '参考素材',
        hotLink: creative.link,
        content: creative.out,
        fileName,
      });
      toast(`已存素材库 · ${fileName}`, 'success');
    } catch (error: any) {
      toast(error?.message || '存素材库失败', 'danger');
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <div className="xuanti-tabs" role="tablist" style={{ marginBottom: 16 }}>
        <button
          className={`xuanti-tab ${tab === 'work' ? 'active' : ''}`}
          onClick={() => setTab('work')}
        >
          <Icon name="spark" className="ic" size={17} />
          <span>借势</span>
        </button>
        <button
          className={`xuanti-tab ${tab === 'table' ? 'active' : ''}`}
          onClick={() => setTab('table')}
        >
          <Icon name="archive" className="ic" size={17} />
          <span>借势表</span>
          <span className="count">{creativeTable.length}</span>
        </button>
      </div>

      {tab === 'work' ? (
        <>
          <div className="flow-steps flow-steps-three" aria-label="借势流程">
            {['内容导入', '确认借势方向', 'AI 输出'].map((step, index, all) => (
              <span key={step} style={{ display: 'contents' }}>
                <div
                  className={`fstep ${index < flowIndex ? 'done' : ''} ${index === flowIndex ? 'cur' : ''}`}
                >
                  <i>{index < flowIndex ? '✓' : index + 1}</i>
                  <span>{step}</span>
                </div>
                {index < all.length - 1 && <em className="fsep" aria-hidden="true" />}
              </span>
            ))}
          </div>

          <div className="two-col creative-layout">
            <div>
              <div className="panel">
                <div className="panel-head">
                  <h3>
                    <Icon name="inbox" className="ic" size={18} /> 内容导入
                  </h3>
                  <div className="spacer" />
                  <Button
                    size="sm"
                    variant="bordered"
                    className="topic-outline-button"
                    onPress={openTopicImport}
                  >
                    <Icon name="target" className="ic" size={13} /> 选题表
                  </Button>
                  <Button
                    size="sm"
                    variant="bordered"
                    className="topic-outline-button"
                    onPress={openLibImport}
                  >
                    <Icon name="archive" className="ic" size={13} /> 素材库
                  </Button>
                </div>

                <div className="panel-body">
                  {/* 多格式内容导入切换：链接 / 文稿 / 图片 / 视频 */}
                  <div className="multi-import-tabs" role="tablist" aria-label="内容格式">
                    {(
                      [
                        { id: 'link', label: '链接', icon: 'arrow' },
                        { id: 'text', label: '文稿', icon: 'file' },
                        { id: 'image', label: '图片', icon: 'image' },
                        { id: 'video', label: '视频', icon: 'video' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`multi-import-tab ${importMode === m.id ? 'active' : ''}`}
                        onClick={() => setImportMode(m.id)}
                      >
                        <Icon name={m.icon} size={13} />
                        <span>{m.label}</span>
                      </button>
                    ))}
                  </div>

                  {/* 隐藏文件选择器 */}
                  <input
                    ref={docInputRef}
                    type="file"
                    accept=".docx,.doc,.txt,.md"
                    hidden
                    onChange={handleDocUpload}
                  />
                  <input
                    ref={imgInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={handleImageUpload}
                  />
                  <input
                    ref={videoInputRef}
                    type="file"
                    accept="video/*"
                    hidden
                    onChange={handleVideoUpload}
                  />

                  {importMode === 'link' && (
                    <div className="field" style={{ marginTop: 10 }}>
                      <label>热点或参考链接</label>
                      <Input
                        value={creative.link}
                        onValueChange={(link) =>
                          setCreative({
                            link,
                            sourceKind: 'link',
                            directions: [],
                            selected: null,
                            out: '',
                            stage: 'idle',
                          })
                        }
                        placeholder="粘贴热榜链接、文章链接或点击右上角「选题表」导入"
                        isDisabled={directionsLoading || generating || recognizing}
                      />
                    </div>
                  )}

                  {importMode === 'text' && (
                    <div style={{ marginTop: 10 }}>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          marginBottom: 6,
                        }}
                      >
                        <span className="tiny">直接贴入文稿，或上传本地 Word / TXT / Markdown</span>
                        <Button
                          size="sm"
                          variant="bordered"
                          className="topic-outline-button"
                          isDisabled={recognizing}
                          onPress={() => docInputRef.current?.click()}
                        >
                          <Icon name="upload" size={13} /> 上传文稿
                        </Button>
                      </div>
                    </div>
                  )}

                  {importMode === 'image' && (
                    <div className="media-upload-box" style={{ marginTop: 10 }}>
                      <div className="tiny">
                        先上传 1~4 张参考图片预览，确认无误后再点击识别
                      </div>
                      <Button
                        size="sm"
                        variant="bordered"
                        className="topic-outline-button"
                        isDisabled={recognizing}
                        onPress={() => imgInputRef.current?.click()}
                      >
                        <Icon name="image" size={14} /> 选择图片
                      </Button>
                    </div>
                  )}

                  {importMode === 'video' && (
                    <div className="media-upload-box" style={{ marginTop: 10 }}>
                      <div className="tiny">
                        先上传本地短视频（MP4 / MOV / WebM）预览关键帧，确认后再点击识别
                      </div>
                      <Button
                        size="sm"
                        variant="bordered"
                        className="topic-outline-button"
                        isDisabled={recognizing}
                        onPress={() => videoInputRef.current?.click()}
                      >
                        <Icon name="video" size={14} /> 选择视频
                      </Button>
                    </div>
                  )}

                  {recognizing && (
                    <div className="media-recog-status">
                      <Spinner size="sm" />
                      <span>{recogHint || 'AI 正在识别内容…'}</span>
                    </div>
                  )}

                  {(importMode === 'image' || importMode === 'video') && pendingMedia.parts.length > 0 && pendingMedia.kind === importMode && (
                    <div className="media-pending-card" style={{ marginTop: 10 }}>
                      <div className="media-pending-head">
                        <span className="media-pending-badge">
                          <Icon name={pendingMedia.kind === 'video' ? 'video' : 'image'} size={13} />
                          {pendingMedia.kind === 'video'
                            ? `${pendingMedia.name}（约 ${pendingMedia.durationSec}s · ${pendingMedia.parts.length} 帧）`
                            : `已选择 ${pendingMedia.parts.length} 张图片`}
                        </span>
                        <button
                          type="button"
                          className="media-pending-clear"
                          disabled={recognizing}
                          onClick={() => {
                            setPendingMedia({ kind: '', name: '', durationSec: 0, parts: [] });
                            setMediaPreviews([]);
                          }}
                        >
                          清空重选
                        </button>
                      </div>
                      <div className="media-thumb-strip">
                        {pendingMedia.parts.map((item, i) => (
                          <div key={i} className="media-thumb-item">
                            <img src={item.dataUrl} alt={`参考画面 ${i + 1}`} />
                            {pendingMedia.kind === 'image' && !recognizing && (
                              <button
                                type="button"
                                className="media-thumb-del"
                                title="移除这张图片"
                                onClick={() => {
                                  const next = pendingMedia.parts.filter((_, idx) => idx !== i);
                                  setMediaPreviews(next.map((p) => p.dataUrl));
                                  setPendingMedia(
                                    next.length
                                      ? { ...pendingMedia, parts: next }
                                      : { kind: '', name: '', durationSec: 0, parts: [] },
                                  );
                                }}
                              >
                                ×
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                      <Button
                        size="sm"
                        color="primary"
                        className="w-full"
                        isLoading={recognizing}
                        onPress={() => void confirmPendingRecognition()}
                      >
                        <Icon name="spark" size={13} />{' '}
                        {pendingMedia.kind === 'video'
                          ? `确认并识别视频（${pendingMedia.parts.length} 帧）`
                          : `确认并识别图片（${pendingMedia.parts.length} 张）`}
                      </Button>
                    </div>
                  )}

                  {!(importMode === 'image' || importMode === 'video') && mediaPreviews.length > 0 && (
                    <div className="media-thumb-strip">
                      {mediaPreviews.map((src, i) => (
                        <img key={i} src={src} alt={`参考画面 ${i + 1}`} />
                      ))}
                    </div>
                  )}

                  {(creative.title || creative.sourceName) && (
                    <div className="creative-topic" style={{ marginTop: 10 }}>
                      <span className="topic-source topic-source-hot">
                        {creative.sourceName || '参考'}
                      </span>
                      <span>{creative.title || '已导入内容'}</span>
                    </div>
                  )}

                  {/* 统一参考正文框：文稿 / 素材库 / 图片识别 / 视频识别结果都在这里可见可改 */}
                  {(importMode !== 'link' || Boolean(creative.sourceText.trim())) && (
                    <div className="field" style={{ marginTop: 10 }}>
                      <label>参考内容正文（可校对补充）</label>
                      <Textarea
                        value={creative.sourceText}
                        onValueChange={(sourceText) =>
                          setCreative({
                            sourceText,
                            directions: [],
                            selected: null,
                            out: '',
                            stage: 'idle',
                          })
                        }
                        minRows={4}
                        placeholder="粘贴参考文稿，或通过上方图片/视频上传自动识别填入…"
                        isDisabled={directionsLoading || generating || recognizing}
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="panel" style={{ marginTop: 16 }}>
                <div className="panel-head">
                  <h3>
                    <Icon name="layers" className="ic" size={18} /> 结合信息
                  </h3>
                </div>
                <div className="panel-body">
                  <Textarea
                    value={creative.integration}
                    onValueChange={(integration) =>
                      setCreative({
                        integration,
                        directions: [],
                        selected: null,
                        out: '',
                        stage: 'idle',
                      })
                    }
                    placeholder="例如：我们的品牌/产品是什么、核心卖点有哪些，希望如何借势切入传播"
                    minRows={5}
                    isDisabled={directionsLoading || generating}
                  />
                  <Button
                    className="w-full"
                    color="primary"
                    isLoading={directionsLoading}
                    isDisabled={directionsLoading || generating || recognizing}
                    onPress={() => void generateDirections()}
                    style={{ marginTop: 14 }}
                  >
                    AI 生成借势方向
                  </Button>
                </div>
              </div>
            </div>

            <div>
              <div className="panel">
                <div className="panel-head">
                  <h3>
                    <Icon name="spark" className="ic" size={18} /> 借势方向 · 待你确认
                  </h3>
                  <div className="spacer" />
                  {creative.model && <span className="tiny">{creative.model}</span>}
                </div>
                <div className="panel-body">
                  {directionsLoading ? (
                    <AiStreamBox
                      streaming
                      content=""
                      placeholder=""
                      streamingLabel="AI 正在构思 4 个差异化借势方向…"
                      subLabel="借势策划"
                      lines={4}
                      minHeight={168}
                    />
                  ) : creative.directions.length ? (
                    <RadioGroup
                      value={creative.selected === null ? undefined : String(creative.selected)}
                      onValueChange={(value) =>
                        setCreative({
                          selected: Number(value),
                          out: creative.out,
                          stage: creative.stage === 'done' ? 'directionsReady' : creative.stage,
                        })
                      }
                      isDisabled={generating}
                      className="creative-direction-group"
                    >
                      <div className="creative-direction-grid">
                        {creative.directions.map((direction, index) => (
                          <div
                            key={index}
                            className={`creative-direction-card ${creative.selected === index ? 'selected' : ''}`}
                          >
                            <div className="creative-direction-head">
                              <b>方向 {['一', '二', '三', '四'][index]}</b>
                              <Radio value={String(index)} aria-label={`选择方向${index + 1}`} />
                            </div>
                            <div className="creative-direction-content">{direction}</div>
                          </div>
                        ))}
                      </div>
                    </RadioGroup>
                  ) : (
                    <div className="out-box empty">
                      导入参考内容（选题/素材库/链接/文稿/图片/视频）并填写结合信息后，点击「AI 生成借势方向」。
                    </div>
                  )}
                  <div style={{ marginTop: 16 }}>
                    <div className="field">
                      <label>创作要求（可选）</label>
                      <Input
                        value={creative.requirement}
                        onValueChange={(requirement) => setCreative({ requirement })}
                        placeholder="例如：输出适合小红书图文或短视频口播的借势文案"
                        isDisabled={generating || creative.selected === null}
                      />
                    </div>
                    <Button
                      color="primary"
                      className="w-full"
                      isLoading={generating}
                      isDisabled={creative.selected === null || generating || directionsLoading}
                      onPress={() => void generateContent()}
                    >
                      AI 生成借势内容
                    </Button>
                  </div>
                </div>
              </div>

              <div className="panel" style={{ marginTop: 16 }}>
                <div className="panel-head">
                  <h3>
                    <Icon name="pen" className="ic" size={18} /> 借势内容
                  </h3>
                  <div className="spacer" />
                  <Button
                    size="sm"
                    variant="bordered"
                    className="topic-outline-button"
                    isDisabled={!hasOut || generating}
                    onPress={() => {
                      importToPaiban({
                        title: creative.title || '借势文案',
                        content: creative.out,
                        sourceLabel: '来自借势模块',
                      });
                      toast('已导入新媒体排版，可勾选配图并选择主题', 'success');
                    }}
                  >
                    <Icon name="layout" className="ic" size={14} /> 去排版
                  </Button>
                  <Button
                    size="sm"
                    color="primary"
                    isLoading={exporting}
                    isDisabled={!hasOut || exporting}
                    onPress={() => void exportToLibrary()}
                  >
                    <Icon name="archive" className="ic" size={14} /> 存素材库
                  </Button>
                  <Button
                    size="sm"
                    variant="bordered"
                    className="topic-outline-button"
                    isDisabled={!hasOut || exporting}
                    onPress={() => void downloadWord()}
                  >
                    <Icon name="file" className="ic" size={14} /> 导出 Word
                  </Button>
                </div>
                <div className="panel-body">
                  <AiStreamBox
                    streaming={generating || optimizing}
                    content={generating || optimizing ? streamOut : creative.out}
                    placeholder="选择一个借势方向后，填写要求并点击「AI 生成借势内容」。"
                    streamingLabel={
                      streamOut
                        ? 'AI 正在流式生成借势内容…'
                        : optimizing
                          ? 'AI 正在按修改意见优化借势内容…'
                          : 'AI 正在根据选定方向撰写借势内容…'
                    }
                    subLabel="实时生成"
                    lines={5}
                    minHeight={168}
                  />
                  <div className="optimize">
                    <div>
                      <div className="lab">不满意？输入修改意见，AI 即优化</div>
                      <Input
                        aria-label="借势优化意见"
                        value={optimizeHint}
                        onValueChange={setOptimizeHint}
                        placeholder="例：更口语一点，突出产品核心卖点"
                        size="sm"
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="bordered"
                      className="topic-outline-button"
                      isLoading={optimizing}
                      isDisabled={!hasOut || optimizing}
                      onPress={() => void optimizeContent()}
                    >
                      <Icon name="refresh" className="ic" size={14} /> AI 优化
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="panel">
          <div className="panel-head">
            <h3>
              <Icon name="archive" className="ic" size={18} /> 借势表
            </h3>
            <div className="spacer" />
            <Button
              size="sm"
              color="danger"
              isDisabled={!creativeTable.length}
              onPress={() => setClearConfirmOpen(true)}
            >
              <Icon name="trash" className="ic" size={14} /> 清空
            </Button>
          </div>
          <div className="panel-body" style={{ paddingTop: 0 }}>
            <div className="finder-list creative-table-list">
              <div className="finder-head creative-table-head">
                <span>序列</span>
                <span>内容标题</span>
                <span>参考来源</span>
                <span>参考链接</span>
                <span>已存文件</span>
              </div>
              {creativeTable.length ? (
                creativeTable.map((item, index) => (
                  <div className="finder-row creative-table-row" key={item.id}>
                    <span>{index + 1}</span>
                    <span title={item.title}>{item.title}</span>
                    <span title={item.hotTitle}>{item.hotTitle}</span>
                    <span>
                      {item.hotLink ? (
                        <a
                          className="t-link"
                          href={item.hotLink}
                          target="_blank"
                          rel="noreferrer"
                        >
                          打开 ↗
                        </a>
                      ) : (
                        '—'
                      )}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <a
                        className="t-link"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}
                        onClick={() => void downloadWord(item.content, item.fileName)}
                      >
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.fileName}
                        </span>
                        <Icon name="download" className="ic" size={14} style={{ flexShrink: 0 }} />
                      </a>
                      <a
                        className="t-link"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }}
                        onClick={() => {
                          importToPaiban({
                            title: item.title,
                            content: item.content,
                            sourceLabel: `来自借势表 · ${item.title}`,
                          });
                          toast('已导入新媒体排版', 'success');
                        }}
                      >
                        <Icon name="layout" className="ic" size={13} /> 去排版
                      </a>
                    </span>
                  </div>
                ))
              ) : (
                <div className="sucai-empty">
                  <Icon name="archive" className="ic" size={30} />
                  <div>还没有借势记录 · 生成后点「存素材库」即可保存</div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <TopicImportModal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        topics={topics}
        mode="all"
        onSelect={importTopic}
      />

      <LibraryImportModal
        isOpen={libImportOpen}
        onClose={() => setLibImportOpen(false)}
        files={lib}
        allowedKinds={['w', 'x', 'i']}
        excludeFolders={['选题', '排版']}
        defaultFolder="创意"
        title="素材库"
        description="按文件夹浏览选择文稿、分镜表或图片作为借势参考内容"
        onSelect={(file) => void loadFromLibraryFile(file)}
      />

      <Modal isOpen={clearConfirmOpen} onOpenChange={setClearConfirmOpen} size="sm">
        <ModalContent>
          {(onClose) => (
            <>
              <ModalHeader>确认清空借势表</ModalHeader>
              <ModalBody>
                确认清空全部借势表记录吗？已导出到本地素材库中的 Word 文件不会被删除。
              </ModalBody>
              <ModalFooter>
                <Button variant="light" onPress={onClose}>
                  取消
                </Button>
                <Button
                  color="danger"
                  onPress={() => {
                    clearCreativeTable();
                    onClose();
                    toast('借势表记录已清空', 'success');
                  }}
                >
                  确认清空
                </Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>
    </>
  );
}
