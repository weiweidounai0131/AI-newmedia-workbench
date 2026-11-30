/**
 * 微信公众号兼容内联 HTML 排版引擎（纯 TypeScript 原生实现，零 Python 依赖）。
 * 主题体系、语义容器语法（::: / Callout）与微信兼容规范源自开源项目：
 * https://github.com/xiaohuailabs/xiaohu-wechat-format (MIT License)
 */
import themesPayload from '../data/wechatThemes.json';
import { isTauriRuntime, tauriInvoke } from '../api/tauriBridge';

export type CssPropMap = Record<string, string | number | undefined>;

export interface WechatTheme {
  id: string;
  category: string;
  categoryLabel: string;
  name: string;
  description: string;
  layout?: 'hero' | 'timeline' | 'card' | string;
  colors: {
    primary: string;
    accent: string;
    background: string;
    blockquote_bg?: string;
    code_bg?: string;
    hr_color?: string;
    footnote_bg?: string;
  };
  decor?: {
    h2?: { prefix_text?: string; suffix_text?: string };
    h1?: { prefix_text?: string };
  };
  hero?: Record<string, string>;
  timeline?: Record<string, string>;
  card?: Record<string, string>;
  styles: Record<string, CssPropMap>;
  dark_mode?: Record<string, CssPropMap>;
}

export interface WechatThemeGroup {
  id: string;
  label: string;
}

export type FontFamilyPreset = 'default' | 'serif' | 'kaiti' | 'rounded';
export type FontSizePreset = 15 | 16 | 17;

export interface CustomThemeOverride {
  accent?: string;
  layout?: 'standard' | 'card' | 'timeline' | 'hero';
  name?: string;
}

export interface FormatRenderOptions {
  themeId: string;
  fontSize?: FontSizePreset;
  fontFamily?: FontFamilyPreset;
  darkPreview?: boolean;
  autoCjkSpacing?: boolean;
  /** AI 自由设计模式下的动态视觉拼合覆盖（主题色 / 布局骨架） */
  customOverride?: CustomThemeOverride | null;
  /** 图片占位符映射：例如 { "img-1": "data:image/png;base64,..." } */
  assetMap?: Record<string, { src: string; name?: string }>;
}

export interface FormatRenderResult {
  html: string;
  plainText: string;
  wordCount: number;
  imageCount: number;
  footnoteCount: number;
  theme: WechatTheme;
}

const RAW_PAYLOAD = themesPayload as unknown as {
  groups: WechatThemeGroup[];
  themes: WechatTheme[];
};

export const WECHAT_THEME_GROUPS: WechatThemeGroup[] = RAW_PAYLOAD.groups;
export const WECHAT_THEMES: WechatTheme[] = RAW_PAYLOAD.themes;

export function getWechatTheme(id: string): WechatTheme {
  return WECHAT_THEMES.find((t) => t.id === id) || WECHAT_THEMES[0];
}

export const FONT_STACKS: Record<FontFamilyPreset, string> = {
  default:
    "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Helvetica Neue', Arial, sans-serif",
  serif:
    "'Songti SC', 'STSong', 'Noto Serif SC', 'Source Han Serif SC', 'SimSun', Georgia, serif",
  kaiti:
    "'Kaiti SC', 'STKaiti', 'LXGW WenKai', 'KaiTi', 'FangSong', Georgia, serif",
  rounded:
    "'Yuanti SC', 'STYuanti', 'Hiragino Maru Gothic ProN', 'PingFang SC', 'Microsoft YaHei UI', sans-serif",
};

const SAFE_INLINE_STYLE_PROPS = new Set([
  'color',
  'background-color',
  'background',
  'font-size',
  'font-family',
  'font-weight',
  'font-style',
  'text-decoration',
  'text-align',
  'text-indent',
  'line-height',
  'letter-spacing',
  'margin-top',
  'margin-bottom',
  'padding',
  'border-radius',
]);

function sanitizeSafeStyle(rawStyle: string): string {
  return rawStyle
    .split(';')
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const idx = pair.indexOf(':');
      if (idx <= 0) return '';
      const prop = pair.slice(0, idx).trim().toLowerCase();
      const val = pair.slice(idx + 1).trim();
      if (!SAFE_INLINE_STYLE_PROPS.has(prop)) return '';
      if (/url\s*\(|expression\s*\(|javascript:/i.test(val)) return '';
      return `${prop}:${val.replace(/"/g, "'")}`;
    })
    .filter(Boolean)
    .join(';');
}

const CALLOUT_META: Record<
  string,
  { border: string; bg: string; icon: string; defaultTitle: string }
> = {
  tip: { border: '#10b981', bg: 'rgba(16,185,129,0.07)', icon: '💡', defaultTitle: '实用建议' },
  note: { border: '#3b82f6', bg: 'rgba(59,130,246,0.07)', icon: '📝', defaultTitle: '补充说明' },
  important: { border: '#8b5cf6', bg: 'rgba(139,92,246,0.07)', icon: '⚡', defaultTitle: '核心观点' },
  warning: { border: '#f59e0b', bg: 'rgba(245,158,11,0.08)', icon: '⚠️', defaultTitle: '注意事项' },
  caution: { border: '#ef4444', bg: 'rgba(239,68,68,0.07)', icon: '🔴', defaultTitle: '风险提醒' },
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toKebab(key: string): string {
  return key.replace(/_/g, '-');
}

function buildStyle(props?: CssPropMap, overrides?: CssPropMap): string {
  const merged: CssPropMap = { ...(props || {}), ...(overrides || {}) };
  const parts: string[] = [];
  for (const [k, v] of Object.entries(merged)) {
    if (v === undefined || v === null || v === '') continue;
    if (k === 'content') continue;
    parts.push(`${toKebab(k)}:${String(v).replace(/"/g, "'")}`);
  }
  return parts.join(';');
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || '#2563eb').replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return `rgba(${r},${g},${b},${alpha})`;
    }
  }
  return `rgba(37,99,235,${alpha})`;
}

/** 保护代码块与 URL 后，自动补全中英文/数字间距 */
export function fixCjkSpacing(md: string): string {
  const slots: string[] = [];
  const stash = (m: string) => {
    const idx = slots.length;
    slots.push(m);
    return `\u0000SLOT_${idx}\u0000`;
  };

  let s = md
    .replace(/```[\s\S]*?```/g, stash)
    .replace(/`[^`\n]+`/g, stash)
    .replace(/<[^>]+>/g, stash)
    .replace(/!\[[^\]]*\]\([^)]+\)/g, stash)
    .replace(/\[[^\]]+\]\([^)]+\)/g, stash)
    .replace(/https?:\/\/[^\s)>\]]+/g, stash);

  s = s
    .replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, '$1 $2')
    .replace(/([A-Za-z0-9])([\u4e00-\u9fff])/g, '$1 $2');

  return s.replace(/\u0000SLOT_(\d+)\u0000/g, (_, n) => slots[Number(n)] ?? '');
}

/** 将加粗内的中文标点移出星号外，避免微信编辑器吞掉加粗 */
export function fixCjkBoldPunctuation(md: string): string {
  return md
    .replace(/\*\*([^*\n]+?)([，。！？；：、])\*\*/g, '**$1**$2')
    .replace(/\*\*([“「《（【])([^*\n]+?)([”」》）】])\*\*/g, '$1**$2**$3');
}

/** 保护代码块/链接/容器语法后，修复中文正文中混杂的半角标点（去 AI 味） */
export function fixZhHalfWidthPunctuation(md: string): string {
  const slots: string[] = [];
  const stash = (m: string) => {
    const idx = slots.length;
    slots.push(m);
    return `\u0003PUNC_${idx}\u0003`;
  };
  let s = md
    .replace(/```[\s\S]*?```/g, stash)
    .replace(/`[^`\n]+`/g, stash)
    .replace(/<[^>]+>/g, stash)
    .replace(/!\[[^\]]*\]\([^)]+\)/g, stash)
    .replace(/\[[^\]]+\]\([^)]+\)/g, stash)
    .replace(/https?:\/\/[^\s)>\]]+/g, stash)
    .replace(/^:::[^\n]*$/gm, stash)
    .replace(/^>\s*\[!\w+\][^\n]*$/gm, stash);

  s = s
    .replace(/([\u4e00-\u9fff]),\s*/g, '$1，')
    .replace(/([\u4e00-\u9fff]);\s*/g, '$1；')
    .replace(/([\u4e00-\u9fff])\?(?=\s|$|[\u4e00-\u9fff”」])/g, '$1？')
    .replace(/([\u4e00-\u9fff])!(?=\s|$|[\u4e00-\u9fff”」])/g, '$1！');

  return s.replace(/\u0003PUNC_(\d+)\u0003/g, (_, n) => slots[Number(n)] ?? '');
}

