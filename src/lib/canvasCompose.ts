import Konva from 'konva';

export const COMPOSE_PRESETS = [
  { id: '3:4', label: '小红书封面', width: 1080, height: 1440 },
  { id: '1:1', label: '方图', width: 1080, height: 1080 },
  { id: '16:9', label: '公众号头图', width: 1200, height: 675 },
  { id: '9:16', label: '竖版海报', width: 1080, height: 1920 },
  { id: '4:3', label: '横版配图', width: 1200, height: 900 },
  { id: 'custom', label: '自定义像素', width: 1080, height: 1440 },
];
export const FONTS = {
  '苹方 / 微软雅黑': 'PingFang SC, Microsoft YaHei, sans-serif',
  '宋体': 'Songti SC, SimSun, serif',
  '楷体': 'Kaiti SC, KaiTi, serif',
  '圆体': 'Yuanti SC, YouYuan, sans-serif',
  '等宽': 'Menlo, Consolas, monospace',
};
export interface ComposeSource {
  sourceNodeId: string;
  label: string;
  kind: 'text' | 'image';
  content: string;
}
export interface ComposeLayerConfig extends Omit<ComposeSource, 'content'> {
  visible: boolean; locked?: boolean; zIndex: number;
  x: number; y: number; width: number; height: number; rotation: number; opacity: number;
  fit: 'cover' | 'contain' | 'fill'; borderRadius: number;
  blendMode: 'source-over' | 'multiply' | 'screen' | 'overlay';
  removeBg: boolean; removeBgColor: string; removeBgTolerance: number;
  shadowEnabled: boolean; shadowColor: string; shadowBlur: number;
  shadowOffsetX: number; shadowOffsetY: number;
  fontFamily: string; fontSize: number; fontWeight: '400' | '600' | '700' | '800';
  color: string; align: 'left' | 'center' | 'right'; lineHeight: number; letterSpacing: number;
  strokeColor: string; strokeWidth: number; bgEnabled: boolean; bgColor: string;
  bgPaddingX: number; bgPaddingY: number; bgRadius: number;
}
export interface Layout {
  preset: string; width: number; height: number; background: string; layers: ComposeLayerConfig[];
}
export const defaultLayout: Layout = {
  preset: '3:4', width: 1080, height: 1440, background: '#ffffff', layers: [],
};

export function resizeLayout(layout: Layout, preset: string, w: number, h: number): Layout {
  const limit = (n: number) => Math.min(4096, Math.max(320, Math.round(n)));
  const width = limit(w), height = limit(h);
  const sx = width / layout.width, sy = height / layout.height;
  return {
    ...layout, width, height, preset, layers: layout.layers.map(l => ({
      ...l, x: l.x * sx, y: l.y * sy, width: l.width * sx, height: l.height * sy,
      fontSize: l.fontSize * Math.min(sx, sy),
    }))
  };
}

// Source content is resolved at draw time and never copied into the saved layout.
export function syncComposeLayers(layout: Layout, sources: ComposeSource[]): ComposeLayerConfig[] {
  const { width: w, height: h } = layout;
  const layers = layout.layers.flatMap(l => {
    const src = sources.find(s => s.sourceNodeId === l.sourceNodeId && s.kind === l.kind);
    return src ? [{ ...l, label: src.label }] : [];
  }).sort((a, b) => a.zIndex - b.zIndex);
  for (const { sourceNodeId, label, kind } of sources) {
    if (layers.some(l => l.sourceNodeId === sourceNodeId)) continue;
    const text = kind === 'text';
    const count = layers.filter(l => l.kind === kind).length;
    const bg = !text && (!count || /背景|底图|封面|场景/.test(label));
    const logo = /logo|徽标/i.test(label);
    const width = w * (text ? .88 : bg ? 1 : logo ? .22 : .38);
    const height = h * (text ? (count ? .11 : .19) : bg ? 1 : logo ? .12 : .28);
    let x = bg ? 0 : !text && logo ? w * .06 : (w - width) / 2;
    let y = text ? h * (count ? .7 + (count - 1) * .13 : .49) : bg ? 0 : h * (logo ? .05 : .17);
    if (!bg) {
      for (let i = 0; i < 10 && (y + height > h || layers.some(l => l.kind === kind && l.width < w &&
        l.x < x + width && l.x + l.width > x && l.y < y + height && l.y + l.height > y)); i++) {
        y += height + h * .025;
        if (y + height > h) { y = h * .025; if (!text) x = x > w * .4 ? w * .04 : w * .96 - width; }
      }
    }
    const firstText = layers.findIndex(l => l.kind === 'text');
    layers.splice(bg ? 0 : text || firstText < 0 ? layers.length : firstText, 0, {
      sourceNodeId, kind, label, visible: true, zIndex: 0, rotation: 0, opacity: 1,
      x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height),
      fit: bg ? 'cover' : 'contain', borderRadius: 0, blendMode: 'source-over',
      removeBg: false, removeBgColor: 'auto', removeBgTolerance: 28,
      shadowEnabled: text, shadowColor: '#222222', shadowBlur: 8, shadowOffsetX: 0, shadowOffsetY: 3,
      fontFamily: Object.values(FONTS)[0], fontSize: Math.round(Math.min(w, h) * (count ? .044 : .078)),
      fontWeight: count ? '400' : '800', color: '#ffffff', align: 'center', lineHeight: 1.2,
      letterSpacing: 0, strokeColor: '#111111', strokeWidth: 0, bgEnabled: false,
      bgColor: '#222222', bgPaddingX: 20, bgPaddingY: 10, bgRadius: 20,
    });
  }
  return layers.map((l, zIndex) => ({ ...l, zIndex }));
}

