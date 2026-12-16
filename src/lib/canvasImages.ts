import { convertFileSrc } from '@tauri-apps/api/core';
import { api } from '../api/client';
import { isTauriRuntime } from '../api/tauriBridge';

interface CanvasImage {
  imageLocalPath?: string;
  imageUrl?: string;
}

export function imageNodeUrl(data: CanvasImage) {
  return isTauriRuntime() && data.imageLocalPath?.trim()
    ? convertFileSrc(data.imageLocalPath) : data.imageUrl || '';
}

export async function storeCanvasImage(imageUrl: string, warn: (message: string) => void): Promise<CanvasImage> {
  if (isTauriRuntime() && imageUrl.startsWith('data:image/')) {
    try {
      const { localPath } = await api.canvasSaveAsset({ dataUrl: imageUrl, prefix: 'img' });
      if (localPath) return { imageLocalPath: localPath, imageUrl: undefined };
    } catch {
      warn('图片未能独立保存，已保留在画布中');
    }
  }
  return { imageUrl, imageLocalPath: undefined };
}

// Convert only WebView assets, never send the local protocol to a provider.
export async function referenceData(url: string) {
  if (!/^(asset:|https?:\/\/asset\.localhost\/)/.test(url)) return url;
  const res = await fetch(url);
  if (!res.ok) throw Error('无法读取画布图片');
  const blob = await res.blob();
  const mime = /\.webp$/i.test(url) ? 'image/webp' : /\.jpe?g$/i.test(url) ? 'image/jpeg' : 'image/png';
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob.type.startsWith('image/') ? blob : blob.slice(0, blob.size, mime));
  });
}