/** 结合 AI 自由设计覆盖参数合成最终主题对象 */
export function resolveEffectiveTheme(
  themeId: string,
  override?: CustomThemeOverride | null,
): WechatTheme {
  const base = getWechatTheme(themeId);
  if (!override || (!override.accent && !override.layout)) return base;
  const accent = override.accent && /^#[0-9a-fA-F]{3,8}$/.test(override.accent)
    ? override.accent
    : base.colors.accent;
  const layout =
    override.layout === 'standard'
      ? undefined
      : override.layout || base.layout;

  // 若切换到了 card / timeline / hero 但基础主题缺少配置，从同布局默认主题借用骨架参数
  const fallbackCard = getWechatTheme('warm-card').card;
  const fallbackTimeline = getWechatTheme('timeline-green').timeline;
  const fallbackHero = getWechatTheme('zen-minimal').hero;

  const styles: Record<string, CssPropMap> = {};
  for (const [k, v] of Object.entries(base.styles || {})) {
    styles[k] = { ...v };
  }
  if (override.accent && accent !== base.colors.accent) {
    if (styles.strong) styles.strong.color = accent;
    if (styles.a) styles.a.color = accent;
    if (styles.h2 && typeof styles.h2.border_left === 'string') {
      styles.h2.border_left = styles.h2.border_left.replace(/#[0-9a-fA-F]{3,8}/, accent);
    }
    if (styles.h2 && typeof styles.h2.border_bottom === 'string') {
      styles.h2.border_bottom = styles.h2.border_bottom.replace(/#[0-9a-fA-F]{3,8}/, accent);
    }
    if (styles.h3 && typeof styles.h3.color === 'string') {
      styles.h3.color = accent;
    }
  }

  return {
    ...base,
    name: override.name || `${base.name} · AI自由设计`,
    layout,
    card: layout === 'card' ? base.card || fallbackCard : base.card,
    timeline: layout === 'timeline' ? base.timeline || fallbackTimeline : base.timeline,
    hero: layout === 'hero' ? base.hero || fallbackHero : base.hero,
    colors: {
      ...base.colors,
      accent,
    },
    styles,
  };
}

const TEXT_STYLE_KEYS = new Set([
  'wrapper',
  'p',
  'h1',
  'h1_inner',
  'h2',
  'h2_inner',
  'h3',
  'h4',
  'h5',
  'h6',
  'list_item_text',
  'blockquote_p',
  'td',
  'th',
]);

function getEffectiveStyle(
  theme: WechatTheme,
  key: string,
  darkPreview: boolean,
  overrideFontFamily?: string,
): CssPropMap {
  const base = { ...(theme.styles?.[key] || {}) };
  let merged = base;
  if (darkPreview) {
    const dm = theme.dark_mode?.[key];
    if (dm) {
      merged = { ...base, ...dm };
    } else if (key === 'wrapper') {
      merged = { ...base, background_color: '#19191c', color: '#e5e7eb' };
    } else if (key === 'p' || key === 'list_item_text' || key === 'blockquote_p' || key === 'td') {
      merged = { ...base, color: '#d4d4d8' };
    } else if (key === 'h1' || key === 'h3' || key === 'h4' || key === 'h5' || key === 'h6') {
      if (!String(base.background || '').includes('gradient')) {
        merged = { ...base, color: '#f4f4f5' };
      }
    } else if (key === 'blockquote') {
      merged = { ...base, background: 'rgba(255,255,255,0.05)', color: '#d4d4d8' };
    }
  }
  // 用户显式选择了非默认字体（宋体/楷体/圆体）时，覆盖所有正文/标题/列表自带 font_family
  if (overrideFontFamily && TEXT_STYLE_KEYS.has(key)) {
    merged = { ...merged, font_family: overrideFontFamily };
  }
  return merged;
}

interface RenderCtx {
  theme: WechatTheme;
  darkPreview: boolean;
  fontSize: FontSizePreset;
  fontFamily: string;
  overrideFontFamily?: string;
  assetMap: Record<string, { src: string; name?: string }>;
  footnotes: { label: string; url: string }[];
  h2Counter: number;
  imageCount: number;
}

function resolveImgSrc(rawUrl: string, ctx: RenderCtx): string {
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('asset://')) {
    const key = trimmed.slice('asset://'.length);
    return ctx.assetMap[key]?.src || '';
  }
  if (ctx.assetMap[trimmed]) {
    return ctx.assetMap[trimmed].src;
  }
  return trimmed;
}

let inlineScopeSeq = 0;

function renderInline(text: string, ctx: RenderCtx): string {
  const scope = ++inlineScopeSeq;
  const codeSlots: string[] = [];
  const tagSlots: string[] = [];
  const stashTag = (html: string) => {
    const idx = tagSlots.length;
    tagSlots.push(html);
    return `\u0002T${scope}_${idx}\u0002`;
  };

  // 1. 行内代码
  let s = text.replace(/`([^`]+)`/g, (_, code: string) => {
    const style = buildStyle(getEffectiveStyle(ctx.theme, 'code', ctx.darkPreview), {
      font_family: 'Menlo, Consolas, "Courier New", monospace',
    });
    const idx = codeSlots.length;
    codeSlots.push(`<code style="${style}">${escapeHtml(code)}</code>`);
    return `\u0001C${scope}_${idx}\u0001`;
  });

  // 2. 图片行内语法（直接入 tagSlots；底部不显示图片名称/文件名）
  s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt: string, url: string) => {
    const src = resolveImgSrc(url, ctx);
    ctx.imageCount += 1;
    const imgStyle = buildStyle(getEffectiveStyle(ctx.theme, 'img', ctx.darkPreview), {
      max_width: '100%',
      height: 'auto',
      display: 'block',
      margin: '0 auto',
      border_radius: (ctx.theme.styles?.img?.border_radius as string) || '8px',
    });
    const wrapStyle = buildStyle(getEffectiveStyle(ctx.theme, 'img_wrapper', ctx.darkPreview), {
      text_align: 'center',
      margin: '18px 0',
    });
    if (!src) {
      return stashTag(
        `<section style="${wrapStyle};padding:20px;border:1px dashed ${ctx.theme.colors.accent};border-radius:8px;color:#86909c;font-size:13px;">[图片素材：${escapeHtml(alt || url)}]</section>`,
      );
    }
    return stashTag(
      `<section style="${wrapStyle}"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" style="${imgStyle}" /></section>`,
    );
  });

  // 3. 外链自动转微信兼容脚注（同样直接入 tagSlots）
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, (_, label: string, url: string) => {
    let idx = ctx.footnotes.findIndex((f) => f.url === url);
    if (idx < 0) {
      ctx.footnotes.push({ label: label.trim(), url: url.trim() });
      idx = ctx.footnotes.length - 1;
    }
    const aStyle = buildStyle(getEffectiveStyle(ctx.theme, 'a', ctx.darkPreview), {
      text_decoration: 'none',
    });
    const supStyle = buildStyle(getEffectiveStyle(ctx.theme, 'footnote_sup', ctx.darkPreview), {
      font_size: '11px',
      color: ctx.theme.colors.accent,
      margin_left: '2px',
    });
    return stashTag(
      `<span style="${aStyle}">${escapeHtml(label)}</span><sup style="${supStyle}">[${idx + 1}]</sup>`,
    );
  });

  // 4. 白名单透传微信编辑器行内样式标签（<u> / <s> / <span style="...">），按 scope 隔离占位符支持任意深度嵌套
  let guard = 0;
  while (guard < 8) {
    guard += 1;
    let changed = false;
    s = s.replace(/<(u|s)>([\s\S]*?)<\/\1>/gi, (_, tag: string, inner: string) => {
      changed = true;
      const t = tag.toLowerCase();
      const renderedInner = renderInline(inner, ctx);
      if (t === 'u') {
        return stashTag(`<span style="text-decoration:underline;text-underline-offset:3px;">${renderedInner}</span>`);
      }
      return stashTag(`<del style="opacity:0.65;text-decoration:line-through;">${renderedInner}</del>`);
    });
    s = s.replace(/<span\s+style="([^"]+)"\s*>([\s\S]*?)<\/span>/gi, (_, rawStyle: string, inner: string) => {
      changed = true;
      const safe = sanitizeSafeStyle(rawStyle);
      const renderedInner = renderInline(inner, ctx);
      if (!safe) return renderedInner;
      return stashTag(`<span style="${safe}">${renderedInner}</span>`);
    });
    if (!changed) break;
  }

  // 5. 转义其余裸 HTML 字符
  s = escapeHtml(s);

  // 6. Markdown 粗斜体 / 粗体 / 斜体 / 删除线
  const strongStyle = buildStyle(getEffectiveStyle(ctx.theme, 'strong', ctx.darkPreview), {
    font_weight: '700',
  });
  const emStyle = buildStyle(getEffectiveStyle(ctx.theme, 'em', ctx.darkPreview), {
    font_style: 'italic',
  });
  s = s
    .replace(/\*\*\*([^*]+)\*\*\*/g, `<strong style="${strongStyle}"><em style="${emStyle}">$1</em></strong>`)
    .replace(/\*\*([^*]+)\*\*/g, `<strong style="${strongStyle}">$1</strong>`)
    .replace(/\*([^*\n]+)\*/g, `<em style="${emStyle}">$1</em>`)
    .replace(/~~([^~]+)~~/g, `<del style="opacity:0.65;text-decoration:line-through;">$1</del>`);

  // 7. 仅还原当前 scope 写入的占位符，绝对不误伤外层未展开的占位符
  const tagRe = new RegExp(`\\u0002T${scope}_(\\d+)\\u0002`, 'g');
  const codeRe = new RegExp(`\\u0001C${scope}_(\\d+)\\u0001`, 'g');
  for (let pass = 0; pass < 6 && s.includes(`\u0002T${scope}_`); pass++) {
    s = s.replace(tagRe, (m, n) => tagSlots[Number(n)] ?? m);
  }
  s = s.replace(codeRe, (m, n) => codeSlots[Number(n)] ?? m);
  return s;
}