const images = new Map<string, Promise<HTMLImageElement>>();
export function loadSafeImage(src: string) {
  const cached = images.get(src);
  if (cached) return cached;
  const pending = (async () => {
    let url = src;
    if (!src.startsWith('data:')) {
      const res = await fetch(src);
      if (!res.ok) throw Error('图片读取失败 ' + res.status);
      url = URL.createObjectURL(await res.blob());
    }
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      if (url !== src) URL.revokeObjectURL(url);
    }
  })();
  if (images.size >= 10) images.delete(images.keys().next().value!);
  images.set(src, pending);
  pending.catch(() => images.delete(src));
  return pending;
}

const keyed = new WeakMap<HTMLImageElement, { key: string; canvas: HTMLCanvasElement }>();
export function applyChromaKey(img: HTMLImageElement, color = 'auto', tolerance = 28) {
  const key = color + ':' + tolerance;
  const last = keyed.get(img);
  if (last?.key === key) return last.canvas;
  const canvas = document.createElement('canvas');
  const w = canvas.width = img.naturalWidth, h = canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const pixels = ctx.getImageData(0, 0, w, h), d = pixels.data;
  const corners = [0, w - 1, w * (h - 1), w * h - 1].map(i => Array.from(d.slice(i * 4, i * 4 + 3)));
  const score = (a: number[]) => corners.reduce((sum, b) => sum + Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), 0);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = color === 'auto' ? corners.sort((a, b) => score(a) - score(b))[0] : ctx.getImageData(0, 0, 1, 1).data;
  for (let i = 0; i < d.length; i += 4) {
    const distance = Math.sqrt((d[i] - r) ** 2 + (d[i + 1] - g) ** 2 + (d[i + 2] - b) ** 2);
    const t = Math.max(0, Math.min(1, (distance - tolerance) / Math.max(12, tolerance * .5)));
    d[i + 3] *= t * t * (3 - 2 * t);
  }
  ctx.putImageData(pixels, 0, 0);
  keyed.set(img, { key, canvas });
  return canvas;
}

export function geometry(l: ComposeLayerConfig) {
  const { x, y, width, height, rotation, opacity } = l;
  return { x, y, width, height, rotation, opacity };
}

// Both the interactive group and the detached export group use the same Konva shapes.
export function paintLayer(group: Konva.Group, l: ComposeLayerConfig, content: string, img?: HTMLImageElement) {
  group.destroyChildren();
  const { width, height, shadowEnabled, shadowColor, shadowBlur, shadowOffsetX, shadowOffsetY } = l;
  const shadow = { shadowEnabled, shadowColor, shadowBlur, shadowOffsetX, shadowOffsetY };
  group.add(new Konva.Rect({ width, height, fill: 'transparent' }));
  if (l.kind === 'image') {
    if (!img) return;
    const image = l.removeBg ? applyChromaKey(img, l.removeBgColor, l.removeBgTolerance) : img;
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const scale = l.fit === 'cover' ? Math.max(width / iw, height / ih) : Math.min(width / iw, height / ih);
    const w = l.fit === 'contain' ? iw * scale : width, h = l.fit === 'contain' ? ih * scale : height;
    const crop = l.fit === 'cover' ? { x: (iw - w / scale) / 2, y: (ih - h / scale) / 2, width: w / scale, height: h / scale } : undefined;
    group.add(new Konva.Image({
      image, crop, x: (width - w) / 2, y: (height - h) / 2, width: w, height: h,
      cornerRadius: l.borderRadius, globalCompositeOperation: l.blendMode, ...shadow
    }));
  } else {
    const { fontFamily, fontSize, align, lineHeight, letterSpacing, strokeWidth, bgPaddingX: px, bgPaddingY: py } = l;
    const text = new Konva.Text({
      width, height, text: content, fontFamily, fontSize, fontStyle: l.fontWeight,
      fill: l.color, align, lineHeight, letterSpacing, stroke: l.strokeColor, strokeWidth, wrap: 'char',
      verticalAlign: 'middle', ellipsis: true, ...shadow
    });
    if (l.bgEnabled) {
      const lines = text.textArr;
      const w = Math.min(width, Math.max(0, ...lines.map(line => line.width)));
      const h = Math.min(height, lines.length * lineHeight * fontSize);
      const x = align === 'center' ? (width - w) / 2 : align === 'left' ? 0 : width - w;
      group.add(new Konva.Rect({
        x: x - px, y: (height - h) / 2 - py, width: w + 2 * px, height: h + 2 * py,
        fill: l.bgColor, cornerRadius: l.bgRadius
      }));
    }
    group.add(text);
  }
}

