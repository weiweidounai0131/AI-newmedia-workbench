import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  Spinner,
  Textarea,
} from '@heroui/react';
import { storeCanvasImage } from '../lib/canvasImages';
import { api, type CanvasAiPlanResp, type WorkflowMode } from '../api/client';
import { useApp, type LibFile } from '../store/appStore';
import { Icon } from '../icons';
import { useToastMsg } from '../lib/ui';
import {
  compressImageFile,
  extractVideoFrames,
  readLocalDocumentText,
} from '../lib/mediaExtract';
import {
  LibraryImportModal,
  RecordImportModal,
  type ImportRecordItem,
} from './ImportModals';

interface RefVisual {
  id: string;
  name: string;
  dataUrl: string;
  source: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  prefillScript?: string;
  prefillTitle?: string;
  currentCanvasName?: string;
  currentNodes?: { id: string; type?: string; data?: Record<string, any> }[];
  currentEdges?: { source: string; target: string }[];
  onApplyPlan: (plan: CanvasAiPlanResp, mode: 'new' | 'append' | 'replace') => void | Promise<void>;
}

const POSTER_PROMPTS = [
  { label: '单张海报', text: '拆分背景、主视觉、主标题和卖点文案，连入图片拼装。' },
  { label: '系列封面', text: '按主题拆分系列封面，统一视觉风格，每张封面独立拼装。' },
];

const OPTIMIZE_PRESETS = [
  '在末尾新增一个品牌/产品收尾镜头，并连线汇入成片合成',
  '把镜头节奏压缩更紧凑，合并冗余分镜并保留全部核心卖点',
  '把全片画面提示词统一升级为高级电影感暖色调与浅景深运镜',
];

const PRESET_PROMPTS = [
  {
    label: '资产定妆 → 全分镜视频 → 成片合成',
    text: '请参考导入的参考视觉风格与输入内容：1）先盘点需要保持一致的核心人物/场景/道具数字资产，各建一个生图定妆节点；2）严格按脚本 1:1 完整保留全部镜头，分别建镜头首帧图节点并连线接入对应数字资产；3）为每个镜头连接 AI 视频生成节点，按脚本实际时长填写 2~10 秒整数时长（短转场/空镜可按需串接「视频裁剪」节点）；4）最后把全部镜头汇入末端「完整成片合成」节点，一键拼接输出完整成片。',
  },
  {
    label: '批量视觉套图工作流（图片）',
    text: '请结合输入内容与参考图风格，先提炼统一视觉风格锚点与核心视觉元素，再拆解出封面图 + 多张系列配图的 AI 生图节点，统一色彩、构图与光影调性。',
  },
  {
    label: '分镜首帧 → 逐镜生视频 → 合并成片',
    text: '请读取输入内容，提炼统一视觉风格锚点，把脚本拆成核心镜头的首帧生图节点，一一连接到 AI 视频生成节点，并在最右侧汇总到一个「视频合成」节点，快速拼接输出完整成片。',
  },
];