function renderContainer(kind: string, title: string, bodyLines: string[], ctx: RenderCtx): string {
  const accent = ctx.theme.colors.accent || '#2563eb';
  const surface = ctx.darkPreview ? 'rgba(255,255,255,0.05)' : hexToRgba(accent, 0.05);
  const border = ctx.darkPreview ? 'rgba(255,255,255,0.12)' : hexToRgba(accent, 0.2);
  const textColor = ctx.darkPreview ? '#e4e4e7' : ctx.theme.colors.primary || '#2c2c2c';
  const mutedColor = ctx.darkPreview ? '#a1a1aa' : '#6b7280';
  const lines = bodyLines.map((l) => l.trim()).filter(Boolean);

  if (kind === 'stat') {
    const items = lines.map((line) => {
      const [val, label] = line.split(/[|｜]/).map((x) => x.trim());
      return { val: val || line, label: label || '' };
    });
    const cols = items
      .map(
        (it) =>
          `<section style="flex:1;min-width:96px;text-align:center;padding:12px 10px;border-radius:10px;background:${ctx.darkPreview ? 'rgba(255,255,255,0.04)' : '#ffffff'};border:1px solid ${border};"><section style="font-size:22px;font-weight:700;color:${accent};line-height:1.25;">${escapeHtml(it.val)}</section>${it.label ? `<section style="margin-top:5px;font-size:12px;color:${mutedColor};line-height:1.4;">${escapeHtml(it.label)}</section>` : ''}</section>`,
      )
      .join('');
    return `<section style="margin:22px 0;padding:12px;border-radius:12px;background:${surface};border:1px solid ${border};">${title ? `<section style="font-size:13px;font-weight:600;color:${accent};margin-bottom:10px;text-align:center;">${escapeHtml(title)}</section>` : ''}<section style="display:flex;flex-wrap:wrap;gap:10px;">${cols}</section></section>`;
  }

  if (kind === 'quote') {
    const content = lines.map((l) => `<p style="margin:0 0 8px 0;font-size:${ctx.fontSize}px;line-height:1.8;color:${textColor};">${renderInline(l, ctx)}</p>`).join('');
    return `<section style="margin:24px 0;padding:20px 22px;border-radius:12px;background:${surface};border-left:4px solid ${accent};position:relative;"><section style="font-size:28px;line-height:1;color:${accent};opacity:0.45;font-family:Georgia,serif;margin-bottom:6px;">“</section>${content}${title ? `<section style="margin-top:8px;text-align:right;font-size:13px;color:${mutedColor};">—— ${escapeHtml(title)}</section>` : ''}</section>`;
  }

  if (kind === 'dialogue') {
    const rows = lines
      .map((line, i) => {
        const m = line.match(/^([^:：]{1,16})[:：]\s*(.+)$/);
        const speaker = m ? m[1].trim() : `对话 ${i + 1}`;
        const msg = m ? m[2].trim() : line;
        const isRight = i % 2 === 1;
        const bubbleBg = isRight
          ? ctx.darkPreview
            ? hexToRgba(accent, 0.25)
            : hexToRgba(accent, 0.12)
          : ctx.darkPreview
            ? 'rgba(255,255,255,0.08)'
            : '#f3f4f6';
        return `<section style="display:flex;flex-direction:column;align-items:${isRight ? 'flex-end' : 'flex-start'};margin-bottom:12px;"><span style="font-size:12px;color:${mutedColor};margin-bottom:4px;">${escapeHtml(speaker)}</span><section style="max-width:86%;padding:10px 14px;border-radius:${isRight ? '12px 2px 12px 12px' : '2px 12px 12px 12px'};background:${bubbleBg};color:${textColor};font-size:${ctx.fontSize - 1}px;line-height:1.7;">${renderInline(msg, ctx)}</section></section>`;
      })
      .join('');
    return `<section style="margin:22px 0;padding:16px;border-radius:12px;border:1px solid ${border};background:${ctx.darkPreview ? 'rgba(255,255,255,0.02)' : '#fafafa'};">${title ? `<section style="font-size:13px;font-weight:600;color:${accent};margin-bottom:12px;padding-bottom:8px;border-bottom:1px dashed ${border};">💬 ${escapeHtml(title)}</section>` : ''}${rows}</section>`;
  }

  if (kind === 'timeline' || kind === 'steps') {
    const rows = lines
      .map((line, idx) => {
        const parts = line.split(/[|｜]/);
        const head = parts.length > 1 ? parts[0].trim() : kind === 'steps' ? `Step 0${idx + 1}` : `0${idx + 1}`;
        const body = parts.length > 1 ? parts.slice(1).join(' | ').trim() : line;
        return `<section style="display:flex;align-items:flex-start;margin-bottom:${idx === lines.length - 1 ? 0 : 14}px;"><section style="flex-shrink:0;min-width:24px;height:24px;border-radius:12px;background:${accent};color:#ffffff;font-size:12px;font-weight:700;text-align:center;line-height:24px;margin-right:12px;margin-top:2px;">${idx + 1}</section><section style="flex:1;padding-bottom:${idx === lines.length - 1 ? 0 : 10}px;border-bottom:${idx === lines.length - 1 ? 'none' : `1px dashed ${border}`};">${parts.length > 1 ? `<section style="font-size:13px;font-weight:700;color:${accent};margin-bottom:3px;">${escapeHtml(head)}</section>` : ''}<section style="font-size:${ctx.fontSize - 1}px;line-height:1.75;color:${textColor};">${renderInline(body, ctx)}</section></section></section>`;
      })
      .join('');
    return `<section style="margin:22px 0;padding:18px;border-radius:12px;background:${surface};border:1px solid ${border};">${title ? `<section style="font-size:14px;font-weight:700;color:${accent};margin-bottom:14px;">${escapeHtml(title)}</section>` : ''}${rows}</section>`;
  }

  if (kind === 'compare') {
    const rows = lines
      .map((line) => {
        const [left, right] = line.split(/[|｜]/).map((x) => x.trim());
        return `<section style="display:flex;gap:10px;margin-bottom:8px;"><section style="flex:1;padding:10px 12px;border-radius:8px;background:${ctx.darkPreview ? 'rgba(255,255,255,0.05)' : '#f8fafc'};font-size:${ctx.fontSize - 1}px;color:${mutedColor};line-height:1.6;">${renderInline(left || line, ctx)}</section><section style="flex:1;padding:10px 12px;border-radius:8px;background:${surface};border:1px solid ${border};font-size:${ctx.fontSize - 1}px;color:${textColor};line-height:1.6;">${renderInline(right || '', ctx)}</section></section>`;
      })
      .join('');
    return `<section style="margin:22px 0;">${title ? `<section style="font-size:14px;font-weight:700;color:${accent};margin-bottom:10px;">${escapeHtml(title)}</section>` : ''}${rows}</section>`;
  }

  if (kind === 'gallery') {
    const imgs = lines
      .map(
        (l) =>
          `<section style="flex:0 0 82%;min-width:220px;scroll-snap-align:start;">${renderInline(l, ctx)}</section>`,
      )
      .join('');
    return `<section style="margin:22px 0;padding:14px;border-radius:12px;background:${surface};border:1px solid ${border};">${title ? `<section style="font-size:13px;font-weight:600;color:${accent};margin-bottom:10px;">🖼️ ${escapeHtml(title)}（左右滑动浏览）</section>` : ''}<section style="display:flex;gap:10px;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:4px;">${imgs}</section></section>`;
  }

  if (kind === 'longimage') {
    const imgs = lines.map((l) => renderInline(l, ctx)).join('');
    return `<section style="margin:22px 0;padding:12px;border-radius:12px;background:${surface};border:1px solid ${border};">${title ? `<section style="font-size:13px;font-weight:600;color:${accent};margin-bottom:8px;">↕️ ${escapeHtml(title)}（上下滑动查看全图）</section>` : ''}<section style="max-height:420px;overflow-y:auto;border-radius:8px;">${imgs}</section></section>`;
  }

  if (kind === 'intro') {
    const label = title || '引言';
    const gradBg = ctx.darkPreview
      ? `linear-gradient(135deg, ${hexToRgba(accent, 0.22)} 0%, rgba(255,255,255,0.03) 100%)`
      : `linear-gradient(135deg, ${hexToRgba(accent, 0.11)} 0%, ${hexToRgba(accent, 0.03)} 55%, #ffffff 100%)`;
    const content = lines
      .map(
        (l) =>
          `<p style="margin:0 0 8px 0;font-size:${ctx.fontSize - 1}px;line-height:1.82;color:${textColor};">${renderInline(l, ctx)}</p>`,
      )
      .join('');
    return `<section style="margin:20px 0 26px;padding:14px 18px;border-radius:10px;background:${gradBg};border-left:4px solid ${accent};border-bottom:1.5px dashed ${hexToRgba(accent, 0.45)};box-shadow:0 4px 14px ${hexToRgba(accent, 0.08)};"><section style="font-size:16px;font-weight:700;color:${ctx.darkPreview ? '#f4f4f5' : '#1f2937'};letter-spacing:0.5px;${content ? 'margin-bottom:10px;' : ''}">${escapeHtml(label)}</section>${content}</section>`;
  }

  if (kind === 'end') {
    const cta = title || lines.join(' ');
    const lineBg = ctx.darkPreview ? 'rgba(255,255,255,0.16)' : hexToRgba(accent, 0.28);
    return `<section style="margin:34px 0 18px;text-align:center;"><section style="display:flex;align-items:center;justify-content:center;gap:12px;"><section style="flex:1;max-width:72px;height:1px;background:${lineBg};"></section><span style="font-size:12px;font-weight:700;letter-spacing:3px;color:${accent};">END</span><section style="flex:1;max-width:72px;height:1px;background:${lineBg};"></section></section>${cta ? `<p style="margin:12px 0 0 0;font-size:13px;line-height:1.7;color:${mutedColor};">${renderInline(cta, ctx)}</p>` : ''}</section>`;
  }

  if (kind === 'history') {
    const label = title || '往期回顾';
    const items = lines
      .map((l) => l.replace(/^[-*•·]\s*/, '').trim())
      .filter(Boolean)
      .map(
        (l) =>
          `<p style="margin:0 0 7px 0;font-size:${ctx.fontSize - 2}px;line-height:1.7;color:${textColor};"><span style="color:${accent};font-weight:700;margin-right:6px;">·</span>${renderInline(l, ctx)}</p>`,
      )
      .join('');
    return `<section style="margin:26px 0;padding:16px 18px;border-radius:10px;background:${ctx.darkPreview ? 'rgba(255,255,255,0.04)' : '#fafafa'};border:1px solid ${ctx.darkPreview ? 'rgba(255,255,255,0.1)' : '#eeeeee'};"><section style="font-size:13px;font-weight:700;color:${accent};margin-bottom:10px;">📚 ${escapeHtml(label)}</section>${items}</section>`;
  }

  if (kind === 'video') {
    const url = lines[0] || '';
    const desc = lines.slice(1).join(' ');
    const label = title || '推荐观看视频';
    const linkHtml = url ? renderInline(`[观看视频](${url})`, ctx) : '';
    return `<section style="display:flex;align-items:center;gap:14px;margin:22px 0;padding:14px 16px;background:#1f2329;border-radius:12px;"><section style="width:40px;height:40px;border-radius:20px;background:${accent};color:#ffffff;display:flex;align-items:center;justify-content:center;font-size:15px;flex-shrink:0;">▶</section><section style="flex:1;min-width:0;"><p style="margin:0 0 4px 0;font-size:14px;font-weight:700;color:#ffffff;">${escapeHtml(label)}</p>${desc ? `<p style="margin:0 0 4px 0;font-size:12px;color:#9ca3af;line-height:1.5;">${escapeHtml(desc)}</p>` : ''}${linkHtml ? `<p style="margin:0;font-size:12px;color:#93c5fd;">${linkHtml}</p>` : ''}</section></section>`;
  }

  // byline / 默认卡片容器
  const label = title || (kind === 'byline' ? '写在最后' : '要点卡片');
  const content = lines
    .map((l) => `<p style="margin:0 0 8px 0;font-size:${ctx.fontSize - 1}px;line-height:1.8;color:${textColor};">${renderInline(l, ctx)}</p>`)
    .join('');
  return `<section style="margin:22px 0;padding:16px 18px;border-radius:10px;background:${surface};border-left:3px solid ${accent};border:1px solid ${border};"><section style="font-size:13px;font-weight:700;color:${accent};margin-bottom:8px;">✦ ${escapeHtml(label)}</section>${content}</section>`;
}

