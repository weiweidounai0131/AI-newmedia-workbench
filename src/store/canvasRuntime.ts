import { type Node, type Edge, type NodeChangeset, type EdgeChangeset, type Viewport } from '@xyflow/react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { api, type CanvasDocument, type CanvasSummary } from '../api/client';
import { isTauriRuntime } from '../api/tauriBridge';
import { exportImageToLib, getState } from './appStore';
import { notify as toast } from '../lib/ui';
import { imageNodeUrl, referenceData, storeCanvasImage } from '../lib/canvasImages';
import { defaultLayout, renderComposeToDataUrl, syncComposeLayers, type ComposeSource, type Layout } from '../lib/canvasCompose';
import type { ComposeAction } from '../components/CanvasComposeEditorModal';

export type CanvasNodeKind = 'note' | 'text' | 'image' | 'video' | 'trim' | 'merge' | 'compose';

export interface CanvasNodeData extends Record<string, unknown> {
  title: string;
  // note / text
  content?: string;
  prompt?: string;
  output?: string;
  model?: string;
  // image
  aspect?: '16:9' | '9:16' | '1:1' | '4:3' | '3:4';
  imageLocalPath?: string;
  imageUrl?: string; // data:image/...;base64,...
  // video
  duration?: number; // 2-30（Wan 3.0 支持按秒自定义）
  resolution?: '480p' | '720p' | '1080p';
  generateAudio?: boolean;
  refImageUrl?: string; // 可选手动补充公网参考图 URL
  videoUrl?: string;
  taskId?: string;
  progress?: number;
  statusText?: string;
  // trim（视频精准/AI 裁剪）
  trimMode?: 'manual' | 'ai';
  trimStart?: number;
  trimEnd?: number;
  trimmedLocalPath?: string;
  trimmedFileName?: string;
  trimmedDurationSec?: number;
  trimmedOriginalSec?: number;
  trimmedReason?: string;
  composeLayout?: Layout;
  composeDirty?: boolean;
  composedLocalPath?: string;
  composedDataUrl?: string;
  // merge（视频成片拼接）
  transition?: 'cut' | 'fade';
  clipOrder?: string[];
  mergedLocalPath?: string;
  mergedFileName?: string;
  mergedClipCount?: number;
  mergedFileSize?: number;
  // runtime
  busy?: boolean;
  error?: string;
}

export type FlowNode = Node<CanvasNodeData, CanvasNodeKind>;

interface UpstreamVideoClip {
  id: string;
  title: string;
  videoUrl: string;
}

export interface UpstreamInfo {
  texts: string[];
  images: string[]; // 直接连入的图片（首帧图优先）
  assetImages: string[]; // 从首帧图上游自动继承的数字资产定妆图
  videos: UpstreamVideoClip[];
}

/** Kahn 拓扑排序：按上游连线依赖（同层按左→右、上→下）排列所有可执行节点 */
function computeWorkflowExecutionOrder(nodes: FlowNode[], edges: Edge[]): FlowNode[] {
  const execKinds = new Set<string>(['text', 'image', 'compose', 'video', 'trim', 'merge']);
  const execNodes = nodes.filter((n) => execKinds.has(n.type || ''));
  const byId = new Map(execNodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  for (const n of execNodes) {
    inDegree.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of edges) {
    if (byId.has(e.source) && byId.has(e.target) && e.source !== e.target) {
      adj.get(e.source)!.push(e.target);
      inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
    }
  }

  const kindRank = (k?: string) =>
    k === 'text' ? 0 : k === 'image' ? 1 : k === 'compose' ? 2 : k === 'video' ? 3 : k === 'trim' ? 4 : 5;
  const cmp = (a: FlowNode, b: FlowNode) => {
    const dx = Math.round((a.position?.x || 0) / 160) - Math.round((b.position?.x || 0) / 160);
    const dk = kindRank(a.type) - kindRank(b.type);
    if (dk !== 0) return dk;
    if (dx !== 0) return dx;
    return (a.position?.y || 0) - (b.position?.y || 0);
  };

  const queue: FlowNode[] = execNodes.filter((n) => (inDegree.get(n.id) || 0) === 0).sort(cmp);
  const result: FlowNode[] = [];
  const visited = new Set<string>();

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur.id)) continue;
    visited.add(cur.id);
    result.push(cur);
    const nextReady: FlowNode[] = [];
    for (const nxtId of adj.get(cur.id) || []) {
      const deg = (inDegree.get(nxtId) || 1) - 1;
      inDegree.set(nxtId, deg);
      if (deg === 0 && !visited.has(nxtId)) {
        const nxtNode = byId.get(nxtId);
        if (nxtNode) nextReady.push(nxtNode);
      }
    }
    if (nextReady.length) {
      queue.push(...nextReady);
      queue.sort(cmp);
    }
  }

  // 若存在环路残留节点，兜底按坐标补齐
  const remaining = execNodes.filter((n) => !visited.has(n.id)).sort(cmp);
  return [...result, ...remaining];
}