export function CanvasAiAssistModal({
  isOpen,
  onClose,
  prefillScript,
  prefillTitle,
  currentCanvasName,
  currentNodes = [],
  currentEdges = [],
  onApplyPlan,
}: Props) {
  const lib = useApp((s) => s.lib);
  const xigaoOut = useApp((s) => s.xigao.out);
  const xigaoTitle = useApp((s) => s.xigao.outTitle || s.xigao.importTitle);
  const xigaoTable = useApp((s) => s.xigaoTable);
  const creativeOut = useApp((s) => s.creative.out);
  const creativeTitle = useApp((s) => s.creative.title);
  const creativeTable = useApp((s) => s.creativeTable);
  const toast = useToastMsg();

  // 模块 1：输入内容（源码格式）
  const [contentTitle, setContentTitle] = useState('');
  const [contentSource, setContentSource] = useState('');
  const [contentOriginTag, setContentOriginTag] = useState('');

  // 模块 2：参考视频 / 参考图片（平级）
  const [refVideoName, setRefVideoName] = useState('');
  const [refVideoDuration, setRefVideoDuration] = useState<number | null>(null);
  const [refVisuals, setRefVisuals] = useState<RefVisual[]>([]);

  // 模块 3：要求
  const [workflowMode, setWorkflowMode] = useState<WorkflowMode>('auto');
  const [instruction, setInstruction] = useState('');
  const hasPoster = currentNodes.some(n => n.type === 'compose');
  const presets = workflowMode === 'poster' ? POSTER_PROMPTS
    : workflowMode === 'video' ? [PRESET_PROMPTS[0], PRESET_PROMPTS[2]] : PRESET_PROMPTS;
  const [aspect, setAspect] = useState('9:16');
  const [applyMode, setApplyMode] = useState<'new' | 'append'>('new');

  // 统一子导入弹窗开关
  const [xigaoModalOpen, setXigaoModalOpen] = useState(false);
  const [creativeModalOpen, setCreativeModalOpen] = useState(false);
  const [libTextModalOpen, setLibTextModalOpen] = useState(false);
  const [libImgModalOpen, setLibImgModalOpen] = useState(false);

  const [extracting, setExtracting] = useState(false);
  const [extractHint, setExtractHint] = useState('');
  const [planning, setPlanning] = useState(false);
  const [optimizeHint, setOptimizeHint] = useState('');
  const [optimizing, setOptimizing] = useState(false);

  const localDocRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);

  // 从「改写 → 去做视频」进入时自动预填内容源码
  useEffect(() => {
    if (isOpen && prefillScript && prefillScript.trim()) {
      setContentSource(prefillScript.trim());
      setContentTitle((prefillTitle || '').trim() || '改写分镜脚本');
      setContentOriginTag('已从改写自动带入');
    }
  }, [isOpen, prefillScript, prefillTitle]);

  const xigaoRecords = useMemo<ImportRecordItem[]>(() => {
    const items: ImportRecordItem[] = [];
    if (xigaoOut.trim()) {
      items.push({
        id: '__current_xigao__',
        title: xigaoTitle || '当前「改写」最新输出',
        content: xigaoOut.trim(),
        subtitle: '当前改写工作台实时内容',
        badge: '最新',
      });
    }
    for (const r of xigaoTable) {
      items.push({
        id: r.id,
        title: r.title,
        content: r.content,
        subtitle: `${r.date} · ${r.platform || '改写表'}`,
      });
    }
    return items;
  }, [xigaoOut, xigaoTitle, xigaoTable]);

  const creativeRecords = useMemo<ImportRecordItem[]>(() => {
    const items: ImportRecordItem[] = [];
    if (creativeOut.trim()) {
      items.push({
        id: '__current_creative__',
        title: creativeTitle || '当前「借势」最新输出',
        content: creativeOut.trim(),
        subtitle: '当前借势工作台实时内容',
        badge: '最新',
      });
    }
    for (const r of creativeTable) {
      items.push({
        id: r.id,
        title: r.title,
        content: r.content,
        subtitle: `${r.date} · 参考：${r.hotTitle || '借势表'}`,
      });
    }
    return items;
  }, [creativeOut, creativeTitle, creativeTable]);

  const handleImportLibText = async (file: LibFile) => {
    setExtracting(true);
    setExtractHint(`正在读取素材库文件「${file.name}」为源码…`);
    try {
      const res = await api.readLibraryWord(file.folder, file.name);
      if (res.error || !res.text?.trim()) throw new Error(res.error || '读取文件内容失败');
      setContentSource(res.text.trim());
      setContentTitle(file.name.replace(/\.(docx|xlsx)$/i, ''));
      setContentOriginTag(`素材库 · ${file.name}`);
      toast(`已导入「${file.name}」`, 'success');
    } catch (e: any) {
      toast(e?.message || '从素材库读取失败', 'danger');
    } finally {
      setExtracting(false);
      setExtractHint('');
    }
  };

  const handleImportLibImage = async (file: LibFile) => {
    setExtracting(true);
    setExtractHint(`正在载入素材库参考图「${file.name}」…`);
    try {
      const dataUrl = await api.readLibraryImageDataUrl(file.folder, file.name);
      setRefVisuals((prev) => [
        ...prev,
        {
          id: `libimg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          dataUrl,
          source: '素材库参考图',
        },
      ].slice(0, 6));
      toast(`已添加参考图「${file.name}」`, 'success');
    } catch (e: any) {
      toast(e?.message || '载入素材库图片失败', 'danger');
    } finally {
      setExtracting(false);
      setExtractHint('');
    }
  };

  const handleUploadLocalDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setExtracting(true);
    setExtractHint(`正在解析本地文件「${file.name}」…`);
    try {
      const text = await readLocalDocumentText(file);
      if (!text) throw new Error('文件内容为空');
      setContentSource(text);
      setContentTitle(file.name.replace(/\.[^.]+$/, ''));
      setContentOriginTag(`本地导入 · ${file.name}`);
      toast(`已导入「${file.name}」`, 'success');
    } catch (err: any) {
      toast(err?.message || '解析文件失败', 'danger');
    } finally {
      setExtracting(false);
      setExtractHint('');
    }
  };

  const handleUploadRefVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setExtracting(true);
    setExtractHint(`正在从参考视频「${file.name}」抽取关键画面帧…`);
    try {
      const { frames, durationSec } = await extractVideoFrames(file, 3, 960);
      setRefVideoName(file.name);
      setRefVideoDuration(Math.round(durationSec));
      const newFrames: RefVisual[] = frames.map((fr, idx) => ({
        id: `vf_${Date.now()}_${idx}`,
        name: fr.name || `${file.name}#帧${idx + 1}`,
        dataUrl: fr.dataUrl,
        source: `视频关键帧 ${idx + 1}`,
      }));
      setRefVisuals((prev) => {
        const keptImgs = prev.filter((item) => !item.source.startsWith('视频关键帧'));
        return [...newFrames, ...keptImgs].slice(0, 6);
      });
      toast(`已载入参考视频「${file.name}」并提取 ${frames.length} 张关键帧`, 'success');
    } catch (err: any) {
      toast(err?.message || '参考视频抽帧失败', 'danger');
    } finally {
      setExtracting(false);
      setExtractHint('');
    }
  };

  const handleUploadRefImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 4);
    e.target.value = '';
    if (!files.length) return;
    setExtracting(true);
    setExtractHint(`正在处理 ${files.length} 张参考图片…`);
    try {
      const added: RefVisual[] = [];
      for (const f of files) {
        const c = await compressImageFile(f, 1024, 0.84);
        added.push({
          id: `fi_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: f.name,
          dataUrl: c.dataUrl,
          source: '参考图片',
        });
      }
      setRefVisuals((prev) => [...prev, ...added].slice(0, 6));
      toast(`已添加 ${added.length} 张参考图片`, 'success');
    } catch (err: any) {
      toast(err?.message || '参考图处理失败', 'danger');
    } finally {
      setExtracting(false);
      setExtractHint('');
    }
  };

  const handleGeneratePlan = async () => {
    if (planning || extracting) return;
    const trimmedContent = contentSource.trim();
    if (!trimmedContent && refVisuals.length === 0 && !instruction.trim()) {
      return toast('请先填入输入内容、上传参考视频/参考图或填写搭建要求', 'warning');
    }
    setPlanning(true);
    try {
      const texts = trimmedContent
        ? [{ title: contentTitle || '输入内容', content: trimmedContent }]
        : [];
      const plan = await api.canvasAiPlan({
        workflowMode,
        instruction: instruction.trim(),
        texts,
        images: refVisuals.map((im) => ({ name: im.name, dataUrl: im.dataUrl })),
        aspect,
      });
      for (const node of plan.nodes) {
        if (node.type === 'image' && node.data?.imageUrl) {
          Object.assign(node.data, await storeCanvasImage(node.data.imageUrl, msg => toast(msg, 'warning')));
        }
      }
      await onApplyPlan(plan, applyMode);
      onClose();
    } catch (err: any) {
      toast(err?.message || String(err) || 'AI 搭建画布失败', 'danger');
    } finally {
      setPlanning(false);
    }
  };

  const handleOptimizeCurrent = async () => {
    const reqText = optimizeHint.trim();
    if (!reqText) {
      toast('请先填写对当前画布的修改意见', 'warning');
      return;
    }
    if (!currentNodes.length) {
      toast('当前画布暂无节点可优化，请先搭建工作流', 'warning');
      return;
    }
    setOptimizing(true);
    try {
      const compactNodes = currentNodes.map((n) => {
        const d = n.data || {};
        return {
          id: n.id,
          type: n.type || 'note',
          title: String(d.title || ''),
          content: typeof d.content === 'string' ? d.content.slice(0, 1000) : undefined,
          prompt: typeof d.prompt === 'string' ? d.prompt.slice(0, 1000) : undefined,
          output: typeof d.output === 'string' ? d.output.slice(0, 600) : undefined,
          aspect: typeof d.aspect === 'string' ? d.aspect : undefined,
          duration: typeof d.duration === 'number' ? d.duration : undefined,
          resolution: typeof d.resolution === 'string' ? d.resolution : undefined,
          generateAudio: typeof d.generateAudio === 'boolean' ? d.generateAudio : undefined,
          transition: typeof d.transition === 'string' ? d.transition : undefined,
          ...(n.type === 'compose' && {
            composePreset: d.composeLayout?.preset || '3:4',
            composeWidth: d.composeLayout?.width || 1080,
            composeHeight: d.composeLayout?.height || 1440,
            composeLayerCount: new Set(currentEdges.filter(e => e.target === n.id &&
              currentNodes.some(src => src.id === e.source && ['image', 'note', 'text'].includes(src.type || '')))
              .map(e => e.source)).size,
          }),
          hasMedia: Boolean(d.imageLocalPath || d.imageUrl || d.composedLocalPath || d.composedDataUrl ||
            d.videoUrl || d.trimmedLocalPath || d.mergedLocalPath),
        };
      });
      const plan = await api.canvasAiOptimize({
        canvasName: currentCanvasName || '当前画布',
        instruction: reqText,
        nodes: compactNodes,
        edges: currentEdges.map((e) => ({ source: e.source, target: e.target })),
        aspect,
      });
      await onApplyPlan(plan, 'replace');
      setOptimizeHint('');
      onClose();
    } catch (err: any) {
      toast(err?.message || String(err) || 'AI 优化当前画布失败', 'danger');
    } finally {
      setOptimizing(false);
    }
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onOpenChange={(open) => {
          if (!open && !planning && !optimizing) onClose();
        }}
        size="3xl"
        scrollBehavior="inside"
      >
        <ModalContent>
          {(modalClose) => (
            <>
              <ModalHeader style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="hb-ai-modal-badge">
                  <Icon name="spark" size={16} />
                </span>
                <div>
                  <div style={{ fontSize: 16, fontWeight: 700 }}>AI 辅助搭流</div>
                  <div className="tiny" style={{ fontWeight: 400, marginTop: 1 }}>
                    导入内容或参考图，搭建海报或短视频工作流
                  </div>
                </div>
              </ModalHeader>

              <ModalBody>
                <div className="hb-seg" role="group" aria-label="工作流模式" style={{ alignSelf: 'flex-start' }}>
                  {(['auto', 'video', 'poster'] as const).map((mode, i) => (
                    <button key={mode} type="button" disabled={planning} aria-pressed={workflowMode === mode}
                      className={`hb-seg-btn ${mode === workflowMode ? 'active' : ''}`}
                      onClick={() => {
                        if (mode === workflowMode) return;
                        if (presets.some(p => p.text === instruction)) setInstruction('');
                        setWorkflowMode(mode);
                        setAspect(mode === 'poster' ? '3:4' : '9:16');
                      }}>{['自动判断', '短视频', '海报拼装'][i]}</button>
                  ))}
                </div>
                {/* 隐藏文件选择器 */}
                <input
                  ref={localDocRef}
                  type="file"
                  accept=".xlsx,.docx,.doc,.txt,.md,.csv"
                  hidden
                  onChange={handleUploadLocalDoc}
                />
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/*"
                  hidden
                  onChange={handleUploadRefVideo}
                />
                <input
                  ref={imgInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={handleUploadRefImages}
                />

                {/* ============ 模块 1：输入内容（源码格式） ============ */}
                <div className="hb-ai-sec">
                  <div className="hb-ai-sec-head">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <strong>1. 输入内容</strong>
                      {contentOriginTag && <span className="hb-ai-origin-pill">{contentOriginTag}</span>}
                    </div>
                    <div className="hb-ai-import-bar">
                      <Button
                        size="sm"
                        variant="bordered"
                        className="topic-outline-button"
                        isDisabled={extracting || planning}
                        onPress={() => setXigaoModalOpen(true)}
                      >
                        <Icon name="pen" size={13} /> 改写表
                      </Button>
                      <Button
                        size="sm"
                        variant="bordered"
                        className="topic-outline-button"
                        isDisabled={extracting || planning}
                        onPress={() => setCreativeModalOpen(true)}
                      >
                        <Icon name="spark" size={13} /> 借势表
                      </Button>
                      <Button
                        size="sm"
                        variant="bordered"
                        className="topic-outline-button"
                        isDisabled={extracting || planning}
                        onPress={() => setLibTextModalOpen(true)}
                      >
                        <Icon name="archive" size={13} /> 素材库
                      </Button>
                      <Button
                        size="sm"
                        variant="bordered"
                        className="topic-outline-button"
                        isDisabled={extracting || planning}
                        onPress={() => localDocRef.current?.click()}
                      >
                        <Icon name="upload" size={13} /> 本地导入
                      </Button>
                      {contentSource.trim() && (
                        <Button
                          size="sm"
                          variant="light"
                          isDisabled={planning}
                          onPress={() => {
                            setContentSource('');
                            setContentTitle('');
                            setContentOriginTag('');
                          }}
                        >
                          清空
                        </Button>
                      )}
                    </div>
                  </div>

                  <Textarea
                    className="hb-ai-script-source"
                    minRows={5}
                    maxRows={10}
                    value={contentSource}
                    onValueChange={(v) => {
                      setContentSource(v);
                      if (!v.trim()) setContentOriginTag('');
                    }}
                    placeholder="在此粘贴分镜脚本源码、图文文案或大纲，或点击右上角「改写表 / 借势表 / 素材库 / 本地导入」…"
                    isDisabled={planning}
                  />
                </div>

                {/* ============ 模块 2：参考视频 / 参考图片（平级） ============ */}
                <div className="hb-ai-sec">
                  <div className="hb-ai-sec-head">
                    <strong>2. 参考视频 / 参考图片</strong>
                    <div className="hb-ai-import-bar">
                      <Button
                        size="sm"
                        variant="bordered"
                        className="topic-outline-button"
                        isDisabled={extracting || planning}
                        onPress={() => setLibImgModalOpen(true)}
                      >
                        <Icon name="archive" size={13} /> 素材库
                      </Button>
                      {(refVideoName || refVisuals.length > 0) && (
                        <Button
                          size="sm"
                          variant="light"
                          color="danger"
                          isDisabled={planning}
                          onPress={() => {
                            setRefVideoName('');
                            setRefVideoDuration(null);
                            setRefVisuals([]);
                          }}
                        >
                          清除全部
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* 参考视频 & 参考图片完全平级双卡 */}
                  <div className="media-upload-grid">
                    <button
                      type="button"
                      className="media-upload-card is-video"
                      disabled={extracting || planning}
                      onClick={() => videoInputRef.current?.click()}
                    >
                      <Icon name="video" size={20} />
                      <strong>
                        {refVideoName
                          ? `已选视频：${refVideoName}${refVideoDuration ? `（${refVideoDuration}s）` : ''}`
                          : '上传参考视频'}
                      </strong>
                      <span>支持 MP4 / MOV / WebM，自动抽帧分析视频画风</span>
                    </button>

                    <button
                      type="button"
                      className="media-upload-card"
                      disabled={extracting || planning}
                      onClick={() => imgInputRef.current?.click()}
                    >
                      <Icon name="image" size={20} />
                      <strong>上传参考图片</strong>
                      <span>支持 1~6 张风格参考图 / 角色设定图 / 海报样图</span>
                    </button>
                  </div>

                  {extracting && (
                    <div className="media-recog-status">
                      <Spinner size="sm" />
                      <span>{extractHint || '正在处理参考素材…'}</span>
                    </div>
                  )}

                  {refVisuals.length > 0 && (
                    <div className="hb-ai-img-grid">
                      {refVisuals.map((im) => (
                        <div key={im.id} className="hb-ai-img-item">
                          <img src={im.dataUrl} alt={im.name} />
                          <span className="hb-ai-img-cap" title={im.name}>
                            {im.source}
                          </span>
                          <button
                            type="button"
                            className="hb-ai-img-del"
                            onClick={() =>
                              setRefVisuals((prev) => prev.filter((x) => x.id !== im.id))
                            }
                            aria-label="移除该参考图"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* ============ 模块 3：要求 ============ */}
                <div className="hb-ai-sec">
                  <div className="hb-ai-sec-head">
                    <strong>3. 要求</strong>
                    <div className="hb-ai-presets">
                      {presets.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          className="hb-ai-preset-btn"
                          onClick={() => setInstruction(p.text)}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <Textarea
                    minRows={3}
                    maxRows={6}
                    value={instruction}
                    onValueChange={setInstruction}
                    placeholder={workflowMode === 'poster' ? '描述海报主题、画幅和图层，例如背景、Logo、标题文案…' : '描述工作流目标，或选择上方模板…'}
                    isDisabled={planning}
                  />

                  <div className="hb-ai-options-row">
                    <div className="hb-ai-opt">
                      <span className="tiny">默认画面比例：</span>
                      <div className="hb-seg">
                        {(workflowMode === 'video' ? ['9:16', '16:9', '1:1'] : ['9:16', '16:9', '1:1', '3:4', '4:3']).map((r) => (
                          <button
                            key={r}
                            type="button"
                            className={`hb-seg-btn ${aspect === r ? 'active' : ''}`}
                            onClick={() => setAspect(r)}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="hb-ai-opt">
                      <span className="tiny">生成方式：</span>
                      <div className="hb-seg">
                        <button
                          type="button"
                          className={`hb-seg-btn ${applyMode === 'new' ? 'active' : ''}`}
                          onClick={() => setApplyMode('new')}
                        >
                          新建画布
                        </button>
                        <button
                          type="button"
                          className={`hb-seg-btn ${applyMode === 'append' ? 'active' : ''}`}
                          onClick={() => setApplyMode('append')}
                        >
                          追加到当前画布
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 模块 4：基于现有画布的 AI 优化（保留既有未删节点与已生成资产） */}
                {currentNodes.length > 0 && (
                  <div className="hb-ai-section hb-ai-optimize-section">
                    <div className="hb-ai-section-head">
                      <div className="hb-ai-section-title">
                        <strong>AI 优化当前画布</strong>
                        <span className="hb-ai-origin-pill">
                          {currentCanvasName || '当前画布'} · {currentNodes.length} 个节点
                        </span>
                      </div>
                      <span className="tiny" style={{ color: 'var(--text-3)' }}>
                        增量增删改节点与连线，已生成的图/视频无损保留
                      </span>
                    </div>
                    <div className="hb-ai-presets">
                      {(hasPoster ? ['增加独立副标题图层', '将主标题水平居中', '把 Logo 移到左上角'] : OPTIMIZE_PRESETS).map((tip) => (
                        <button
                          key={tip}
                          type="button"
                          className="hb-ai-preset-btn"
                          onClick={() => setOptimizeHint(tip)}
                        >
                          {tip}
                        </button>
                      ))}
                    </div>
                    <div className="hb-ai-optimize-row">
                      <Input
                        size="sm"
                        aria-label="对当前画布的 AI 修改意见"
                        value={optimizeHint}
                        onValueChange={setOptimizeHint}
                        isDisabled={planning || optimizing}
                        placeholder={hasPoster ? '例：标题改为白色，增加一条卖点文案…' : '例：把镜头二改为夜景特写…'}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey && optimizeHint.trim() && !planning && !optimizing) {
                            e.preventDefault();
                            void handleOptimizeCurrent();
                          }
                        }}
                      />
                      <Button
                        size="sm"
                        color="primary"
                        variant="flat"
                        isLoading={optimizing}
                        isDisabled={planning || optimizing || !optimizeHint.trim()}
                        onPress={() => void handleOptimizeCurrent()}
                        style={{ flexShrink: 0 }}
                      >
                        {!optimizing && <Icon name="refresh" size={13} />}
                        <span>{optimizing ? '正在优化画布…' : 'AI 优化当前画布'}</span>
                      </Button>
                    </div>
                  </div>
                )}
              </ModalBody>

              <ModalFooter>
                <Button variant="light" isDisabled={planning || optimizing} onPress={modalClose}>
                  取消
                </Button>
                <Button
                  color="primary"
                  isLoading={planning}
                  isDisabled={extracting || planning || optimizing}
                  onPress={() => void handleGeneratePlan()}
                >
                  {!planning && <Icon name="spark" size={14} />}
                  <span>{planning ? 'AI 正在分析并搭建工作流…' : 'AI 自动搭建工作流'}</span>
                </Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>

      {/* 全站统一样式的子导入弹窗 */}
      <RecordImportModal
        isOpen={xigaoModalOpen}
        onClose={() => setXigaoModalOpen(false)}
        title="改写表"
        description="选择最新改写结果或历史改写记录，导入为源码内容"
        emptyText="改写表暂无可导入内容，请先在「改写」模块生成内容"
        items={xigaoRecords}
        onSelect={(item) => {
          setContentSource(item.content);
          setContentTitle(item.title);
          setContentOriginTag(`改写表 · ${item.title}`);
          toast(`已导入「${item.title}」`, 'success');
        }}
      />

      <RecordImportModal
        isOpen={creativeModalOpen}
        onClose={() => setCreativeModalOpen(false)}
        title="借势表"
        description="选择最新借势结果或历史借势记录，导入为源码内容"
        emptyText="借势表暂无可导入内容，请先在「借势」模块生成内容"
        items={creativeRecords}
        onSelect={(item) => {
          setContentSource(item.content);
          setContentTitle(item.title);
          setContentOriginTag(`借势表 · ${item.title}`);
          toast(`已导入「${item.title}」`, 'success');
        }}
      />

      <LibraryImportModal
        isOpen={libTextModalOpen}
        onClose={() => setLibTextModalOpen(false)}
        files={lib}
        allowedKinds={['w', 'x']}
        excludeFolders={['图片', '排版', '选题']}
        title="素材库"
        description="按文件夹目录浏览并选择素材库中的分镜表（.xlsx）或文稿（.docx）"
        onSelect={(file) => void handleImportLibText(file)}
      />

      <LibraryImportModal
        isOpen={libImgModalOpen}
        onClose={() => setLibImgModalOpen(false)}
        files={lib}
        allowedKinds={['i']}
        defaultFolder="图片"
        title="素材库"
        description="选择素材库「图片」目录中的图片作为视觉风格参考"
        onSelect={(file) => void handleImportLibImage(file)}
      />
    </>
  );
}