function renderHeading(level: number, rawText: string, ctx: RenderCtx): string {
  const tag = `h${Math.min(6, Math.max(1, level))}`;
  const styleObj = getEffectiveStyle(ctx.theme, tag, ctx.darkPreview, ctx.overrideFontFamily);
  const inline = renderInline(rawText.trim(), ctx);

  if (level === 1 && ctx.theme.styles?.h1_inner) {
    const outer = buildStyle(styleObj);
    const inner = buildStyle(getEffectiveStyle(ctx.theme, 'h1_inner', ctx.darkPreview, ctx.overrideFontFamily));
    return `<h1 style="${outer}"><span style="${inner}">${inline}</span></h1>`;
  }

  if (level === 2) {
    ctx.h2Counter += 1;
    const prefixTpl = ctx.theme.decor?.h2?.prefix_text;
    const numStr = String(ctx.h2Counter).padStart(2, '0');
    const prefixText = prefixTpl
      ? prefixTpl.replace(/\{0?n\}/g, numStr)
      : '';

    if (ctx.theme.styles?.h2_inner || ctx.theme.styles?.h2_prefix) {
      const outer = buildStyle(styleObj);
      const prefixHtml = prefixText
        ? `<span style="${buildStyle(getEffectiveStyle(ctx.theme, 'h2_prefix', ctx.darkPreview))}">${escapeHtml(prefixText)}</span>`
        : '';
      const innerHtml = `<span style="${buildStyle(getEffectiveStyle(ctx.theme, 'h2_inner', ctx.darkPreview, ctx.overrideFontFamily))}">${inline}</span>`;
      return `<h2 style="${outer}">${prefixHtml}${innerHtml}</h2>`;
    }
    return `<h2 style="${buildStyle(styleObj)}">${prefixText ? `${escapeHtml(prefixText)} ` : ''}${inline}</h2>`;
  }

  return `<${tag} style="${buildStyle(styleObj)}">${inline}</${tag}>`;
}