const LS_KEY = 'nmw_local_canvases_v1';

export function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function createStarterCanvas(): CanvasDocument {
  return {
    id: uid('canvas'),
    name: '空白画布',
    updatedAt: new Date().toISOString(),
    nodes: [],
    edges: [],
    viewport: null,
  };
}

function readLocalCanvases(): Record<string, CanvasDocument> {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

function writeLocalCanvases(map: Record<string, CanvasDocument>) {
  localStorage.setItem(LS_KEY, JSON.stringify(map));
}

async function storageList(): Promise<CanvasSummary[]> {
  if (isTauriRuntime()) return api.canvasList();
  const map = readLocalCanvases();
  return Object.values(map)
    .map((d) => ({
      id: d.id,
      name: d.name || '未命名画布',
      updatedAt: d.updatedAt || '',
      nodeCount: Array.isArray(d.nodes) ? d.nodes.length : 0,
    }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

async function storageLoad(id: string): Promise<CanvasDocument> {
  if (isTauriRuntime()) return api.canvasLoad(id);
  const map = readLocalCanvases();
  const found = map[id];
  if (!found) throw new Error('画布不存在');
  return found;
}

async function storageSave(doc: CanvasDocument): Promise<CanvasSummary> {
  if (isTauriRuntime()) return api.canvasSave(doc);
  const map = readLocalCanvases();
  const updated: CanvasDocument = {
    ...doc,
    updatedAt: new Date().toISOString(),
  };
  map[doc.id] = updated;
  writeLocalCanvases(map);
  return {
    id: updated.id,
    name: updated.name,
    updatedAt: updated.updatedAt || '',
    nodeCount: updated.nodes.length,
  };
}

async function storageDelete(id: string): Promise<void> {
  if (isTauriRuntime()) return api.canvasDelete(id);
  const map = readLocalCanvases();
  delete map[id];
  writeLocalCanvases(map);
}

export function composeUrl(data: CanvasNodeData) {
  return data.composedLocalPath && isTauriRuntime()
    ? convertFileSrc(data.composedLocalPath) : data.composedDataUrl || '';
}

export function composeSources(id: string, nodes: FlowNode[], edges: Edge[]) {
  const sources = new Map<string, ComposeSource>();
  for (const edge of edges) {
    if (edge.target !== id) continue;
    const src = nodes.find(n => n.id === edge.source);
    if (!src || !['image', 'text', 'note'].includes(src.type || '')) continue;
    const { title, output, prompt, content } = src.data;
    sources.set(src.id, {
      sourceNodeId: src.id, label: title || '未命名图层',
      kind: src.type === 'image' ? 'image' : 'text',
      content: (src.type === 'image' ? imageNodeUrl(src.data) : src.type === 'note' ? content : output || prompt) || '',
    });
  }
  return Array.from(sources.values());
}

export function sameInputs(a: ComposeSource[], b: ComposeSource[]) {
  return a.length === b.length && a.every((s, i) =>
    s.sourceNodeId === b[i].sourceNodeId && s.content === b[i].content && s.kind === b[i].kind,
  );
}


type Change<T> = T | ((previous: T) => T);
interface WorkingCopy {
  activeId: string;
  canvasName: string;
  nodes: FlowNode[];
  edges: Edge[];
  viewport?: Viewport | null;
  saveState: 'saved' | 'dirty' | 'saving';
  workflowRunning: boolean;
  workflowStep: string;
  workflowDone: number;
  workflowTotal: number;
  stopRequested: boolean;
  activeAutoNodeId: string;
}

// Each closure owns exactly one canvas. Async callbacks never look up the active tab.
function createRuntime(doc: CanvasDocument) {
  const id = doc.id;
  let state: WorkingCopy = {
    activeId: id, canvasName: doc.name, viewport: doc.viewport,
    nodes: doc.nodes.map(n => ({ ...n, data: { ...n.data, busy: false } })),
    edges: doc.edges, saveState: 'saved', workflowRunning: false, workflowStep: '',
    workflowDone: 0, workflowTotal: 0, stopRequested: false, activeAutoNodeId: '',
  };
  let revision = 0;
  let timer: number | undefined;
  let writes = Promise.resolve();
  let disposed = false;
  const jobs = new Map<string, AbortController>();
  const pendingPreviews = new Set<string>();
  let workflow: AbortController | undefined;

  function patch(delta: Partial<WorkingCopy>, dirty = false) {
    if (disposed) return;
    // Invalidate dependent previews even when no React node is mounted.
    if (dirty && (delta.edges || delta.nodes)) {
      const nodes = delta.nodes ?? state.nodes;
      const edges = delta.edges ?? state.edges;
      delta.nodes = nodes.map(node => {
        if (node.type !== 'compose' || node.data.composeDirty || !composeUrl(node.data)) return node;
        const old = state.nodes.find(n => n.id === node.id);
        if (old?.data.composeLayout !== node.data.composeLayout) return node;
        const previous = composeSources(node.id, state.nodes, state.edges);
        if (sameInputs(previous, composeSources(node.id, nodes, edges))) return node;
        return { ...node, data: { ...node.data, composedDataUrl: undefined, composedLocalPath: undefined } };
      });
    }
    state = { ...state, ...delta };
    if (dirty) {
      revision++;
      state.saveState = 'dirty';
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, 700);
    }
    publish(id);
  }

  // Serialize writes to the same JSON file. A stale completion cannot mark a newer edit saved.
  function flush() {
    window.clearTimeout(timer);
    if (disposed || !id || state.saveState !== 'dirty') return writes;
    const version = revision;
    const snapshot = state;
    patch({ saveState: 'saving' });
    writes = writes.then(async () => {
      try {
        const summary = await storageSave({
          id, name: snapshot.canvasName.trim() || '未命名画布', viewport: snapshot.viewport,
          nodes: snapshot.nodes.map(({ id, type, position, data }) => {
            const { busy, composedDataUrl, ...rest } = data;
            return { id, type, position, data: rest };
          }),
          edges: snapshot.edges.map(({ id, source, target }) => ({ id, source, target })),
        });
        if (disposed) return;
        remember(summary);
        if (version === revision) patch({ saveState: 'saved' });
      } catch {
        if (version === revision) patch({ saveState: 'dirty' });
        toast('画布保存失败，最新内容仍保留在内存中', 'danger');
      }
    });
    return writes;
  }

  const setCanvasName = (canvasName: string) => patch({ canvasName }, true);
  const setViewport = (viewport: Viewport) => patch({ viewport }, true);
  function setNodes(change: Change<FlowNode[]>, dirty = true) {
    const nodes = typeof change === 'function' ? change(state.nodes) : change;
    for (const [key, job] of jobs) {
      if (!nodes.some(n => n.id === key)) job.abort();
    }
    patch({ nodes }, dirty);
  }
  function setEdges(change: Change<Edge[]>, dirty = true) {
    patch({ edges: typeof change === 'function' ? change(state.edges) : change }, dirty);
  }
  const onNodesChange = (changes: NodeChangeset<FlowNode>) =>
    setNodes(changes.applyTo(state.nodes), changes.toArray().some(c => c.type !== 'select' && c.type !== 'dimensions'));
  const onEdgesChange = (changes: EdgeChangeset<Edge>) =>
    setEdges(changes.applyTo(state.edges), changes.toArray().some(c => c.type !== 'select'));
  function updateNode(key: string, data: Partial<CanvasNodeData>) {
    setNodes(prev => prev.map(n => n.id === key ? { ...n, data: { ...n.data, ...data } } : n));
  }
  function deleteNode(key: string) {
    setNodes(prev => prev.filter(n => n.id !== key));
    setEdges(prev => prev.filter(e => e.source !== key && e.target !== key));
  }
  function disconnectEdge(sourceId: string, targetId: string) {
    setEdges(prev => prev.filter(e => !(e.source === sourceId && e.target === targetId)));
    toast('已断开镜头连线', 'default');
  }

  const getUpstream = (targetId: string): UpstreamInfo => {
    const incoming = state.edges.filter((e) => e.target === targetId);
    const byId = new Map(state.nodes.map((n) => [n.id, n]));
    const texts: string[] = [];
    const images: string[] = [];
    const imageSet = new Set<string>();
    const assetImages: string[] = [];
    const directImageIds: string[] = [];
    const videosRaw: { node: FlowNode; videoUrl: string }[] = [];
    const seenVideo = new Set<string>();
    for (const edge of incoming) {
      const src = byId.get(edge.source);
      if (!src) continue;
      if (src.type === 'note') {
        const t = (src.data.content || '').trim();
        if (t) texts.push(t);
      } else if (src.type === 'text') {
        const t = (src.data.output || src.data.prompt || '').trim();
        if (t) texts.push(t);
      } else if (src.type === 'compose') {
        const img = composeUrl(src.data);
        if (img && !imageSet.has(img)) {
          imageSet.add(img);
          images.push(img);
        }
      } else if (src.type === 'image') {
        directImageIds.push(src.id);
        const img = imageNodeUrl(src.data).trim();
        if (img && !imageSet.has(img)) {
          imageSet.add(img);
          images.push(img);
        }
      } else if (src.type === 'video' || src.type === 'trim' || src.type === 'merge') {
        const vUrl = (src.data.trimmedLocalPath || src.data.mergedLocalPath || src.data.videoUrl || '').trim();
        if (vUrl && !seenVideo.has(src.id)) {
          seenVideo.add(src.id);
          videosRaw.push({ node: src, videoUrl: vUrl });
        }
      }
    }

    // 关键增强：对直接连入的首帧图节点自动向上回溯 1 跳，把关联的数字资产定妆图一并透传给视频节点（保持全片角色/场景统一）
    for (const imgNodeId of directImageIds) {
      const parentEdges = state.edges.filter((e) => e.target === imgNodeId);
      for (const pe of parentEdges) {
        const parent = byId.get(pe.source);
        if (parent?.type === 'image') {
          const assetImg = imageNodeUrl(parent.data).trim();
          if (assetImg && !imageSet.has(assetImg)) {
            imageSet.add(assetImg);
            assetImages.push(assetImg);
          }
        }
      }
    }

    videosRaw.sort((a, b) => (a.node.position?.y || 0) - (b.node.position?.y || 0));
    const videos: UpstreamVideoClip[] = videosRaw.map(({ node, videoUrl }) => ({
      id: node.id,
      title: node.data.title || '分镜视频',
      videoUrl,
    }));
    return { texts, images, assetImages, videos };
  };


  // A stopped request may still return from Tauri. Its signal permanently fences all late writes.
  function tasks(signal: AbortSignal) {
    const commit = (key: string, data: Partial<CanvasNodeData>) => {
      if (!signal.aborted) updateNode(key, data);
    };
    const message: typeof toast = (...args) => {
      return signal.aborted ? null : toast(...args);
    };
    const runText = async (id: string): Promise<boolean> => {
      const node = state.nodes.find((n) => n.id === id);
      if (!node) return false;
      const upstream = getUpstream(id);
      const prompt = (node.data.prompt || '').trim();
      if (!prompt && upstream.texts.length === 0) {
        message('请填写指令或连接上游便签/文本节点', 'warning');
        return false;
      }
      commit(id, { busy: true, error: '' });
      try {
        const res = await api.canvasRunText({
          prompt,
          upstreamTexts: upstream.texts,
        });
        commit(id, { busy: false, output: res.text, model: res.model, error: '' });
        return true;
      } catch (err: any) {
        commit(id, { busy: false, error: err?.message || String(err) || '文本生成失败' });
        return false;
      }
    };

    const runImage = async (id: string): Promise<boolean> => {
      const node = state.nodes.find((n) => n.id === id);
      if (!node) return false;
      const upstream = getUpstream(id);
      const localPrompt = (node.data.prompt || '').trim();
      const combinedPrompt = [upstream.texts.join('\n'), localPrompt]
        .filter((s) => s.trim().length > 0)
        .join('\n');
      if (!combinedPrompt) {
        message('请输入画面提示词，或连接上游文本节点', 'warning');
        return false;
      }
      commit(id, { busy: true, error: '' });
      try {
        const refImages = await Promise.all(upstream.images.slice(0, 3).map(referenceData));
        if (signal.aborted) return false;
        const res = await api.canvasRunImage({
          prompt: combinedPrompt,
          aspect: node.data.aspect || '16:9',
          refImages,
        });
        if (signal.aborted) return false;
        const firstB64 = res?.images?.[0]?.b64;
        if (!firstB64) {
          throw new Error(res?.error || '模型未返回图片数据');
        }
        const mime = firstB64.startsWith('/9j/') ? 'jpeg' : firstB64.startsWith('UklGR') ? 'webp' : 'png';
        const dataUrl = firstB64.startsWith('data:')
          ? firstB64
          : `data:image/${mime};base64,${firstB64}`;
        commit(id, {
          busy: false,
          ...await storeCanvasImage(dataUrl, msg => message(msg, 'warning')),
          model: res.model || getState().settings?.caps.find(c => c.cap === 'image')?.model || '出图模型',
          error: '',
        });
        return true;
      } catch (err: any) {
        commit(id, { busy: false, error: err?.message || String(err) || '图片生成失败' });
        return false;
      }
    };

    const runVideo = async (id: string): Promise<boolean> => {
      const node = state.nodes.find((n) => n.id === id);
      if (!node) return false;
      const upstream = getUpstream(id);
      const localPrompt = (node.data.prompt || '').trim();
      const combinedPrompt = [upstream.texts.join('\n'), localPrompt]
        .filter((s) => s.trim().length > 0)
        .join('\n');
      if (!combinedPrompt && upstream.images.length === 0) {
        message('请输入视频画面描述，或连接上游文本/图片节点', 'warning');
        return false;
      }
      commit(id, {
        busy: true,
        error: '',
        progress: 12,
        statusText: '正在提交视频生成任务…',
      });
      try {
        const refUrls = (node.data.refImageUrl || '')
          .split(/[\s,]+/)
          .map((s) => s.trim())
          .filter((s) => s.startsWith('http://') || s.startsWith('https://'));
        const allRefImages = await Promise.all(
          [...upstream.images, ...upstream.assetImages].slice(0, 10).map(referenceData),
        );
        const frames = allRefImages.slice(0, upstream.images.length);
        if (allRefImages.length > 0) {
          commit(id, {
            statusText: `正在自动上传 ${allRefImages.length} 张参考图并提交视频任务…`,
          });
        }
        if (signal.aborted) return false;
        const start = await api.canvasVideoStart({
          prompt: combinedPrompt,
          firstFrameImage: frames[0] || null,
          lastFrameImage: frames[1] || null,
          aspectRatio: node.data.aspect || '16:9',
          duration: node.data.duration || 5,
          resolution: node.data.resolution || '720p',
          generateAudio: Boolean(node.data.generateAudio),
          referenceUrls: refUrls,
          referenceImages: allRefImages,
        });
        if (start.videoUrl) {
          commit(id, {
            busy: false,
            videoUrl: start.videoUrl,
            model: start.model,
            progress: 100,
            statusText: '视频生成完成',
            error: '',
          });
          message('视频已生成完成', 'success');
          return true;
        }
        commit(id, {
          taskId: start.taskId,
          model: start.model,
          progress: 20,
          statusText: '任务已提交，等待视频渲染…',
        });

        while (!signal.aborted) {
          await new Promise<void>(resolve => {
            const finish = () => {
              window.clearTimeout(timer);
              signal.removeEventListener('abort', finish);
              resolve();
            };
            const timer = window.setTimeout(finish, 3200);
            signal.addEventListener('abort', finish, { once: true });
          });
          if (signal.aborted) return false;
          const st = await api.canvasVideoStatus(start.taskId);
          if (st.status === 'succeeded' && st.videoUrl) {
            commit(id, { busy: false, videoUrl: st.videoUrl, progress: 100, statusText: '视频生成完成', error: '' });
            message('视频生成完成', 'success');
            return true;
          }
          if (st.status === 'failed') throw Error(st.error || st.message || '视频生成失败');
          commit(id, { progress: st.progress || 45, statusText: st.message || 'AI 正在渲染视频帧…' });
        }
        return false;
      } catch (err: any) {
        commit(id, {
          busy: false,
          progress: 0,
          error: err?.message || String(err) || '提交视频任务失败',
        });
        return false;
      }
    };

    const runTrim = async (id: string): Promise<boolean> => {
      const node = state.nodes.find((n) => n.id === id);
      if (!node) return false;
      const upstream = getUpstream(id);
      const clip = upstream.videos[0];
      if (!clip?.videoUrl) {
        message('请先生成上游视频，或将「AI 视频」节点连线到本裁剪节点', 'warning');
        return false;
      }
      const mode: 'manual' | 'ai' = node.data.trimMode === 'ai' ? 'ai' : 'manual';
      if (mode === 'ai' && !(node.data.prompt || '').trim()) {
        message('请填写裁剪要求（如：保留前 2.5 秒 / 只保留拥抱画面）', 'warning');
        return false;
      }
      commit(id, { busy: true, error: '' });
      try {
        const res = await api.canvasTrimVideo({
          videoUrl: clip.videoUrl,
          mode,
          startSec: typeof node.data.trimStart === 'number' ? node.data.trimStart : 0,
          endSec: typeof node.data.trimEnd === 'number' ? node.data.trimEnd : 3,
          instruction: (node.data.prompt || '').trim(),
          outputName: (node.data.title || clip.title || '裁剪片段').trim(),
        });
        commit(id, {
          busy: false,
          error: '',
          trimStart: Number(res.startSec.toFixed(1)),
          trimEnd: Number(res.endSec.toFixed(1)),
          trimmedLocalPath: res.localPath,
          trimmedFileName: res.fileName,
          trimmedDurationSec: res.durationSec,
          trimmedOriginalSec: res.originalDurationSec,
          trimmedReason: res.reason,
          videoUrl: res.localPath,
        });
        message(`裁剪完成：${res.startSec.toFixed(1)}s ~ ${res.endSec.toFixed(1)}s（共 ${res.durationSec.toFixed(1)}s）`, 'success');
        return true;
      } catch (err: any) {
        commit(id, {
          busy: false,
          error: err?.message || String(err) || '视频裁剪失败',
        });
        return false;
      }
    };

    const runMerge = async (id: string): Promise<boolean> => {
      const node = state.nodes.find((n) => n.id === id);
      if (!node) return false;
      const upstream = getUpstream(id);
      if (!upstream.videos.length) {
        message('请先生成上游分镜视频，或把视频节点连线到本合成节点', 'warning');
        return false;
      }
      const customOrder = Array.isArray(node.data.clipOrder) ? node.data.clipOrder : [];
      const rank = new Map<string, number>();
      customOrder.forEach((cid, i) => rank.set(cid, i));
      const sortedClips = [...upstream.videos].sort((a, b) => {
        const ra = rank.has(a.id) ? rank.get(a.id)! : 10_000;
        const rb = rank.has(b.id) ? rank.get(b.id)! : 10_000;
        return ra - rb;
      });
      commit(id, { busy: true, error: '' });
      try {
        const res = await api.canvasMergeVideos({
          clips: sortedClips.map((c) => ({ title: c.title, url: c.videoUrl })),
          outputName: (node.data.title || state.canvasName || 'AI画布成片').trim(),
          aspect: node.data.aspect || '9:16',
          transition: node.data.transition || 'cut',
        });
        commit(id, {
          busy: false,
          error: '',
          mergedLocalPath: res.localPath,
          mergedFileName: res.fileName,
          mergedClipCount: res.clipCount,
          mergedFileSize: res.fileSize,
          videoUrl: res.localPath,
        });
        message(`已成功拼接 ${res.clipCount} 个分镜，生成完整成片 MP4`, 'success');
        return true;
      } catch (err: any) {
        commit(id, {
          busy: false,
          error: err?.message || String(err) || '视频合成失败',
        });
        return false;
      }
    };

    const runCompose = async (id: string, action: ComposeAction = 'render') => {
      const node = state.nodes.find(n => n.id === id);
      if (!node || node.data.busy) return false;
      const sources = composeSources(id, state.nodes, state.edges);
      const base = node.data.composeLayout || defaultLayout;
      const layout = { ...base, layers: syncComposeLayers(base, sources) };
      commit(id, { busy: true, error: '' });
      try {
        const dataUrl = await renderComposeToDataUrl(layout, sources);
        if (signal.aborted) return false;
        const asset = await api.canvasSaveAsset({ dataUrl, prefix: 'compose', ext: 'png' });
        if (signal.aborted) return false;
        const latest = state.nodes.find(n => n.id === id);
        if (!latest || latest.data.composeLayout !== node.data.composeLayout ||
            !sameInputs(sources, composeSources(id, state.nodes, state.edges))) {
          if (pendingPreviews.has(id)) return false;
          throw Error('排版或上游内容已变更，请重新合成');
        }
        commit(id, { composeDirty: false, composeLayout: layout, composedLocalPath: asset.localPath, composedDataUrl: asset.dataUrl });
        if (action !== 'render') await flush();
        if (signal.aborted) return false;
        if (action === 'library') {
          if (!isTauriRuntime()) throw Error('请在桌面端存素材库');
          await exportImageToLib(asset.fileName, dataUrl);
          message('已存素材库', 'success');
        } else if (action === 'export') {
          if (isTauriRuntime()) await api.saveImageFile(asset.fileName, dataUrl);
          else {
            const a = document.createElement('a');
            a.href = dataUrl;
            a.download = asset.fileName;
            a.click();
          }
        } else message('高清图已合成', 'success');
        return true;
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        commit(id, { error });
        message(error, 'danger');
        return false;
      } finally {
        commit(id, { busy: false });
      }
    };

    return { text: runText, image: runImage, video: runVideo, trim: runTrim, merge: runMerge, compose: runCompose };
  }

  async function run(key: string, action?: ComposeAction, owner?: AbortController) {
    const node = state.nodes.find(n => n.id === key);
    if (!node?.type || node.type === 'note' || node.data.busy || jobs.has(key) || disposed) return false;
    const job = new AbortController();
    jobs.set(key, job);
    const cancel = () => job.abort();
    owner?.signal.addEventListener('abort', cancel, { once: true });
    try {
      // Release the runner immediately even if a provider cannot cancel an in-flight request.
      const cancelled = new Promise<false>(resolve => {
        job.signal.addEventListener('abort', () => resolve(false), { once: true });
      });
      const ok = await Promise.race([tasks(job.signal)[node.type](key, action), cancelled]);
      if (job.signal.aborted) return false;
      if (ok) await flush();
      return ok;
    } finally {
      owner?.signal.removeEventListener('abort', cancel);
      if (jobs.get(key) === job) {
        jobs.delete(key);
        if (pendingPreviews.delete(key) && !job.signal.aborted &&
            state.nodes.some(n => n.id === key && n.type === 'compose' && n.data.composeDirty)) {
          await run(key, 'render', owner);
        }
      }
    }
  }

  function stopWorkflowAll() {
    if (!workflow) return;
    const key = state.activeAutoNodeId;
    const job = jobs.get(key);
    workflow.abort();
    workflow = undefined;
    pendingPreviews.delete(key);
    if (job?.signal.aborted) {
      jobs.delete(key);
      updateNode(key, { busy: false, statusText: '已停止', progress: 0 });
    }
    patch({ workflowRunning: false, workflowStep: '', activeAutoNodeId: '', stopRequested: true });
    void flush();
    toast('已停止一键顺序执行', 'warning');
  }

  async function runWorkflowAll() {
    if (workflow || disposed) return;
    if (jobs.size || state.nodes.some(n => n.data.busy)) {
      toast('请等待当前节点完成后再一键执行', 'warning');
      return;
    }
    const ordered = computeWorkflowExecutionOrder(state.nodes, state.edges);
    if (!ordered.length) {
      toast('当前画布暂无可执行的 AI 节点', 'warning');
      return;
    }

    // 过滤出待执行节点：自动跳过已有生成结果的文本/图片/视频节点（避免重复消耗），
    // 若上游有任何新视频将要生成，则末端 merge 节点也会加入队列自动合成最新成片。
    let willGenerateNewVideo = false;
    const queue: FlowNode[] = [];
    for (const n of ordered) {
      if (n.type === 'text') {
        if (!(n.data.output || '').trim()) queue.push(n);
      } else if (n.type === 'image') {
        if (!imageNodeUrl(n.data).trim()) queue.push(n);
      } else if (n.type === 'compose') {
        if (n.data.composeDirty || !composeUrl(n.data) || state.edges.some(e => e.target === n.id && queue.some(q => q.id === e.source))) {
          queue.push(n);
        }
      } else if (n.type === 'video') {
        if (!(n.data.videoUrl || '').trim()) {
          queue.push(n);
          willGenerateNewVideo = true;
        }
      } else if (n.type === 'trim') {
        if (!(n.data.trimmedLocalPath || '').trim() || willGenerateNewVideo) {
          queue.push(n);
          willGenerateNewVideo = true;
        }
      } else if (n.type === 'merge') {
        if (!(n.data.mergedLocalPath || '').trim() || willGenerateNewVideo) {
          queue.push(n);
        }
      }
    }

    if (!queue.length) {
      toast('当前工作流所有节点均已有生成结果；如需重跑可先清空对应节点或单点重新生成', 'default');
      return;
    }

    const owner = new AbortController();
    workflow = owner;
    patch({ workflowRunning: true, workflowDone: 0, workflowTotal: queue.length, stopRequested: false });
    const generated = new Set<string>();
    let failed = 0;
    try {
      for (const [index, target] of queue.entries()) {
        if (owner.signal.aborted) break;
        const label = target.data.title || target.type || `节点 ${index + 1}`;
        patch({ activeAutoNodeId: target.id, workflowStep: `${index + 1}/${queue.length} · ${label}` });
        const skip = target.type === 'compose' && !target.data.composeDirty && composeUrl(target.data) &&
          !state.edges.some(e => e.target === target.id && generated.has(e.source));
        if (!skip) {
          const ok = await run(target.id, undefined, owner);
          if (owner.signal.aborted) break;
          if (ok) generated.add(target.id);
          else failed++;
        }
        patch({ workflowDone: index + 1 });
      }
      if (!owner.signal.aborted) {
        toast(`「${state.canvasName}」执行完成，成功 ${generated.size} 个，失败 ${failed} 个`, failed ? 'warning' : 'success');
      }
    } finally {
      if (workflow === owner) {
        workflow = undefined;
        patch({ workflowRunning: false, workflowStep: '', activeAutoNodeId: '' });
      }
    }
  }

  async function dispose() {
    disposed = true;
    window.clearTimeout(timer);
    workflow?.abort();
    jobs.forEach(job => job.abort());
    await writes;
  }

  const runSingle = (key: string, action?: ComposeAction) => {
    // A second edit can finish before the previous PNG has been written.
    if (action === 'render' && jobs.has(key)) pendingPreviews.add(key);
    return run(key, action);
  };
  return {
    getState: () => state, flush, dispose, setCanvasName, setNodes, setEdges, setViewport,
    onNodesChange, onEdgesChange, updateNode, deleteNode, disconnectEdge, getUpstream,
    runText: runSingle, runImage: runSingle, runVideo: runSingle, runCompose: runSingle,
    runTrim: runSingle, runMerge: runSingle, stopWorkflowAll, runWorkflowAll,
  };
}

const deleting = new Set<string>();
const sessions = new Map<string, ReturnType<typeof createRuntime>>();
const listeners = new Set<() => void>();
let active = createRuntime({ id: '', name: '', nodes: [], edges: [] });
let canvases: CanvasSummary[] = [];
let snapshot = { active, canvases, ...active.getState() };
let navigation = 0;
let initializing: Promise<void> | undefined;

function publish(id?: string) {
  if (id && active.getState().activeId !== id) return;
  snapshot = { active, canvases, ...active.getState() };
  listeners.forEach(listener => listener());
}

function remember(summary: CanvasSummary) {
  canvases = [summary, ...canvases.filter(c => c.id !== summary.id)];
  publish();
}

async function switchTo(id: string, doc?: CanvasDocument) {
  if (deleting.has(id)) return;
  const ticket = ++navigation;
  void active.flush();
  let session = sessions.get(id);
  if (!session) {
    const loaded = doc ?? await storageLoad(id);
    if (ticket !== navigation) return;
    session = createRuntime(loaded);
    sessions.set(id, session);
  }
  active = session;
  publish();
}

async function add(doc: CanvasDocument) {
  const summary = await storageSave(doc);
  remember(summary);
  await switchTo(doc.id, doc);
}

async function initialize() {
  if (snapshot.activeId) return;
  if (!initializing) initializing = (async () => {
    try {
      canvases = await storageList();
      if (canvases.length) await switchTo(canvases[0].id);
      else await add(createStarterCanvas());
    } catch {
      const starter = createStarterCanvas();
      remember({ id: starter.id, name: starter.name, updatedAt: '', nodeCount: starter.nodes.length });
      await switchTo(starter.id, starter);
      toast('画布读取失败，已打开临时画布', 'warning');
    }
  })();
  await initializing;
}

async function remove(id: string) {
  const next = canvases.find(c => c.id !== id);
  if (!next || id !== snapshot.activeId) return;
  const previous = active;
  await switchTo(next.id);
  if (active === previous) return;
  deleting.add(id);
  try {
    await previous.dispose();
    sessions.delete(id);
    await storageDelete(id);
    canvases = canvases.filter(c => c.id !== id);
    publish();
  } finally {
    deleting.delete(id);
  }
}

export const canvasRuntime = {
  initialize, switchTo, add, remove,
  getSnapshot: () => snapshot,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
