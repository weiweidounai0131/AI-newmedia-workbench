import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Handle,
  MarkerType,
  Position,
  addEdge,
  useNodes,
  useEdges,
  useReactFlow,
  type Connection,
  type Edge,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { convertFileSrc } from '@tauri-apps/api/core';
import { Button, Spinner } from '@heroui/react';
import { api, type CanvasAiPlanResp, type CanvasDocument } from '../api/client';
import { isTauriRuntime } from '../api/tauriBridge';
import { consumeCanvasAiPrefill, setView, useApp } from '../store/appStore';
import { Icon } from '../icons';
import { useToastMsg } from '../lib/ui';
import { imageNodeUrl, referenceData, storeCanvasImage } from '../lib/canvasImages';
import { applyComposePlan, defaultLayout, syncComposeLayers, type Layout } from '../lib/canvasCompose';
import { CanvasComposeEditorModal, LayerList, Preset, type ComposeAction } from '../components/CanvasComposeEditorModal';
import { CanvasAiAssistModal } from '../components/CanvasAiAssistModal';

// ═══════════════════════════════════════════════════════════════════════════
// 类型定义
// ═══════════════════════════════════════════════════════════════════════════

import {
  canvasRuntime, uid, composeSources, composeUrl, sameInputs,
  type CanvasNodeKind, type CanvasNodeData, type FlowNode, type UpstreamInfo,
} from '../store/canvasRuntime';
export type { CanvasNodeData, CanvasNodeKind } from '../store/canvasRuntime';

interface CanvasActions {
  updateNode: (id: string, patch: Partial<CanvasNodeData>) => void;
  deleteNode: (id: string) => void;
  disconnectEdge: (sourceId: string, targetId: string) => void;
  runText: (id: string) => Promise<boolean>;
  runImage: (id: string) => Promise<boolean>;
  runVideo: (id: string) => Promise<boolean>;
  runTrim: (id: string) => Promise<boolean>;
  runCompose: (id: string, action?: ComposeAction) => Promise<boolean>;
  runMerge: (id: string) => Promise<boolean>;
  getUpstream: (id: string) => UpstreamInfo;
  copyText: (text: string) => void;
  openImageLightbox: (src: string, title?: string) => void;
  saveImage: (title: string, dataUrl: string) => void;
  saveVideo: (title: string, videoUrl: string) => void;
  videoConfigured: boolean;
  videoModelLabel: string;
  textModelLabel: string;
  imageModelLabel: string;
  activeAutoNodeId: string;
}

const CanvasActionsContext = createContext<CanvasActions | null>(null);

function useCanvasActions(): CanvasActions {
  const ctx = useContext(CanvasActionsContext);
  if (!ctx) throw new Error('CanvasActionsContext unavailable');
  return ctx;
}

function NodeHeader({
  id,
  kind,
  icon,
  title,
  badge,
}: {
  id: string;
  kind: CanvasNodeKind;
  icon: string;
  title: string;
  badge?: string;
}) {
  const { updateNode, deleteNode } = useCanvasActions();
  return (
    <div className={`hb-node-head hb-kind-${kind}`}>
      <span className="hb-node-icon">
        <Icon name={icon} size={14} />
      </span>
      <input
        className="hb-node-title nodrag nopan"
        value={title}
        onChange={(e) => updateNode(id, { title: e.target.value })}
        aria-label="节点标题"
      />
      {badge && <span className="hb-node-badge">{badge}</span>}
      <button
        type="button"
        className="hb-icon-btn nodrag nopan"
        title="删除节点"
        onClick={() => deleteNode(id)}
      >
        <Icon name="x" size={13} />
      </button>
    </div>
  );
}

function NoteNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { updateNode, copyText } = useCanvasActions();
  const text = data.content || '';
  return (
    <div className={`hb-node hb-node-note ${selected ? 'is-selected' : ''}`}>
      <NodeHeader id={id} kind="note" icon="note" title={data.title || '灵感便签'} badge="输入" />
      <div className="hb-node-body">
        <textarea
          className="hb-textarea hb-textarea-note nodrag nopan nowheel"
          rows={5}
          placeholder="写下你的选题思路、脚本要点或画面想法… 拖出右侧连线即可传给下游文本/图片/视频节点。"
          value={text}
          onChange={(e) => updateNode(id, { content: e.target.value })}
        />
        <div className="hb-node-foot">
          <span className="hb-meta-hint">{text.trim().length} 字</span>
          {text.trim() && (
            <button
              type="button"
              className="hb-mini-btn nodrag nopan"
              onClick={() => copyText(text)}
            >
              <Icon name="copy" size={12} /> 复制
            </button>
          )}
        </div>
      </div>
      <Handle type="source" position={Position.Right} className="hb-handle hb-handle-out" />
    </div>
  );
}

function TextNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { updateNode, runText, getUpstream, copyText, textModelLabel, activeAutoNodeId } = useCanvasActions();
  const upstream = getUpstream(id);
  const busy = Boolean(data.busy);
  return (
    <div className={`hb-node hb-node-text ${selected ? 'is-selected' : ''} ${activeAutoNodeId === id ? 'is-autorun' : ''}`}>
      <Handle type="target" position={Position.Left} className="hb-handle hb-handle-in" />
      <NodeHeader
        id={id}
        kind="text"
        icon="spark"
        title={data.title || 'AI 文本'}
        badge={data.model || textModelLabel}
      />
      <div className="hb-node-body">
        {upstream.texts.length > 0 && (
          <div className="hb-upstream-pill">
            已接入 {upstream.texts.length} 条上游文案
          </div>
        )}
        <textarea
          className="hb-textarea nodrag nopan nowheel"
          rows={3}
          placeholder="输入改写/扩写/分镜提示词指令…"
          value={data.prompt || ''}
          onChange={(e) => updateNode(id, { prompt: e.target.value })}
        />
        <div className="hb-action-row">
          <Button
            size="sm"
            color="primary"
            className="nodrag nopan hb-run-btn"
            isLoading={busy}
            onPress={() => runText(id)}
          >
            {!busy && <Icon name="play" size={12} />}
            <span>{busy ? '生成中…' : '生成文本'}</span>
          </Button>
          {data.output && (
            <button
              type="button"
              className="hb-mini-btn nodrag nopan"
              onClick={() => copyText(data.output || '')}
            >
              <Icon name="copy" size={12} /> 复制
            </button>
          )}
        </div>
        {data.error && <div className="hb-error-box">{data.error}</div>}
        <textarea
          className="hb-textarea hb-textarea-out nodrag nopan nowheel"
          rows={4}
          placeholder="生成结果会显示在这里（可直接修改，并自动传给下游节点）"
          value={data.output || ''}
          onChange={(e) => updateNode(id, { output: e.target.value })}
        />
      </div>
      <Handle type="source" position={Position.Right} className="hb-handle hb-handle-out" />
    </div>
  );
}

function ImageNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { updateNode, runImage, getUpstream, openImageLightbox, saveImage, imageModelLabel, activeAutoNodeId } =
    useCanvasActions();
  const imageUrl = imageNodeUrl(data);
  const toast = useToastMsg();
  const fileRef = useRef<HTMLInputElement>(null);
  const upstream = getUpstream(id);
  const busy = Boolean(data.busy);
  const aspect = data.aspect || '16:9';

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    updateNode(id, { busy: true });
    reader.onerror = () => updateNode(id, { busy: false, error: '图片读取失败' });
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const stored = await storeCanvasImage(reader.result, msg => toast(msg, 'warning'));
        updateNode(id, { ...stored, busy: false, error: '' });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div className={`hb-node hb-node-image ${selected ? 'is-selected' : ''} ${activeAutoNodeId === id ? 'is-autorun' : ''}`}>
      <Handle type="target" position={Position.Left} className="hb-handle hb-handle-in" />
      <NodeHeader
        id={id}
        kind="image"
        icon="image"
        title={data.title || 'AI 图片'}
        badge={data.model || imageModelLabel}
      />
      <div className="hb-node-body">
        {(upstream.texts.length > 0 || upstream.images.length > 0) && (
          <div className="hb-upstream-pill">
            {upstream.texts.length > 0 ? `上游提示词 ×${upstream.texts.length}` : ''}
            {upstream.texts.length > 0 && upstream.images.length > 0 ? ' · ' : ''}
            {upstream.images.length > 0 ? `参考图 ×${upstream.images.length}` : ''}
          </div>
        )}
        <textarea
          className="hb-textarea nodrag nopan nowheel"
          rows={2}
          placeholder={
            upstream.texts.length > 0
              ? '可选：补充画面风格或细节（留空则直接使用上游文案）'
              : '输入画面描述，或直接点击下方「上传图片」作为参考帧'
          }
          value={data.prompt || ''}
          onChange={(e) => updateNode(id, { prompt: e.target.value })}
        />
        <div className="hb-param-row nodrag nopan">
          <div className="hb-seg">
            {(['16:9', '9:16', '1:1'] as const).map((r) => (
              <button
                key={r}
                type="button"
                className={`hb-seg-btn ${aspect === r ? 'active' : ''}`}
                onClick={() => updateNode(id, { aspect: r })}
              >
                {r}
              </button>
            ))}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={handleUpload}
          />
          <button
            type="button"
            className="hb-mini-btn"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            <Icon name="upload" size={12} /> 上传
          </button>
        </div>

        <div className="hb-action-row">
          <Button
            size="sm"
            color="primary"
            className="nodrag nopan hb-run-btn"
            isLoading={busy}
            onPress={() => runImage(id)}
          >
            {!busy && <Icon name="wand" size={12} />}
            <span>{busy ? '绘图中…' : 'AI 生成图片'}</span>
          </Button>
          {imageUrl && (
            <>
              <button
                type="button"
                className="hb-mini-btn nodrag nopan"
                title="保存 PNG"
                onClick={() => saveImage(data.title || '画布图片', imageUrl)}
              >
                <Icon name="download" size={12} /> 保存
              </button>
              <button
                type="button"
                className="hb-mini-btn nodrag nopan"
                title="清空图片"
                onClick={() => updateNode(id, { imageUrl: '', imageLocalPath: undefined })}
              >
                清空
              </button>
            </>
          )}
        </div>

        {data.error && <div className="hb-error-box">{data.error}</div>}

        {imageUrl ? (
          <div
            className="hb-media-frame nodrag nopan"
            onClick={() => openImageLightbox(imageUrl, data.title)}
            title="点击放大查看"
          >
            <img src={imageUrl} alt={data.title || '画布图片'} className="hb-img-preview" />
          </div>
        ) : (
          <div className="hb-media-empty">
            <Icon name="image" size={20} />
            <span>生成或上传图片后，可连线传给视频节点作首帧</span>
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Right} className="hb-handle hb-handle-out" />
    </div>
  );
}