function renderList(ordered: boolean, items: string[], ctx: RenderCtx): string {
  const wrapStyle = buildStyle(getEffectiveStyle(ctx.theme, 'list_wrapper', ctx.darkPreview), {
    margin: '14px 0 18px 0',
  });
  const rowStyle = buildStyle(getEffectiveStyle(ctx.theme, 'list_item_row', ctx.darkPreview), {
    display: 'flex',
    align_items: 'flex-start',
    margin_bottom: '8px',
  });
  const bulletStyle = buildStyle(
    getEffectiveStyle(ctx.theme, ordered ? 'ol_item_bullet' : 'list_item_bullet', ctx.darkPreview),
    {
      flex_shrink: '0',
      margin_right: '8px',
      color: ordered
        ? (getEffectiveStyle(ctx.theme, 'ol_item_bullet', ctx.darkPreview).color as string) || '#ffffff'
        : ctx.theme.colors.accent,
      font_weight: '700',
    },
  );
  const textStyle = buildStyle(getEffectiveStyle(ctx.theme, 'list_item_text', ctx.darkPreview, ctx.overrideFontFamily), {
    flex: '1',
    font_size: `${ctx.fontSize}px`,
    line_height: '1.78',
  });

  const rows = items
    .map((item, idx) => {
      const marker = ordered ? `${idx + 1}` : '•';
      const markerStyle = ordered
        ? `${bulletStyle};display:inline-block;min-width:20px;height:20px;line-height:20px;text-align:center;border-radius:10px;background:${ctx.theme.colors.accent};color:#ffffff;font-size:12px;margin-top:3px;`
        : `${bulletStyle};font-size:${ctx.fontSize}px;line-height:1.78;`;
      return `<section style="${rowStyle}"><span style="${markerStyle}">${marker}</span><section style="${textStyle}">${renderInline(item, ctx)}</section></section>`;
    })
    .join('');

  return `<section style="${wrapStyle}">${rows}</section>`;
}

function renderTable(lines: string[], ctx: RenderCtx): string {
  const parseRow = (row: string) =>
    row
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());

  const header = parseRow(lines[0]);
  const bodyRows = lines.slice(2).map(parseRow);
  const tableStyle = buildStyle(getEffectiveStyle(ctx.theme, 'table', ctx.darkPreview), {
    width: '100%',
    border_collapse: 'collapse',
    margin: '18px 0',
    font_size: `${ctx.fontSize - 1}px`,
  });
  const thStyle = buildStyle(getEffectiveStyle(ctx.theme, 'th', ctx.darkPreview), {
    padding: '9px 12px',
    text_align: 'left',
    font_weight: '600',
    border: `1px solid ${ctx.darkPreview ? 'rgba(255,255,255,0.14)' : '#e5e7eb'}`,
  });
  const tdStyle = buildStyle(getEffectiveStyle(ctx.theme, 'td', ctx.darkPreview), {
    padding: '8px 12px',
    border: `1px solid ${ctx.darkPreview ? 'rgba(255,255,255,0.1)' : '#e5e7eb'}`,
    line_height: '1.6',
  });

  const thead = `<thead><tr>${header.map((c) => `<th style="${thStyle}">${renderInline(c, ctx)}</th>`).join('')}</tr></thead>`;
  const tbody = `<tbody>${bodyRows.map((r) => `<tr>${r.map((c) => `<td style="${tdStyle}">${renderInline(c, ctx)}</td>`).join('')}</tr>`).join('')}</tbody>`;
  return `<section style="overflow-x:auto;margin:18px 0;"><table style="${tableStyle}">${thead}${tbody}</table></section>`;
}

function applyLayoutWrapper(
  blocks: { isH1?: boolean; isH2: boolean; isStandaloneCard?: boolean; html: string }[],
  ctx: RenderCtx,
): string {
  const layout = ctx.theme.layout;
  if (layout === 'card' && ctx.theme.card) {
    const c = ctx.theme.card;
    const groups: string[][] = [];
    let current: string[] = [];
    for (const b of blocks) {
      if (b.isH2 && current.length > 0) {
        groups.push(current);
        current = [b.html];
      } else {
        current.push(b.html);
      }
    }
    if (current.length > 0) groups.push(current);
    const cardBg = ctx.darkPreview ? '#232329' : c.card_bg || '#ffffff';
    const cardBorder = ctx.darkPreview ? '1px solid rgba(255,255,255,0.08)' : c.card_border || '1px solid rgba(0,0,0,0.06)';
    const cardRadius = c.card_radius || '16px';
    const cardShadow = ctx.darkPreview ? '0 8px 24px rgba(0,0,0,0.35)' : c.card_shadow || '0 6px 20px rgba(0,0,0,0.04)';
    return groups
      .map(
        (g) =>
          `<section style="background:${cardBg};border:${cardBorder};border-radius:${cardRadius};box-shadow:${cardShadow};padding:20px 18px;margin-bottom:18px;">${g.join('\n')}</section>`,
      )
      .join('\n');
  }

  if (layout === 'timeline' && ctx.theme.timeline) {
    const tl = ctx.theme.timeline;
    const lineColor = tl.line_color || ctx.theme.colors.accent;
    const groups: { h2: boolean; html: string }[] = [];
    let buf: string[] = [];
    let hasH2 = false;
    for (const b of blocks) {
      if (b.isH2) {
        if (buf.length > 0) groups.push({ h2: hasH2, html: buf.join('\n') });
        buf = [b.html];
        hasH2 = true;
      } else if (hasH2 && b.isStandaloneCard) {
        // 遇到独立提示卡片/语义容器/分割线时自动结束当前时间轴节点，避免竖线拖穿文末警告卡
        if (buf.length > 0) groups.push({ h2: true, html: buf.join('\n') });
        buf = [];
        hasH2 = false;
        groups.push({ h2: false, html: b.html });
      } else {
        buf.push(b.html);
      }
    }
    if (buf.length > 0) groups.push({ h2: hasH2, html: buf.join('\n') });

    return groups
      .map((g) => {
        if (!g.h2) return g.html;
        return `<section style="position:relative;padding-left:20px;margin:18px 0;border-left:2px solid ${lineColor};"><span style="position:absolute;left:-6px;top:6px;width:10px;height:10px;border-radius:50%;background:${lineColor};display:inline-block;"></span>${g.html}</section>`;
      })
      .join('\n');
  }

  if (layout === 'hero') {
    const firstIsH1 = blocks.length > 0 && Boolean(blocks[0].isH1);
    if (firstIsH1) {
      const heroHead = blocks[0].html;
      const rest = blocks.slice(1).map((b) => b.html).join('\n');
      return `${heroHead}\n<section style="padding:18px 20px 24px;">${rest}</section>`;
    }
    return `<section style="padding:20px 20px 24px;">${blocks.map((b) => b.html).join('\n')}</section>`;
  }

  return blocks.map((b) => b.html).join('\n');
}