export async function renderComposeToDataUrl(layout: Layout, sources: ComposeSource[]) {
  const { width, height, background } = layout;
  if (![width, height].every(n => Number.isInteger(n) && n >= 320 && n <= 4096)) {
    throw Error('画幅宽高应为 320 至 4096 的整数');
  }
  const layers = syncComposeLayers(layout, sources).filter(l => l.visible);
  if (!layers.length) throw Error('请连接图片、文本或便签，并显示至少一个图层');
  const root = new Konva.Group({ width, height });
  try {
    root.add(new Konva.Rect({ width, height, fill: background }));
    for (const l of layers) {
      const content = sources.find(s => s.sourceNodeId === l.sourceNodeId)!.content;
      if (!content.trim()) throw Error('请先补充「' + l.label + '」的内容');
      const group = new Konva.Group(geometry(l));
      root.add(group);
      paintLayer(group, l, content, l.kind === 'image' ? await loadSafeImage(content) : undefined);
    }
    return root.toDataURL({ x: 0, y: 0, width, height, pixelRatio: 1, mimeType: 'image/png' });
  } finally { root.destroy(); }
}

// Only overlay known, bounded fields. Omitted values retain the user's exact settings.
export function applyComposePlan(raw: Record<string, unknown>, sources: ComposeSource[], saved = defaultLayout): Layout {
  const preset = COMPOSE_PRESETS.find(p => p.id === raw.composePreset);
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const hex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  let layout = saved;
  if (preset && preset.id !== 'custom') {
    if (preset.id !== saved.preset) layout = resizeLayout(saved, preset.id, preset.width, preset.height);
  } else if (preset || finite(raw.composeWidth) || finite(raw.composeHeight)) {
    layout = resizeLayout(saved, 'custom', finite(raw.composeWidth) ? raw.composeWidth : saved.width,
      finite(raw.composeHeight) ? raw.composeHeight : saved.height);
  }
  const background = hex(raw.composeBgColor) || raw.composeBgColor === 'transparent'
    ? raw.composeBgColor : saved.background;
  const hints = Array.isArray(raw.composeLayers) ? raw.composeLayers : [];
  const { width, height } = layout;
  const ranges: Record<string, [number, number]> = {
    width: [1, width], height: [1, height], rotation: [-360, 360], opacity: [0, 1],
    fontSize: [1, Math.min(width, height)], lineHeight: [.5, 10], letterSpacing: [-50, 256],
    borderRadius: [0, 2048], bgRadius: [0, 2048], strokeWidth: [0, 128],
    bgPaddingX: [0, width / 2], bgPaddingY: [0, height / 2], removeBgTolerance: [0, 255],
    shadowBlur: [0, 256], shadowOffsetX: [-width, width], shadowOffsetY: [-height, height],
    zIndex: [0, sources.length - 1],
  };
  const choices: Record<string, string[]> = {
    align: ['left', 'center', 'right'], fit: ['cover', 'contain', 'fill'],
    fontWeight: ['400', '600', '700', '800'], fontFamily: Object.values(FONTS),
    blendMode: ['source-over', 'multiply', 'screen', 'overlay'],
  };
  const layers = syncComposeLayers(layout, sources).map(layer => {
    const hint = hints.find(h => h?.sourceNodeId === layer.sourceNodeId);
    if (!hint) return layer;
    const patch: Record<string, unknown> = {};
    for (const [key, [min, max]] of Object.entries(ranges)) {
      if (finite(hint[key])) patch[key] = Math.min(max, Math.max(min, hint[key]));
    }
    for (const [key, allowed] of Object.entries(choices)) {
      if (allowed.includes(hint[key])) patch[key] = hint[key];
    }
    for (const key of ['visible', 'locked', 'removeBg', 'bgEnabled', 'shadowEnabled']) {
      if (typeof hint[key] === 'boolean') patch[key] = hint[key];
    }
    for (const key of ['color', 'bgColor', 'strokeColor', 'shadowColor', 'removeBgColor']) {
      if (hex(hint[key])) patch[key] = hint[key];
    }
    if (hint.removeBgColor === 'auto') patch.removeBgColor = 'auto';
    const next = { ...layer, ...patch };
    if (finite(hint.x)) next.x = Math.max(0, Math.min(width - next.width, hint.x));
    if (finite(hint.y)) next.y = Math.max(0, Math.min(height - next.height, hint.y));
    return next;
  }).sort((a, b) => a.zIndex - b.zIndex).map((l, zIndex) => ({ ...l, zIndex }));
  return { ...layout, background, layers };
}