function VideoNode({ id, data, selected }: NodeProps<FlowNode>) {
  const {
    updateNode,
    runVideo,
    getUpstream,
    saveVideo,
    videoConfigured,
    videoModelLabel,
    activeAutoNodeId,
  } = useCanvasActions();
  const upstream = getUpstream(id);
  const busy = Boolean(data.busy);
  const aspect = data.aspect || '16:9';
  const duration = data.duration || 5;
  const resolution = data.resolution || '720p';
  const generateAudio = Boolean(data.generateAudio);

  return (
    <div className={`hb-node hb-node-video ${selected ? 'is-selected' : ''} ${activeAutoNodeId === id ? 'is-autorun' : ''}`}>
      <Handle type="target" position={Position.Left} className="hb-handle hb-handle-in" />
      <NodeHeader
        id={id}
        kind="video"
        icon="video"
        title={data.title || 'AI 视频'}
        badge={data.model || videoModelLabel}
      />
      <div className="hb-node-body">
        {(upstream.texts.length > 0 || upstream.images.length > 0 || upstream.assetImages.length > 0) && (
          <div className="hb-upstream-pill">
            {upstream.images.length > 0 ? `首帧图 ×${upstream.images.length}` : ''}
            {upstream.images.length > 0 && upstream.assetImages.length > 0 ? ' + ' : ''}
            {upstream.assetImages.length > 0 ? `自动透传资产 ×${upstream.assetImages.length}` : ''}
            {(upstream.images.length > 0 || upstream.assetImages.length > 0) && upstream.texts.length > 0
              ? ' · '
              : ''}
            {upstream.texts.length > 0 ? `文本 ×${upstream.texts.length}` : ''}
          </div>
        )}

        <textarea
          className="hb-textarea nodrag nopan nowheel"
          rows={2}
          placeholder="描述镜头运动与画面动态（已自动携带首帧与关联数字资产图）…"
          value={data.prompt || ''}
          onChange={(e) => updateNode(id, { prompt: e.target.value })}
        />

        <input
          className="hb-ref-url-input nodrag nopan"
          value={data.refImageUrl || ''}
          onChange={(e) => updateNode(id, { refImageUrl: e.target.value })}
          placeholder="可选：额外补充公网参考图 URL（上游图已自动直链上传）"
          aria-label="公网参考图 URL"
        />

        <div className="hb-video-params nodrag nopan">
          <div className="hb-seg">
            {(['16:9', '9:16', '1:1'] as const).map((r) => (
              <button
                key={r}
                type="button"
                className={`hb-seg-btn ${aspect === r ? 'active' : ''}`}
                onClick={() => updateNode(id, { aspect: r })}
              >
                {r}
              </button>
            ))}
          </div>
          <div className="hb-seg">
            {[3, 4, 5, 8, 10].map((d) => (
              <button
                key={d}
                type="button"
                className={`hb-seg-btn ${duration === d ? 'active' : ''}`}
                onClick={() => updateNode(id, { duration: d })}
              >
                {d}s
              </button>
            ))}
          </div>
          <label className="hb-dur-custom" title="自定义生成秒数">
            <input
              type="number"
              min={2}
              max={15}
              step={1}
              value={duration}
              onChange={(e) => {
                const v = Math.max(2, Math.min(15, Math.round(Number(e.target.value) || 5)));
                updateNode(id, { duration: v });
              }}
            />
            <span>秒</span>
          </label>
          <select
            className="hb-mini-sel"
            value={resolution}
            aria-label="分辨率"
            onChange={(e) =>
              updateNode(id, { resolution: e.target.value as '480p' | '720p' | '1080p' })
            }
          >
            <option value="480p">480p</option>
            <option value="720p">720p</option>
            <option value="1080p">1080p</option>
          </select>
          <label className="hb-audio-toggle" title="原生音画同步开关">
            <input
              type="checkbox"
              checked={generateAudio}
              onChange={(e) => updateNode(id, { generateAudio: e.target.checked })}
            />
            <span>音频</span>
          </label>
        </div>

        <div className="hb-action-row">
          <Button
            size="sm"
            color="primary"
            className="nodrag nopan hb-run-btn"
            isLoading={busy}
            onPress={() => runVideo(id)}
          >
            {!busy && <Icon name="play" size={12} />}
            <span>{busy ? '渲染中…' : '生成视频'}</span>
          </Button>
          {data.videoUrl && (
            <button
              type="button"
              className="hb-mini-btn nodrag nopan"
              onClick={() => saveVideo(data.title || 'AI视频', data.videoUrl!)}
            >
              <Icon name="download" size={12} /> 保存 MP4
            </button>
          )}
        </div>

        {!videoConfigured && !busy && !data.videoUrl && (
          <div className="hb-config-tip nodrag nopan">
            <span>请先在设置中配置视频生成模型</span>
            <button type="button" onClick={() => setView('settings')}>
              去设置 →
            </button>
          </div>
        )}

        {busy && (
          <div className="hb-progress-box">
            <div className="hb-progress-head">
              <Spinner size="sm" />
              <span>{data.statusText || '任务提交中…'}</span>
              <strong>{data.progress ?? 12}%</strong>
            </div>
            <div className="hb-progress-track">
              <div
                className="hb-progress-bar"
                style={{ width: `${Math.max(8, data.progress ?? 12)}%` }}
              />
            </div>
          </div>
        )}

        {data.error && <div className="hb-error-box">{data.error}</div>}

        {data.videoUrl ? (
          <div className="hb-media-frame hb-video-frame nodrag nopan">
            <video
              src={data.videoUrl}
              controls
              playsInline
              loop
              className="hb-video-preview"
            />
          </div>
        ) : (
          !busy && (
            <div className="hb-media-empty">
              <Icon name="video" size={20} />
              <span>支持文生视频 / 首帧图生视频</span>
            </div>
          )
        )}
      </div>
      <Handle type="source" position={Position.Right} className="hb-handle hb-handle-out" />
    </div>
  );
}

function TrimNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { updateNode, deleteNode, runTrim, getUpstream, saveVideo, activeAutoNodeId } = useCanvasActions();
  const upstream = getUpstream(id);
  const busy = Boolean(data.busy);
  const mode: 'manual' | 'ai' = data.trimMode === 'ai' ? 'ai' : 'manual';
  const startSec = typeof data.trimStart === 'number' ? data.trimStart : 0;
  const endSec = typeof data.trimEnd === 'number' ? data.trimEnd : 3;
  const sourceClip = upstream.videos[0];

  const previewSrc = useMemo(() => {
    const local = (data.trimmedLocalPath || '').trim();
    if (!local) return '';
    if (local.startsWith('http://') || local.startsWith('https://') || local.startsWith('blob:')) return local;
    try {
      return isTauriRuntime() ? convertFileSrc(local) : local;
    } catch {
      return local;
    }
  }, [data.trimmedLocalPath]);

  return (
    <div className={`hb-node hb-node-trim ${selected ? 'is-selected' : ''} ${activeAutoNodeId === id ? 'is-autorun' : ''}`}>
      <Handle type="target" position={Position.Left} className="hb-handle hb-handle-in" />
      <div className="hb-node-head hb-kind-trim">
        <span className="hb-node-icon">
          <Icon name="scissors" size={14} />
        </span>
        <input
          className="hb-node-title nodrag nopan"
          value={data.title || ''}
          placeholder="视频裁剪"
          onChange={(e) => updateNode(id, { title: e.target.value })}
          aria-label="裁剪节点标题"
        />
        <span className="hb-node-badge">FFmpeg 精剪</span>
        <button
          type="button"
          className="hb-icon-btn nodrag nopan"
          title="删除节点"
          onClick={() => deleteNode(id)}
        >
          <Icon name="x" size={13} />
        </button>
      </div>

      <div className="hb-node-body">
        <div className="hb-upstream-pill">
          {sourceClip ? `已连入：${sourceClip.title}` : '请把上游「AI 视频」连线到左侧'}
        </div>

        <div className="hb-controls-row nodrag nopan">
          <div className="hb-seg">
            <button
              type="button"
              className={`hb-seg-btn ${mode === 'manual' ? 'active' : ''}`}
              onClick={() => updateNode(id, { trimMode: 'manual' })}
            >
              精确秒数
            </button>
            <button
              type="button"
              className={`hb-seg-btn ${mode === 'ai' ? 'active' : ''}`}
              onClick={() => updateNode(id, { trimMode: 'ai' })}
            >
              AI 要求裁剪
            </button>
          </div>
        </div>

        {mode === 'manual' ? (
          <div className="hb-trim-range nodrag nopan">
            <label>
              <span>保留从</span>
              <input
                type="number"
                min={0}
                max={30}
                step={0.1}
                value={startSec}
                onChange={(e) => updateNode(id, { trimStart: Math.max(0, Number(e.target.value) || 0) })}
              />
              <span>秒</span>
            </label>
            <span className="tiny">~</span>
            <label>
              <span>到</span>
              <input
                type="number"
                min={0.5}
                max={30}
                step={0.1}
                value={endSec}
                onChange={(e) => updateNode(id, { trimEnd: Math.max(0.5, Number(e.target.value) || 3) })}
              />
              <span>秒</span>
            </label>
          </div>
        ) : (
          <textarea
            className="hb-textarea nodrag nopan nowheel"
            rows={2}
            placeholder="例：保留前 2.5 秒 / 去掉开头 1 秒静止画面，只保留抱妈妈的那段…"
            value={data.prompt || ''}
            onChange={(e) => updateNode(id, { prompt: e.target.value })}
          />
        )}

        <div className="hb-node-actions">
          <Button
            size="sm"
            color="primary"
            className="hb-run-btn nodrag nopan"
            isLoading={busy}
            isDisabled={busy || !sourceClip}
            onPress={() => runTrim(id)}
          >
            {!busy && <Icon name="scissors" size={12} />}
            <span>{busy ? '正在裁剪…' : mode === 'ai' ? 'AI 智能裁剪' : '执行裁剪'}</span>
          </Button>
          {data.trimmedLocalPath && (
            <button
              type="button"
              className="hb-mini-btn nodrag nopan"
              onClick={() => saveVideo(data.title || '裁剪视频', data.trimmedLocalPath!)}
            >
              <Icon name="download" size={12} /> 保存
            </button>
          )}
        </div>

        {data.error && <div className="hb-error-box">{data.error}</div>}

        {previewSrc ? (
          <div className="hb-media-frame hb-video-frame nodrag nopan">
            <video key={previewSrc} src={previewSrc} controls playsInline className="hb-video-preview" />
            <div className="hb-merge-meta tiny">
              {typeof data.trimmedOriginalSec === 'number' && typeof data.trimmedDurationSec === 'number'
                ? `原 ${data.trimmedOriginalSec.toFixed(1)}s → 精剪 ${data.trimmedDurationSec.toFixed(1)}s`
                : '已完成裁剪'}
              {data.trimmedReason ? ` · ${data.trimmedReason}` : ''}
            </div>
          </div>
        ) : (
          !busy && (
            <div className="hb-media-empty">
              <Icon name="scissors" size={18} />
              <span>裁剪后自动输出到下游「完整成片合成」</span>
            </div>
          )
        )}
      </div>
      <Handle type="source" position={Position.Right} className="hb-handle hb-handle-out" />
    </div>
  );
}

function MergeNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { updateNode, deleteNode, disconnectEdge, runMerge, saveVideo, activeAutoNodeId } = useCanvasActions();
  const allNodes = useNodes<FlowNode>();
  const allEdges = useEdges();
  const busy = Boolean(data.busy);
  const aspect = data.aspect || '9:16';
  const transition = data.transition || 'cut';

  // 汇总并排序所有连入的上游视频/裁剪节点（默认按画布纵向顺序 y，再叠加用户自定义顺序）
  const orderedClips = useMemo(() => {
    const incomingIds = allEdges.filter((e) => e.target === id).map((e) => e.source);
    const seen = new Set<string>();
    const raw = incomingIds
      .filter((sid) => {
        if (seen.has(sid)) return false;
        seen.add(sid);
        return true;
      })
      .map((sid) => allNodes.find((n) => n.id === sid))
      .filter((n): n is FlowNode => Boolean(n && (n.type === 'video' || n.type === 'trim' || n.type === 'merge')));

    const customOrder = Array.isArray(data.clipOrder) ? data.clipOrder : [];
    const rank = new Map<string, number>();
    customOrder.forEach((cid, i) => rank.set(cid, i));

    return [...raw].sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id)! : 10_000 + (a.position?.y || 0);
      const rb = rank.has(b.id) ? rank.get(b.id)! : 10_000 + (b.position?.y || 0);
      return ra - rb;
    });
  }, [allEdges, allNodes, id, data.clipOrder]);

  const readyCount = orderedClips.filter((n) =>
    Boolean((n.data.trimmedLocalPath || n.data.mergedLocalPath || n.data.videoUrl || '').trim()),
  ).length;

  const moveClip = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= orderedClips.length) return;
    const ids = orderedClips.map((c) => c.id);
    const tmp = ids[index];
    ids[index] = ids[nextIdx];
    ids[nextIdx] = tmp;
    updateNode(id, { clipOrder: ids });
  };

  const previewSrc = useMemo(() => {
    const local = (data.mergedLocalPath || '').trim();
    if (!local) return (data.videoUrl || '').trim();
    if (local.startsWith('http://') || local.startsWith('https://') || local.startsWith('blob:') || local.startsWith('data:')) {
      return local;
    }
    try {
      return isTauriRuntime() ? convertFileSrc(local) : local;
    } catch {
      return local;
    }
  }, [data.mergedLocalPath, data.videoUrl]);

  const sizeLabel = data.mergedFileSize
    ? data.mergedFileSize >= 1024 * 1024
      ? `${(data.mergedFileSize / 1024 / 1024).toFixed(1)} MB`
      : `${Math.max(1, Math.round(data.mergedFileSize / 1024))} KB`
    : '';

  return (
    <div className={`hb-node hb-node-merge ${selected ? 'is-selected' : ''} ${activeAutoNodeId === id ? 'is-autorun' : ''}`}>
      <Handle type="target" position={Position.Left} className="hb-handle hb-handle-in hb-handle-merge-in" />
      <div className="hb-node-head">
        <span className="hb-node-icon hb-ic-merge">
          <Icon name="layers" size={14} />
        </span>
        <input
          className="hb-node-title nodrag"
          value={data.title || ''}
          placeholder="完整成片合成"
          onChange={(e) => updateNode(id, { title: e.target.value })}
        />
        <span className="hb-model-badge hb-badge-final">最终出口</span>
        <button
          type="button"
          className="hb-node-del nodrag"
          title="删除节点"
          onClick={() => deleteNode(id)}
        >
          <Icon name="x" size={13} />
        </button>
      </div>

      <div className="hb-node-body">
        {/* 上游镜头清单与排序 */}
        <div className="hb-merge-list nodrag nopan">
          <div className="hb-merge-list-head">
            <span>已连入镜头（已就绪 {readyCount}/{orderedClips.length}）</span>
            {orderedClips.length > 0 && <span className="tiny">调序 / 断线</span>}
          </div>
          {orderedClips.length === 0 ? (
            <div className="hb-merge-empty">
              把上游「AI 视频」右侧圆点连线到本节点左侧，即可纳入成片拼接
            </div>
          ) : (
            <div className="hb-merge-items">
              {orderedClips.map((clip, idx) => {
                const ok = Boolean(
                  (clip.data.trimmedLocalPath || clip.data.mergedLocalPath || clip.data.videoUrl || '').trim(),
                );
                return (
                  <div key={clip.id} className={`hb-merge-item ${ok ? 'is-ready' : ''}`}>
                    <span className="hb-merge-idx">{idx + 1}</span>
                    <span className="hb-merge-name" title={clip.data.title || `镜头 ${idx + 1}`}>
                      {clip.data.title || `镜头 ${idx + 1}`}
                    </span>
                    <span className={`hb-merge-state ${ok ? 'ok' : 'wait'}`}>
                      {ok ? '已就绪' : '待生成'}
                    </span>
                    <div className="hb-merge-arrows">
                      {orderedClips.length > 1 && (
                        <>
                          <button
                            type="button"
                            disabled={idx === 0 || busy}
                            title="上移"
                            onClick={() => moveClip(idx, -1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            disabled={idx === orderedClips.length - 1 || busy}
                            title="下移"
                            onClick={() => moveClip(idx, 1)}
                          >
                            ↓
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="is-disconnect"
                        disabled={busy}
                        title="断开此镜头连线（移出合并列表）"
                        onClick={() => disconnectEdge(clip.id, id)}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div className="hb-merge-tip tiny">
            加镜头：新加视频卡片连线到左侧 · 减镜头：删连线或点 ×
          </div>
        </div>

        {/* 输出比例 + 转场 */}
        <div className="hb-controls-row nodrag nopan">
          <div className="hb-seg">
            {(['9:16', '16:9', '1:1'] as const).map((a) => (
              <button
                key={a}
                type="button"
                className={`hb-seg-btn ${aspect === a ? 'active' : ''}`}
                onClick={() => updateNode(id, { aspect: a })}
              >
                {a}
              </button>
            ))}
          </div>
          <div className="hb-seg">
            {(
              [
                { id: 'cut', label: '硬切' },
                { id: 'fade', label: '淡入淡出' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                className={`hb-seg-btn ${transition === t.id ? 'active' : ''}`}
                onClick={() => updateNode(id, { transition: t.id })}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="hb-node-actions">
          <Button
            size="sm"
            color="primary"
            className="hb-run-btn nodrag nopan"
            isLoading={busy}
            isDisabled={busy || readyCount === 0}
            onPress={() => runMerge(id)}
          >
            {!busy && <Icon name="play" size={12} />}
            {busy
              ? '正在拼接成片…'
              : readyCount > 0
                ? `合成完整视频（${readyCount} 段）`
                : '等待上游镜头生成'}
          </Button>
          {data.mergedLocalPath && (
            <button
              type="button"
              className="hb-mini-btn nodrag nopan"
              onClick={() => saveVideo(data.title || 'AI画布成片', data.mergedLocalPath!)}
            >
              <Icon name="download" size={12} /> 导出 MP4
            </button>
          )}
        </div>

        {data.error && <div className="hb-error-box">{data.error}</div>}

        {previewSrc ? (
          <div className="hb-media-frame hb-video-frame nodrag nopan">
            <video
              key={previewSrc}
              src={previewSrc}
              controls
              playsInline
              className="hb-video-preview"
            />
            {(data.mergedClipCount || sizeLabel) && (
              <div className="hb-merge-meta tiny">
                已合并 {data.mergedClipCount || readyCount} 个镜头{sizeLabel ? ` · ${sizeLabel}` : ''}
              </div>
            )}
          </div>
        ) : (
          !busy && (
            <div className="hb-media-empty">
              <Icon name="video" size={20} />
              <span>上游分镜生成后，点击一键拼接为完整 MP4 成片</span>
            </div>
          )
        )}
      </div>
    </div>
  );
}

function ComposeNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { updateNode, runCompose, activeAutoNodeId, openImageLightbox } = useCanvasActions();
  const nodes = useNodes<FlowNode>();
  const edges = useEdges();
  const [editing, setEditing] = useState<string | null>(null);
  const sources = composeSources(id, nodes, edges);
  const base = data.composeLayout || defaultLayout;
  const layout = { ...base, layers: syncComposeLayers(base, sources) };
  const preview = composeUrl(data);
  const modified = useRef(false);
  const open = (layerId?: string) => {
    modified.current = false;
    const visible = [...layout.layers].reverse().filter(l => l.visible);
    setEditing(layerId ?? visible.find(l => !l.locked)?.sourceNodeId ?? visible[0]?.sourceNodeId ?? '');
  };
  const change = (composeLayout: Layout) => {
    if (editing !== null) modified.current = true;
    updateNode(id, { composeLayout, composeDirty: true });
  };
  const run = (action: ComposeAction) => void runCompose(id, action);
  const close = () => {
    setEditing(null);
    if (modified.current && data.composeDirty && sources.length) run('render');
    modified.current = false;
  };
  return <div className={'hb-node cp-card ' + (selected ? 'is-selected ' : '') + (activeAutoNodeId === id ? 'is-autorun' : '')}>
    <Handle type="target" position={Position.Left} className="hb-handle hb-handle-in" />
    <NodeHeader id={id} kind="compose" title={data.title} icon="layers"
      badge={layout.preset === 'custom' ? layout.width+'×'+layout.height : layout.preset} />
    <div className="cp-body nodrag nopan nowheel">
      <div className="cp-tools"><Preset {...{ layout, change }} />{sources.length} 个图层</div>
      <div className="cp-preview">
        <button className="cp-expand" aria-label="展开自由拖拽与坐标排版" onClick={() => open()}>
          {preview ? <img src={preview} draggable={false} alt="拼装成图" />
            : <span className="cp-empty">{sources.length ? '点击展开排版画板' : '连入图片、文本或便签'}<br/>自由拖拽图层，或输入精确坐标</span>}
          <span className="cp-hint">点击展开自由拖拽与坐标排版</span>
        </button>
        {preview && <button className="cp-magnify" title="放大查看" aria-label="放大查看"
          onClick={e => { e.stopPropagation(); openImageLightbox(preview, data.title); }}>
          <Icon name="search" size={14} />
        </button>}
      </div>
      <LayerList {...{ layout, change, sources }} compact selected={editing || ''} select={open} />
      {data.composeDirty && preview && <span>{data.busy ? '正在更新高清预览…' : '排版已更新，预览为上次成图'}</span>}
      {data.error && <div role="alert">{data.error}</div>}
      <button className="cp-primary" onClick={() => open()}>打开排版画板</button>
      <div className="cp-tools">
        <button disabled={data.busy} onClick={() => run('render')}>{data.busy ? '处理中…' : '合成出图'}</button>
        <button disabled={data.busy} onClick={() => run('export')}>导出 PNG</button>
        <button disabled={data.busy} onClick={() => run('library')}>存素材库</button>
      </div>
      {editing !== null && <CanvasComposeEditorModal {...{ layout, change, sources, run }}
        busy={data.busy} selected={editing} select={setEditing} close={close} />}
    </div>
    <Handle type="source" position={Position.Right} className="hb-handle hb-handle-out" />
  </div>;
}

const NODE_TYPES = {
  compose: ComposeNode,
  note: NoteNode,
  text: TextNode,
  image: ImageNode,
  video: VideoNode,
  trim: TrimNode,
  merge: MergeNode,
} as const;

// ═══════════════════════════════════════════════════════════════════════════
// 主画布内部容器（需包在 ReactFlowProvider 中以使用 useReactFlow）
// ═══════════════════════════════════════════════════════════════════════════

function HuabuWorkspace() {
  const theme = useApp((s) => s.theme);
  const settings = useApp((s) => s.settings);
  const canvasAiPrefill = useApp((s) => s.canvasAiPrefill);
  const toast = useToastMsg();
  const rf = useReactFlow<FlowNode, Edge>();

  const {
    active, activeId, canvasName, canvases, nodes, edges, viewport, saveState,
    workflowRunning, workflowStep: workflowStepText, activeAutoNodeId,
  } = useSyncExternalStore(canvasRuntime.subscribe, canvasRuntime.getSnapshot);
  const {
    setCanvasName, setNodes, setEdges, onNodesChange, onEdgesChange,
    updateNode, deleteNode, disconnectEdge, getUpstream, runText, runImage, runVideo,
    runTrim, runMerge, runCompose, stopWorkflowAll, runWorkflowAll,
  } = active;
  useEffect(() => { void canvasRuntime.initialize(); }, []);
  const [lightbox, setLightbox] = useState<{ src: string; title?: string } | null>(null);
  const [aiAssistOpen, setAiAssistOpen] = useState(false);
  const [aiPrefill, setAiPrefill] = useState<{ script: string; title: string }>({ script: '', title: '' });
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as HTMLElement)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [moreMenuOpen]);

  // 当从「改写」点击「去做视频」进入画布时，自动打开 AI 辅助搭流并预填分镜脚本源码
  useEffect(() => {
    if (canvasAiPrefill.openRequested) {
      setAiPrefill({
        script: canvasAiPrefill.scriptSource || '',
        title: canvasAiPrefill.scriptTitle || '',
      });
      setAiAssistOpen(true);
      consumeCanvasAiPrefill();
    }
  }, [canvasAiPrefill]);

  const importInputRef = useRef<HTMLInputElement>(null);
  const textCap = settings?.caps.find((c) => c.cap === 'text');
  const imageCap = settings?.caps.find((c) => c.cap === 'image');
  const videoCap = settings?.caps.find((c) => c.cap === 'videoGen');

  const textModelLabel = textCap?.model || '文本模型';
  const imageModelLabel = imageCap?.model || '出图模型';
  const videoModelLabel = videoCap?.model || '未配置';
  const videoConfigured = Boolean(videoCap?.configured);

  const copyText = useCallback(
    (text: string) => {
      navigator.clipboard?.writeText(text).then(
        () => toast('已复制到剪贴板', 'success'),
        () => toast('复制失败', 'danger'),
      );
    },
    [toast],
  );

  const saveImage = useCallback(
    async (title: string, dataUrl: string) => {
      try {
        const saved = await api.saveImageFile(title, await referenceData(dataUrl));
        if (saved) toast('图片已保存', 'success');
      } catch (err: any) {
        toast(err?.message || '保存图片失败', 'danger');
      }
    },
    [toast],
  );

  const saveVideo = useCallback(
    async (title: string, videoUrl: string) => {
      try {
        const saved = await api.saveCanvasVideoFile(title, videoUrl);
        if (saved) toast('视频已保存到本地', 'success');
      } catch (err: any) {
        toast(err?.message || '保存视频失败', 'danger');
      }
    },
    [toast],
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      setEdges((eds) => addEdge({ ...conn, animated: false }, eds));
    },
    [setEdges],
  );

  const addNode = useCallback(
    (kind: CanvasNodeKind) => {
      const count = active.getState().nodes.length;
      const offset = (count % 5) * 32;
      let pos = { x: 160 + offset, y: 120 + offset };
      try {
        const vp = rf.getViewport();
        pos = {
          x: Math.round((-vp.x + 280) / (vp.zoom || 1) + offset),
          y: Math.round((-vp.y + 140) / (vp.zoom || 1) + offset),
        };
      } catch {
        // 忽略
      }
      const defaults: Record<CanvasNodeKind, CanvasNodeData> = {
        note: { title: '灵感便签', content: '' },
        text: { title: 'AI 文本', prompt: '', output: '' },
        image: { title: 'AI 图片', prompt: '', aspect: '16:9', imageUrl: '' },
        video: {
          title: 'AI 视频',
          prompt: '',
          aspect: '9:16',
          duration: 5,
          resolution: '720p',
          generateAudio: false,
        },
        trim: {
          title: '视频裁剪',
          trimMode: 'manual',
          trimStart: 0,
          trimEnd: 3,
          prompt: '',
        },
        compose: { title: '图片拼装', composeLayout: defaultLayout },
        merge: {
          title: '完整成片合成',
          aspect: '9:16',
          transition: 'cut',
        },
      };
      const newNode: FlowNode = {
        id: uid(`n_${kind}`),
        type: kind,
        position: pos,
        data: defaults[kind],
      };
      setNodes((prev) => [...prev, newNode]);
    },
    [active, rf, setNodes],
  );

  const handleNewCanvas = async () => {
    const fresh: CanvasDocument = {
      id: uid('canvas'),
      name: `空白画布 ${canvases.length + 1}`,
      updatedAt: new Date().toISOString(),
      nodes: [],
      edges: [],
    };
    await canvasRuntime.add(fresh);
    toast('已新建画布', 'success');
  };

  const handleApplyAiPlan = async (plan: CanvasAiPlanResp, mode: 'new' | 'append' | 'replace') => {
    const prevById = new Map(active.getState().nodes.map(n => [n.id, n]));
    const incoming = plan.nodes as FlowNode[];
    const planned = incoming.map(n => {
      if (n.type !== 'compose') return n;
      const old = mode === 'replace' ? prevById.get(n.id) : undefined;
      const prior = old?.type === 'compose' ? old.data : undefined;
      const sources = composeSources(n.id, incoming, plan.edges);
      const composeLayout = applyComposePlan(n.data, sources, prior?.composeLayout);
      const data: CanvasNodeData = {
        title: n.data.title || prior?.title || '图片拼装', composeLayout,
        composedLocalPath: prior?.composedLocalPath, composedDataUrl: prior?.composedDataUrl,
        composeDirty: prior?.composeDirty,
      };
      return { ...n, data };
    });
    if (mode === 'replace') {
      // 原地 AI 优化当前画布：按 id 无损保留原节点已生成的图片 / 视频 / 合成成片资产
      const mergedNodes: FlowNode[] = planned.map(n => {
        const old = prevById.get(n.id);
        const nextData: CanvasNodeData = { ...(n.data || {}), busy: false };
        if (old?.data) {
          if (n.type === 'image' && old.type === 'image' && !nextData.imageUrl && !nextData.imageLocalPath) {
            nextData.imageUrl = old.data.imageUrl;
            nextData.imageLocalPath = old.data.imageLocalPath;
          }
          if (!nextData.videoUrl && old.data.videoUrl) nextData.videoUrl = old.data.videoUrl;
          if (!nextData.trimmedLocalPath && old.data.trimmedLocalPath) {
            nextData.trimmedLocalPath = old.data.trimmedLocalPath;
            nextData.trimmedFileName = old.data.trimmedFileName;
            nextData.trimmedDurationSec = old.data.trimmedDurationSec;
            nextData.trimmedOriginalSec = old.data.trimmedOriginalSec;
            nextData.trimmedReason = old.data.trimmedReason;
          }
          if (!nextData.mergedLocalPath && old.data.mergedLocalPath) {
            nextData.mergedLocalPath = old.data.mergedLocalPath;
            nextData.mergedFileName = old.data.mergedFileName;
            nextData.mergedClipCount = old.data.mergedClipCount;
            nextData.mergedFileSize = old.data.mergedFileSize;
          }
          if (!nextData.output && old.data.output) nextData.output = old.data.output;
          if (!nextData.model && old.data.model) nextData.model = old.data.model;
          if (!nextData.refImageUrl && old.data.refImageUrl) nextData.refImageUrl = old.data.refImageUrl;
        }
        return { ...n, data: nextData };
      });
      for (const n of mergedNodes) {
        const prior = prevById.get(n.id)?.data;
        if (n.type !== 'compose' || !prior || !composeUrl(prior)) continue;
        const before = composeSources(n.id, active.getState().nodes, active.getState().edges);
        const after = composeSources(n.id, mergedNodes, plan.edges);
        n.data.composeDirty ||= !sameInputs(before, after) ||
          JSON.stringify(prior.composeLayout) !== JSON.stringify(n.data.composeLayout);
      }
      if (plan.canvasName) setCanvasName(plan.canvasName);
      setNodes(mergedNodes);
      setEdges(plan.edges || []);
      window.setTimeout(() => {
        try {
          rf.fitView({ padding: 0.16, duration: 320 });
        } catch {
          /* ignore */
        }
      }, 80);
      toast(plan.summary || '已按要求优化当前画布（已保留既有生成资产）', 'success');
      return;
    }
    if (mode === 'new') {
      const doc: CanvasDocument = {
        id: uid('canvas'),
        name: plan.canvasName || 'AI 搭建工作流',
        updatedAt: new Date().toISOString(),
        nodes: planned,
        edges: plan.edges,
      };
      await canvasRuntime.add(doc);
      toast(plan.summary || 'AI 已自动搭建完成画布工作流', 'success');
      return;
    }
    // 追加到当前画布：自动偏移到现有节点下方避免重叠
    const maxY = active.getState().nodes.reduce((acc, n) => Math.max(acc, (n.position?.y || 0) + 420), 0);
    const offsetY = active.getState().nodes.length ? maxY + 60 : 0;
    const shiftedNodes: FlowNode[] = planned.map(n => ({
      ...n,
      position: { x: n.position?.x || 60, y: (n.position?.y || 60) + offsetY },
    }));
    setNodes((prev) => [...prev, ...shiftedNodes]);
    setEdges((prev) => [...prev, ...(plan.edges || [])]);
    window.setTimeout(() => {
      try {
        rf.fitView({ padding: 0.16, duration: 320 });
      } catch {
        /* ignore */
      }
    }, 80);
    toast(plan.summary || `已追加 ${shiftedNodes.length} 个工作流节点`, 'success');
  };

  const handleSwitchCanvas = async (targetId: string) => {
    if (!targetId || targetId === activeId) return;
    try {
      await canvasRuntime.switchTo(targetId);
    } catch (err: any) {
      toast(err?.message || '切换画布失败', 'danger');
    }
  };

  const handleDeleteCanvas = async () => {
    if (!activeId) return;
    if (canvases.length <= 1) {
      toast('至少保留一个画布', 'warning');
      return;
    }
    try {
      await canvasRuntime.remove(activeId);
      toast('已删除画布', 'success');
    } catch (err: any) {
      toast(err?.message || '删除画布失败', 'danger');
    }
  };

  const handleExportJson = () => {
    const payload = {
      name: canvasName,
      exportedAt: new Date().toISOString(),
      nodes: nodes.map((n) => {
        const { busy: _busy, composedDataUrl: _preview, ...rest } = n.data || {};
        return { id: n.id, type: n.type, position: n.position, data: rest };
      }),
      edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(canvasName || '画布').replace(/[\\/:*?"<>|]/g, '_')}.canvas.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('已导出画布 JSON（不含任何 API Key）', 'success');
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
          throw new Error('文件缺少有效的 nodes / edges 字段');
        }
        const doc: CanvasDocument = {
          id: uid('canvas'),
          name: parsed.name || file.name.replace(/\.json$/i, ''),
          updatedAt: new Date().toISOString(),
          nodes: parsed.nodes,
          edges: parsed.edges,
        };
        await canvasRuntime.add(doc);
        toast(`已导入画布「${doc.name}」`, 'success');
      } catch (err: any) {
        toast(err?.message || '导入画布 JSON 失败', 'danger');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const actions = useMemo<CanvasActions>(
    () => ({
      updateNode,
      deleteNode,
      disconnectEdge,
      runText,
      runImage,
      runVideo,
      runTrim,
      runCompose,
      runMerge,
      getUpstream,
      copyText,
      openImageLightbox: (src, title) => setLightbox({ src, title }),
      saveImage,
      saveVideo,
      videoConfigured,
      videoModelLabel,
      textModelLabel,
      imageModelLabel,
      activeAutoNodeId,
    }),
    [
      updateNode,
      deleteNode,
      disconnectEdge,
      runText,
      runImage,
      runVideo,
      runTrim,
      runCompose,
      runMerge,
      getUpstream,
      copyText,
      saveImage,
      saveVideo,
      videoConfigured,
      videoModelLabel,
      textModelLabel,
      imageModelLabel,
      activeAutoNodeId,
    ],
  );

  if (!activeId) return <Spinner />;
  return (
    <CanvasActionsContext.Provider value={actions}>
      <div className="hb-stage">
        {/* 顶部悬浮轻工具条（精简高频操作 + 低频项折叠进「⋯」，窄窗口永不折行错位） */}
        <div className="hb-topbar">
          <div className="hb-topbar-group hb-topbar-left">
            <select
              className="hb-canvas-select"
              aria-label="切换画布"
              value={activeId}
              onChange={(e) => void handleSwitchCanvas(e.target.value)}
            >
              {canvases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.nodeCount})
                </option>
              ))}
            </select>
            <span
              className={`hb-save-dot is-${saveState}`}
              title={saveState === 'saving' ? '正在本地保存…' : saveState === 'dirty' ? '有未保存更改' : '已本地自动保存'}
            >
              <i />
              <span>{saveState === 'saving' ? '保存中' : saveState === 'dirty' ? '待保存' : '已保存'}</span>
            </span>
          </div>

          <div className="hb-topbar-group hb-topbar-right">
            {workflowRunning ? (
              <>
                <span className="hb-autorun-pill" role="status" title={workflowStepText}>
                  <Spinner size="sm" />
                  <span>{workflowStepText}</span>
                </span>
                <button
                  type="button"
                  className="hb-bar-btn is-stop-run"
                  onClick={stopWorkflowAll}
                >
                  <Icon name="x" size={14} /> <span>停止</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="hb-bar-btn is-run-all"
                onClick={() => void runWorkflowAll()}
                title="按连线拓扑顺序依次执行全部待生成节点，直至合并成片"
              >
                <Icon name="play" size={13} /> <span>一键执行</span>
              </button>
            )}
            <button
              type="button"
              className="hb-bar-btn is-ai-assist"
              disabled={workflowRunning}
              onClick={() => setAiAssistOpen(true)}
            >
              <Icon name="wand" size={14} /> <span>AI 搭流</span>
            </button>
            <button type="button" className="hb-bar-btn" onClick={() => void handleNewCanvas()}>
              <Icon name="plus" size={14} /> <span>新建</span>
            </button>

            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={handleImportJson}
            />

            {/* 低频操作折叠菜单：重命名 / 导入 / 导出 / 删除 */}
            <div className="hb-more-wrap" ref={moreMenuRef}>
              <button
                type="button"
                className={`hb-bar-btn hb-more-trigger ${moreMenuOpen ? 'is-open' : ''}`}
                title="更多画布操作（重命名 / 导入 / 导出 / 删除）"
                aria-label="更多画布操作"
                onClick={() => setMoreMenuOpen((v) => !v)}
              >
                <Icon name="more" size={15} />
              </button>
              {moreMenuOpen && (
                <div className="hb-more-popover" role="menu">
                  <div className="hb-more-rename">
                    <label className="tiny">当前画布名称</label>
                    <input
                      className="hb-more-rename-input"
                      value={canvasName}
                      onChange={(e) => setCanvasName(e.target.value)}
                      placeholder="输入画布名称"
                    />
                  </div>
                  <div className="hb-more-divider" />
                  <button
                    type="button"
                    className="hb-more-item"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      importInputRef.current?.click();
                    }}
                  >
                    <Icon name="upload" size={14} /> <span>导入画布 JSON</span>
                  </button>
                  <button
                    type="button"
                    className="hb-more-item"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      handleExportJson();
                    }}
                  >
                    <Icon name="download" size={14} /> <span>导出画布 JSON</span>
                  </button>
                  {canvases.length > 1 && (
                    <>
                      <div className="hb-more-divider" />
                      <button
                        type="button"
                        className="hb-more-item is-danger"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          void handleDeleteCanvas();
                        }}
                      >
                        <Icon name="trash" size={14} /> <span>删除当前画布</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 无限画布主体 */}
        <div className="hb-flow-wrap">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            key={activeId}
            fitView={!viewport}
            defaultViewport={viewport ?? undefined}
            onMoveEnd={(_, next) => active.setViewport(next)}
            fitViewOptions={{ padding: 0.16 }}
            minZoom={0.25}
            maxZoom={1.8}
            deleteKeyCode={['Backspace', 'Delete']}
            proOptions={{ hideAttribution: true }}
            defaultEdgeOptions={{
              type: 'smoothstep',
              style: { strokeWidth: 2 },
              markerEnd: {
                type: MarkerType.ArrowClosed,
                width: 14,
                height: 14,
                color: theme === 'dark' ? '#525866' : '#b4bccb',
              },
            }}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={20}
              size={1.25}
              color={theme === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(24,24,27,0.14)'}
            />
            <Controls position="bottom-left" showInteractive={false} />
            <MiniMap
              position="bottom-right"
              pannable
              zoomable
              nodeBorderRadius={6}
              className="hb-minimap"
            />
          </ReactFlow>
        </div>

        {/* 底部居中悬浮胶囊节点栏 */}
        <div className="hb-dock" role="toolbar" aria-label="添加画布节点">
          <button type="button" className="hb-dock-btn hb-dock-note" onClick={() => addNode('note')}>
            <Icon name="note" size={15} />
            <span>便签</span>
          </button>
          <button type="button" className="hb-dock-btn hb-dock-text" onClick={() => addNode('text')}>
            <Icon name="spark" size={15} />
            <span>AI 文本</span>
          </button>
          <button
            type="button"
            className="hb-dock-btn hb-dock-image"
            onClick={() => addNode('image')}
          >
            <Icon name="image" size={15} />
            <span>AI 图片</span>
          </button>
          <button
            type="button"
            className="hb-dock-btn hb-dock-video"
            onClick={() => addNode('video')}
          >
            <Icon name="video" size={15} />
            <span>AI 视频</span>
          </button>
          <button
            type="button"
            className="hb-dock-btn hb-dock-trim"
            onClick={() => addNode('trim')}
          >
            <Icon name="scissors" size={15} />
            <span>视频裁剪</span>
          </button>
          <button
            type="button"
            className="hb-dock-btn hb-dock-merge"
            onClick={() => addNode('merge')}
          >
            <Icon name="layers" size={15} />
            <span>视频合成</span>
          </button>
          <button type="button" className="hb-dock-btn hb-dock-compose" onClick={() => addNode('compose')}>
            <Icon name="layers" size={15} />
            <span>图片拼装</span>
          </button>
          <span className="hb-dock-sep" />
          <button
            type="button"
            className="hb-dock-btn hb-dock-util"
            title="适配视图"
            onClick={() => rf.fitView({ padding: 0.16, duration: 280 })}
          >
            <Icon name="fit" size={15} />
          </button>
        </div>

        {/* 图片放大灯箱 */}
        {lightbox && (
          <div className="hb-lightbox" onClick={() => setLightbox(null)}>
            <div className="hb-lightbox-inner" onClick={(e) => e.stopPropagation()}>
              <div className="hb-lightbox-head">
                <span>{lightbox.title || '图片预览'}</span>
                <button
                  type="button"
                  className="hb-icon-btn"
                  onClick={() => setLightbox(null)}
                >
                  <Icon name="x" size={16} />
                </button>
              </div>
              <img src={lightbox.src} alt={lightbox.title || '预览'} />
            </div>
          </div>
        )}

        {/* AI 辅助搭建工作流弹窗 */}
        <CanvasAiAssistModal
          isOpen={aiAssistOpen}
          onClose={() => setAiAssistOpen(false)}
          prefillScript={aiPrefill.script}
          prefillTitle={aiPrefill.title}
          currentCanvasName={canvasName}
          currentNodes={nodes}
          currentEdges={edges}
          onApplyPlan={handleApplyAiPlan}
        />
      </div>
    </CanvasActionsContext.Provider>
  );
}

export default function Huabu() {
  return (
    <ReactFlowProvider>
      <HuabuWorkspace />
    </ReactFlowProvider>
  );
}