export function renderWechatArticle(markdownInput: string, options: FormatRenderOptions): FormatRenderResult {
  const theme = resolveEffectiveTheme(options.themeId, options.customOverride);
  const darkPreview = Boolean(options.darkPreview);
  const fontSize: FontSizePreset = options.fontSize || 16;
  const fontFamilyPreset = options.fontFamily || 'default';
  const fontFamily = FONT_STACKS[fontFamilyPreset];
  const overrideFontFamily = fontFamilyPreset === 'default' ? undefined : fontFamily;

  let md = (markdownInput || '')
    .replace(/\r\n/g, '\n')
    .replace(/^\s*<!--\s*THEME:[\s\S]*?-->\s*/i, '')
    .trim();
  md = fixZhHalfWidthPunctuation(md);
  if (options.autoCjkSpacing !== false) {
    md = fixCjkSpacing(md);
  }
  md = fixCjkBoldPunctuation(md);

  const ctx: RenderCtx = {
    theme,
    darkPreview,
    fontSize,
    fontFamily,
    overrideFontFamily,
    assetMap: options.assetMap || {},
    footnotes: [],
    h2Counter: 0,
    imageCount: 0,
  };

  const lines = md.split('\n');
  const blocks: { isH1?: boolean; isH2: boolean; isStandaloneCard?: boolean; html: string }[] = [];
  let i = 0;

  while (i < lines.length) {
    const loopGuardStart = i;
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. 围栏代码块 ```
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim() || 'code';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      const blockStyle = buildStyle(getEffectiveStyle(theme, 'code_block', darkPreview), {
        border_radius: '8px',
        overflow: 'hidden',
        margin: '18px 0',
      });
      const headerStyle = buildStyle(getEffectiveStyle(theme, 'code_header', darkPreview), {
        padding: '6px 12px',
        font_size: '12px',
        display: 'flex',
        justify_content: 'space-between',
      });
      const preStyle = buildStyle(getEffectiveStyle(theme, 'pre', darkPreview), {
        margin: '0',
        padding: '12px 14px',
        overflow_x: 'auto',
        font_size: '13px',
        line_height: '1.6',
        font_family: 'Menlo, Consolas, "Courier New", monospace',
      });
      const codeStyle = buildStyle(getEffectiveStyle(theme, 'pre_code', darkPreview), {
        font_family: 'inherit',
        white_space: 'pre',
      });
      blocks.push({
        isH2: false,
        html: `<section style="${blockStyle}"><section style="${headerStyle}"><span>● ● ●</span><span>${escapeHtml(lang)}</span></section><pre style="${preStyle}"><code style="${codeStyle}">${escapeHtml(codeLines.join('\n'))}</code></pre></section>`,
      });
      continue;
    }

    // 2. 自定义语义容器 :::type[title]
    const fenceMatch = trimmed.match(/^:::(\w+)(?:\[([^\]]*)\])?\s*$/);
    if (fenceMatch) {
      const kind = fenceMatch[1].toLowerCase();
      const cTitle = (fenceMatch[2] || '').trim();
      const bodyLines: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== ':::') {
        bodyLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push({ isH2: false, isStandaloneCard: true, html: renderContainer(kind, cTitle, bodyLines, ctx) });
      continue;
    }

    // 3. 标题 # ~ ######
    const hMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      blocks.push({ isH1: level === 1, isH2: level === 2, html: renderHeading(level, hMatch[2], ctx) });
      i += 1;
      continue;
    }

    // 4. 分割线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      const hrStyle = buildStyle(getEffectiveStyle(theme, 'hr', darkPreview), {
        border: 'none',
        border_top: `1px solid ${darkPreview ? 'rgba(255,255,255,0.14)' : theme.colors.hr_color || '#e5e7eb'}`,
        margin: '26px 0',
      });
      blocks.push({ isH2: false, isStandaloneCard: true, html: `<hr style="${hrStyle}" />` });
      i += 1;
      continue;
    }

    // 5. 快捷金句卡 (>> 白底阴影金句卡 / >>> 居中顶线金句卡) & Callout & 引用块（输出为微信兼容 <section>）
    if (trimmed.startsWith('>>>') || trimmed.startsWith('>>')) {
      const triple = trimmed.startsWith('>>>');
      const prefix = triple ? /^>>>\s?/ : /^>>\s?/;
      const qLines: string[] = [];
      while (i < lines.length && prefix.test(lines[i].trim())) {
        qLines.push(lines[i].trim().replace(prefix, ''));
        i += 1;
      }
      const accent = theme.colors.accent || '#2563eb';
      const cardBg = darkPreview ? '#232329' : '#ffffff';
      const textColor = darkPreview ? '#f4f4f5' : theme.colors.primary || '#1f2937';
      const cardStyle = triple
        ? `margin:26px 0;padding:22px 24px;border-radius:12px;background:${cardBg};border-top:3px solid ${accent};box-shadow:0 6px 20px rgba(15,23,42,0.06);text-align:center;`
        : `margin:24px 0;padding:18px 22px;border-radius:12px;background:${cardBg};border:1px solid ${darkPreview ? 'rgba(255,255,255,0.1)' : '#eef0f3'};box-shadow:0 6px 18px rgba(15,23,42,0.05);`;
      blocks.push({
        isH2: false,
        html: `<section style="${cardStyle}">${qLines
          .filter(Boolean)
          .map(
            (q) =>
              `<p style="margin:0 0 6px 0;font-size:${fontSize}px;font-weight:600;line-height:1.8;color:${textColor};">${renderInline(q, ctx)}</p>`,
          )
          .join('')}</section>`,
      });
      continue;
    }

    if (trimmed.startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const calloutMatch = qLines[0]?.match(/^\[!(tip|note|important|warning|caution|callout)\]\s*(.*)$/i);
      if (calloutMatch) {
        const typeKey = calloutMatch[1].toLowerCase();
        const accent = theme.colors.accent || '#2563eb';
        const meta =
          typeKey === 'callout'
            ? { border: accent, bg: hexToRgba(accent, 0.07), icon: '✦', defaultTitle: '重点提示' }
            : CALLOUT_META[typeKey] || CALLOUT_META.note;
        const cTitle = calloutMatch[2].trim() || meta.defaultTitle;
        const body = qLines.slice(1).filter(Boolean);
        const bg = darkPreview ? 'rgba(255,255,255,0.06)' : meta.bg;
        const textColor = darkPreview ? '#e4e4e7' : theme.colors.primary || '#333333';
        blocks.push({
          isH2: false,
          isStandaloneCard: true,
          html: `<section style="margin:20px 0;padding:14px 16px;border-left:4px solid ${meta.border};background:${bg};border-radius:8px;"><section style="font-size:14px;font-weight:700;color:${meta.border};margin-bottom:6px;">${meta.icon} ${escapeHtml(cTitle)}</section>${body.map((b) => `<p style="margin:0 0 6px 0;font-size:${fontSize - 1}px;line-height:1.75;color:${textColor};">${renderInline(b, ctx)}</p>`).join('')}</section>`,
        });
      } else {
        const bqStyle = buildStyle(getEffectiveStyle(theme, 'blockquote', darkPreview), {
          margin: '18px 0',
        });
        const bqpStyle = buildStyle(getEffectiveStyle(theme, 'blockquote_p', darkPreview, overrideFontFamily), {
          font_size: `${fontSize - 1}px`,
          margin_top: '0',
          margin_bottom: '6px',
        });
        // 微信新版编辑器会重写 blockquote 剥掉样式，统一输出为 <section>
        blocks.push({
          isH2: false,
          html: `<section style="${bqStyle}">${qLines.filter(Boolean).map((q) => `<p style="${bqpStyle}">${renderInline(q, ctx)}</p>`).join('')}</section>`,
        });
      }
      continue;
    }

    // 6. GFM 表格
    if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
      const tLines: string[] = [lines[i], lines[i + 1]];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|')) {
        tLines.push(lines[i]);
        i += 1;
      }
      blocks.push({ isH2: false, html: renderTable(tLines, ctx) });
      continue;
    }

    // 7. 无序列表
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i += 1;
      }
      blocks.push({ isH2: false, html: renderList(false, items, ctx) });
      continue;
    }

    // 8. 有序列表
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push({ isH2: false, html: renderList(true, items, ctx) });
      continue;
    }

    // 9. 独立图片行
    if (/^!\[[^\]]*\]\([^)]+\)$/.test(trimmed)) {
      blocks.push({ isH2: false, html: renderInline(trimmed, ctx) });
      i += 1;
      continue;
    }

    // 9.5 微信工具栏段落级样式块：<p style="...">...</p>（对齐/首行缩进/段间距/行距/字距）
    const styledPMatch = trimmed.match(/^<p\s+style="([^"]+)"\s*>([\s\S]*)<\/p>$/i);
    if (styledPMatch) {
      const extraCss = sanitizeSafeStyle(styledPMatch[1]);
      const baseP = buildStyle(getEffectiveStyle(theme, 'p', darkPreview, overrideFontFamily), {
        font_size: `${fontSize}px`,
      });
      const mergedP = extraCss ? `${baseP};${extraCss}` : baseP;
      blocks.push({
        isH2: false,
        html: `<p style="${mergedP}">${renderInline(styledPMatch[2], ctx)}</p>`,
      });
      i += 1;
      continue;
    }

    // 10. 普通段落（合并连续普通文本行）
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,6}\s|```|:::|>|[-*+]\s|\d+\.\s|(-{3,}|\*{3,}|_{3,})$|!\[[^\]]*\]\([^)]+\)$|<p\s+style=")/i.test(
        lines[i].trim(),
      )
    ) {
      pLines.push(lines[i].trim());
      i += 1;
    }
    // 兜底防死循环：流式生成中途出现残缺的 `:::` / `:::intro[` / `# ` 等行时，必须消耗当前行并严格推进 i
    if (pLines.length === 0) {
      const fallbackLine = lines[i]?.trim() || '';
      i = Math.max(i + 1, loopGuardStart + 1);
      // 孤立或未闭合的 `:::` 围栏在流式半截阶段静默跳过，避免露出原始冒号
      if (!fallbackLine || /^:::/.test(fallbackLine)) {
        continue;
      }
      pLines.push(fallbackLine);
    }
    const pStyle = buildStyle(getEffectiveStyle(theme, 'p', darkPreview, overrideFontFamily), {
      font_size: `${fontSize}px`,
    });
    blocks.push({
      isH2: false,
      html: `<p style="${pStyle}">${renderInline(pLines.join(''), ctx)}</p>`,
    });
  }

  let bodyHtml = applyLayoutWrapper(blocks, ctx);

  // 自动附加文末外链参考脚注区
  if (ctx.footnotes.length > 0) {
    const fnSecStyle = buildStyle(getEffectiveStyle(theme, 'footnote_section', darkPreview), {
      margin_top: '32px',
      margin_left: theme.layout === 'hero' ? '20px' : undefined,
      margin_right: theme.layout === 'hero' ? '20px' : undefined,
      padding: '14px 16px',
      border_radius: '8px',
      background: darkPreview ? 'rgba(255,255,255,0.04)' : theme.colors.footnote_bg || 'rgba(0,0,0,0.03)',
    });
    const fnTitleStyle = buildStyle(getEffectiveStyle(theme, 'footnote_title', darkPreview), {
      font_size: '13px',
      font_weight: '700',
      margin_bottom: '8px',
      color: theme.colors.accent,
    });
    const fnItemStyle = buildStyle(getEffectiveStyle(theme, 'footnote_item', darkPreview), {
      font_size: '12px',
      line_height: '1.6',
      margin: '4px 0',
      word_break: 'break-all',
      color: darkPreview ? '#9ca3af' : '#6b7280',
    });
    bodyHtml += `\n<section style="${fnSecStyle}"><section style="${fnTitleStyle}">参考链接</section>${ctx.footnotes
      .map((f, idx) => `<p style="${fnItemStyle}">[${idx + 1}] ${escapeHtml(f.label)}: ${escapeHtml(f.url)}</p>`)
      .join('')}</section>`;
  }

  const rawWrapper = getEffectiveStyle(theme, 'wrapper', darkPreview, overrideFontFamily);
  const rawPad = String(rawWrapper.padding ?? '').trim();
  const lacksSidePadding = !rawPad || rawPad === '0' || rawPad === '0px' || /^0(?:px)?\s+0(?:px)?/.test(rawPad);
  const safeWrapperPadding =
    theme.layout === 'hero'
      ? rawPad || '0'
      : lacksSidePadding
        ? '20px 20px 24px'
        : rawPad;

  const wrapperStyle = buildStyle(rawWrapper, {
    padding: safeWrapperPadding,
    font_family: fontFamily,
    font_size: `${fontSize}px`,
    line_height: '1.8',
    word_wrap: 'break-word',
    box_sizing: 'border-box',
  });

  const html = `<section data-wechat-theme="${escapeHtml(theme.id)}" style="${wrapperStyle}">${bodyHtml}</section>`;
  const plainText = md
    .replace(/```[\s\S]*?```/g, '')
    .replace(/:::\w*(?:\[[^\]]*\])?/g, '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/^\s*>\s*\[!(?:note|tip|warning|info|important|caution|danger|success)\]\s*/gim, '')
    .replace(/<\/?(?:span|u|s|del|b|strong|i|em|p|br|section|div)[^>]*>/gi, '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    html,
    plainText,
    wordCount: plainText.replace(/\s/g, '').length,
    imageCount: ctx.imageCount,
    footnoteCount: ctx.footnotes.length,
    theme,
  };
}

