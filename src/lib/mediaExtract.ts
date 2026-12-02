import { api } from '../api/client';

export interface ExtractedImagePart {
  dataUrl: string;
  base64: string;
  mime: string;
  name?: string;
}

/** 将 File 读取为 base64（不含 data:... 前缀） */
export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

/** 压缩单张本地图片，避免超大原图触发接口体积上限 */
export function compressImageFile(file: File, maxDim = 1280, quality = 0.85): Promise<ExtractedImagePart> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxDim || h > maxDim) {
          const scale = maxDim / Math.max(w, h);
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('无法初始化画布上下文');
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        const base64 = dataUrl.split(',')[1] || '';
        URL.revokeObjectURL(url);
        resolve({ dataUrl, base64, mime: 'image/jpeg', name: file.name });
      } catch (e) {
        URL.revokeObjectURL(url);
        reject(e);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`无法解析图片：${file.name}`));
    };
    img.src = url;
  });
}

/** 零依赖浏览器原生视频抽帧：按时间均匀抽取 count 张清晰关键帧 */
export function extractVideoFrames(
  file: File,
  count = 5,
  maxDim = 960,
): Promise<{ frames: ExtractedImagePart[]; durationSec: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;

    const cleanup = () => {
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      video.load();
    };

    const fail = (msg: string) => {
      cleanup();
      reject(new Error(msg));
    };

    video.onerror = () => fail(`无法解码视频文件「${file.name}」，请确认格式为常见 MP4/MOV/WebM`);

    video.onloadedmetadata = async () => {
      try {
        const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
        const n = Math.max(1, Math.min(8, count));
        const times: number[] = [];
        for (let i = 0; i < n; i++) {
          const ratio = n === 1 ? 0.25 : (i + 0.5) / n;
          times.push(Math.min(Math.max(0.05, dur * ratio), Math.max(0.05, dur - 0.1)));
        }
        const frames: ExtractedImagePart[] = [];
        for (let i = 0; i < times.length; i++) {
          await new Promise<void>((res, rej) => {
            const onSeeked = () => {
              video.removeEventListener('seeked', onSeeked);
              res();
            };
            const timer = window.setTimeout(() => {
              video.removeEventListener('seeked', onSeeked);
              rej(new Error('视频抽帧超时'));
            }, 8000);
            video.addEventListener('seeked', () => {
              window.clearTimeout(timer);
              onSeeked();
            }, { once: true });
            video.currentTime = times[i];
          });
          let w = video.videoWidth || 720;
          let h = video.videoHeight || 1280;
          if (w > maxDim || h > maxDim) {
            const scale = maxDim / Math.max(w, h);
            w = Math.max(1, Math.round(w * scale));
            h = Math.max(1, Math.round(h * scale));
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          ctx.drawImage(video, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
          const base64 = dataUrl.split(',')[1] || '';
          frames.push({
            dataUrl,
            base64,
            mime: 'image/jpeg',
            name: `${file.name}#帧${i + 1}`,
          });
        }
        cleanup();
        if (!frames.length) {
          reject(new Error('未能从视频中提取到有效画面帧'));
          return;
        }
        resolve({ frames, durationSec: dur });
      } catch (e: any) {
        fail(e?.message || '视频抽帧失败');
      }
    };
  });
}

/** 读取本地文稿或分镜表（支持 .docx / .xlsx / .txt / .md / .csv） */
export async function readLocalDocumentText(file: File): Promise<string> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.docx') || lower.endsWith('.doc') || lower.endsWith('.xlsx')) {
    const b64 = await readFileAsBase64(file);
    const res = await api.parseWord({ name: file.name, data: b64 });
    if (res.error) throw new Error(res.error);
    return (res.text || '').trim();
  }
  return (await file.text()).trim();
}

export interface ParsedMarkdownSection {
  kind: 'text' | 'table';
  text?: string;
  headers?: string[];
  rows?: string[][];
}

/** 解析包含 Markdown 表格的内容（用于分镜脚本表格渲染） */
export function parseMarkdownWithTables(raw: string): ParsedMarkdownSection[] {
  const lines = raw.split(/\r?\n/);
  const sections: ParsedMarkdownSection[] = [];
  let textBuf: string[] = [];

  const flushText = () => {
    const t = textBuf.join('\n').trim();
    if (t) sections.push({ kind: 'text', text: t });
    textBuf = [];
  };

  const splitRow = (line: string): string[] => {
    const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return trimmed.split('|').map((c) => c.trim());
  };

  const isDivider = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
    return /^[\|\s:\-]+$/.test(trimmed);
  };

  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    const next = lines[i + 1];
    if (cur.includes('|') && next && isDivider(next)) {
      flushText();
      const headers = splitRow(cur);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      sections.push({ kind: 'table', headers, rows });
      continue;
    }
    textBuf.push(cur);
    i += 1;
  }
  flushText();
  return sections;
}