/** 构造独立可离线打开的完整 HTML 文档 */
export function buildStandaloneWechatHtml(
  title: string,
  articleHtml: string,
  theme: WechatTheme,
  darkPreview: boolean,
): string {
  const pageBg = darkPreview ? '#111114' : '#f4f5f7';
  const cardBg = darkPreview ? '#19191c' : theme.colors.background || '#ffffff';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title || '公众号排版文稿')}</title>
  <style>
    body { margin: 0; padding: 28px 16px; background: ${pageBg}; }
    .wechat-shell { max-width: 677px; margin: 0 auto; background: ${cardBg}; border-radius: 12px; box-shadow: 0 12px 36px rgba(0,0,0,0.08); overflow: hidden; }
  </style>
</head>
<body>
  <div class="wechat-shell">${articleHtml}</div>
</body>
</html>`;
}

/** 一键写入系统富文本剪贴板（Tauri 优先走原生 NSPasteboard public.html+RTFD+RTF / Windows CF_HTML），支持直接 Cmd+V / Ctrl+V 粘贴到微信公众号编辑器、飞书、Word、备忘录 */
export async function copyWechatRichHtml(html: string, plainText: string): Promise<boolean> {
  // 1. Tauri 桌面端优先调用系统原生剪贴板，100% 写入真富文本与内嵌图片
  if (isTauriRuntime()) {
    try {
      await tauriInvoke('copy_rich_html', { html, plainText: plainText || ' ' });
      return true;
    } catch {
      // 失败时回退到 Web 剪贴板 API
    }
  }

  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      const wrapped = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><!--StartFragment-->${html}<!--EndFragment--></body></html>`;
      const htmlBlob = new Blob([wrapped], { type: 'text/html' });
      const textBlob = new Blob([plainText || ' '], { type: 'text/plain' });
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': htmlBlob,
          'text/plain': textBlob,
        }),
      ]);
      return true;
    }
  } catch {
    // 非安全上下文回退至 contenteditable 富文本选区复制
  }

  const host = document.createElement('div');
  host.setAttribute('contenteditable', 'true');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '0';
  host.style.opacity = '0';
  host.innerHTML = html;
  document.body.appendChild(host);

  try {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(host);
    selection?.removeAllRanges();
    selection?.addRange(range);
    const ok = document.execCommand('copy');
    selection?.removeAllRanges();
    return ok;
  } finally {
    document.body.removeChild(host);
  }
}

export interface ThemePromptGuide {
  layoutType: string;
  layoutLabel: string;
  recommendedCards: string[];
  summary: string;
  promptText: string;
}

/**
 * 为任意一套主题生成「主题骨架 × 语义卡片模板」联动排版指导：
 * 既供前端向用户透明展示当前联动规则，也实时注入 Rust 后端 AI 排版 System Prompt。
 */
export function getThemePromptGuide(theme: WechatTheme): ThemePromptGuide {
  const layout = theme.layout || 'standard';
  const hasAutoH2Prefix = Boolean(theme.decor?.h2?.prefix_text);

  let layoutLabel = '标准文章流';
  let layoutRule =
    '采用标准公众号长文结构：清晰的 `#` 主标题 + 2~5 个 `##` 二级小标题划分节奏，每段控制在 3~4 句内。';
  let recommendedCards = ['重点提示 [!important]', '步骤卡 :::steps', '金句卡 :::quote', '文末寄语 :::byline'];

  if (layout === 'card') {
    layoutLabel = '模块化独立卡片流 (card)';
    layoutRule =
      '本主题为【独立卡片流】骨架：每个 `##` 二级标题及其下正文会被渲染引擎自动包裹成一张完整独立卡片！请将全文按逻辑拆分为 3~5 张核心卡片（每个 `##` 卡片篇幅精炼在 120~260 字，重点单一），开头一段作为导语卡，文末配 `:::byline` 收尾。卡片内部尽量简洁，只在最关键处点缀 1~2 个 Callout 或 `:::steps`/`:::stat`，避免卡片套娃过重。';
    recommendedCards = ['独立 ## 章节卡片', '步骤卡 :::steps', '数据卡 :::stat', '贴士 [!tip]'];
  } else if (layout === 'timeline') {
    layoutLabel = '纵向时间轴叙事 (timeline)';
    layoutRule =
      '本主题为【时间轴】骨架：每个 `##` 二级标题左侧都会自动生成时间节点圆点与垂直连线！仅当原文明确包含多个大章节阶段或发展时间线时才使用 `##` 节点；简短的 1/2/3 操作清单请保持普通有序列表 `1. / 2. / 3.`，切勿把几句短清单硬改成多个 `##` 标题。';
    recommendedCards = ['时间轴 ## 节点', '时间线 :::timeline', '步骤卡 :::steps', '贴士 [!tip]'];
  } else if (layout === 'hero') {
    layoutLabel = '杂志头图沉浸骨架 (hero)';
    layoutRule =
      '本主题为【Hero 杂志头图】骨架：首行 `#` 一级标题将渲染为高视觉权重封面头版！请打磨一句短促有张力的主标题，紧跟一个 `:::intro` 卷首导语框（2 句点题），正文注重留白与金句节奏，优先选用 `:::quote` 金句卡和 `> [!important]` 洞察卡。';
    recommendedCards = ['卷首导语 :::intro', '金句卡 :::quote', '重点提示 [!important]', '文末寄语 :::byline'];
  }

  const extraRules: string[] = [];

  if (theme.id === 'data-report') {
    extraRules.push(
      '【数据简报联动】本主题拥有高对比深蓝表头与琥珀色指标点缀，若原文出现数字、百分比、榜单或参数对比，优先提炼成 `:::stat` 数据指标卡或 Markdown 表格，并用 `> [!important]` 给出核心结论。',
    );
    recommendedCards = ['数据指标 :::stat', '对比表格', '重点结论 [!important]', '对比卡 :::compare'];
  } else if (theme.id === 'interview') {
    extraRules.push(
      '【圆桌访谈联动】本主题专为对话与观点交锋设计，如文章含问答、采访或不同视角观点，优先使用 `:::dialogue[对话主题]` 气泡卡片与 `:::quote` 金句卡片。',
    );
    recommendedCards = ['对话气泡 :::dialogue', '金句卡 :::quote', '卷首导语 :::intro', '文末寄语 :::byline'];
  } else if (theme.category === 'tech') {
    extraRules.push(
      '【科技产品联动】保持理性克制与清晰信息密度，操作教程类段落优先使用 `:::steps` 步骤卡，前后方案优劣对比使用 `:::compare` 对比卡，重要注意事项用 `> [!warning]` 或 `> [!tip]`。',
    );
  } else if (theme.category === 'editorial') {
    extraRules.push(
      '【报刊杂志联动】注重纸媒阅读质感与呼吸感：开篇可加 `:::intro` 导语，中段提炼 1~2 处 `:::quote` 精彩摘录，避免过多生硬表格或密集符号堆砌。',
    );
  } else if (theme.category === 'lifestyle') {
    extraRules.push(
      '【文艺活力联动】语言排版轻盈有温度，善用 `> [!tip]` 生活贴士、短段落与 `:::byline` 互动收尾引导读者留言点赞。',
    );
  }

  if (hasAutoH2Prefix) {
    extraRules.push(
      '【自动编号避重】本主题渲染引擎会自动为每个 `##` 小标题生成序号徽章，因此 `##` 标题文字本身严禁再写「01.」「1、」「一、」等重复前缀！',
    );
  }

  const promptText = [layoutRule, ...extraRules].join('\n');
  const summary =
    layout === 'card'
      ? '每个 ## 章节自动成独立卡片，建议拆成 3~5 张精华卡'
      : layout === 'timeline'
        ? '每个 ## 自动带时间节点连线，最适合步骤攻略/历程复盘'
        : layout === 'hero'
          ? '# 主标题自动渲染为杂志头版，建议首段配 :::intro 导语'
          : hasAutoH2Prefix
            ? '## 标题自动带序号徽章（无需手动编号），优先提炼数据卡/表格'
            : `契合「${theme.categoryLabel}」气质，推荐搭配 ${recommendedCards.slice(0, 3).join(' / ')}`;

  return {
    layoutType: layout,
    layoutLabel,
    recommendedCards,
    summary,
    promptText,
  };
}

export interface ThemeRecommendation {
  theme: WechatTheme;
  reason: string;
}

/** 根据文稿内容特征，零延迟智能推荐 Top 3 最契合视觉主题 */
export function recommendThemesForText(text: string): ThemeRecommendation[] {
  const src = (text || '').trim();
  const picks: { id: string; reason: string }[] = [];

  if (!src) {
    return [
      { theme: getWechatTheme('bytedance'), reason: '通用科技干货首选' },
      { theme: getWechatTheme('warm-card'), reason: '高颜值独立卡片流' },
      { theme: getWechatTheme('kami-ink'), reason: '清爽耐读纸墨质感' },
    ];
  }

  const hasTimeline = /(时间线|发展史|演进|大事记|历程|复盘|202\d年|阶段一|阶段二)/.test(src);
  const hasSteps = /(第一步|第二步|第三步|步骤|攻略|教程|实操|三步|四步|五步|怎么|如何|方法)/i.test(src);
  const hasStats = /(\d+%|\d+\s*(倍|万|亿|MB|GB|小时|分钟|元|块)|对比|数据|评测|榜单|实测)/i.test(src);
  const hasDialogue = /(问[:：]|答[:：]|采访|访谈|对话|圆桌|他说|她说|提问)/.test(src);
  const hasTech = /(AI|WiFi|路由器|光猫|代码|工具|软件|系统|模型|芯片|效率|产品|手机|电脑|开源)/i.test(src);
  const hasStory = /(那天|晚上|其实|故事|回忆|情绪|生活|出差|旅行|咖啡|感悟|焦虑|治愈)/.test(src);

  if (hasTech) {
    picks.push({ id: 'sspai', reason: '数码/效率实用干货，少数派质感' });
    picks.push({ id: 'bytedance', reason: '逻辑清晰清爽，通用科技排布' });
  }
  if (hasSteps) {
    picks.push({ id: 'warm-card', reason: '干净暖光排版，实用攻略耐读' });
    picks.push({ id: 'notion-doc', reason: '极简清爽文档流，步骤一目了然' });
  }
  if (hasTimeline) {
    picks.push({ id: 'timeline-green', reason: '含阶段/历程演进，时间轴更清晰' });
  }
  if (hasStats) {
    picks.push({ id: 'data-report', reason: '含数据/实测对比，适配数据简报' });
  }
  if (hasDialogue) {
    picks.push({ id: 'interview', reason: '含对话/问答视角，契合圆桌访谈' });
  }
  if (hasStory) {
    picks.push({ id: 'kami-ink', reason: '带叙事生活感，纸墨排版耐读' });
    picks.push({ id: 'warm-card', reason: '暖光卡片柔和亲切，适合种草分享' });
    picks.push({ id: 'zen-minimal', reason: '极简留白头版，杂志故事感' });
  }

  // 兜底补满 3 套且去重
  for (const fallback of [
    { id: 'warm-card', reason: '通用高质感卡片流' },
    { id: 'bytedance', reason: '结构清晰，通用万金油' },
    { id: 'notion-doc', reason: '极简文档，清爽不出错' },
  ]) {
    picks.push(fallback);
  }

  const seen = new Set<string>();
  const result: ThemeRecommendation[] = [];
  for (const item of picks) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    result.push({ theme: getWechatTheme(item.id), reason: item.reason });
    if (result.length >= 3) break;
  }
  return result;
}
