import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Konva from 'konva';
import { Stage, Layer, Group, Line, Rect, Transformer } from 'react-konva';
import {
  COMPOSE_PRESETS, FONTS, geometry, loadSafeImage, paintLayer, resizeLayout, syncComposeLayers,
  type ComposeLayerConfig as Item, type ComposeSource, type Layout,
} from '../lib/canvasCompose';
import './canvasCompose.css';

type Controls = { layout: Layout; change: (next: Layout) => void };
type Selection = { selected: string; select: (id: string) => void };
export type ComposeAction = 'render' | 'export' | 'library';

export function Preset({ layout, change }: Controls) {
  return <select aria-label="画幅" value={layout.preset} onChange={e => {
    const p = COMPOSE_PRESETS.find(p => p.id === e.target.value)!;
    change(p.id === 'custom' ? { ...layout, preset: p.id } : resizeLayout(layout, p.id, p.width, p.height));
  }}>
    {COMPOSE_PRESETS.map(p => <option key={p.id} value={p.id}>{p.id === 'custom' ? '' : p.id + ' '}{p.label}</option>)}
  </select>;
}

// Layout and Konva both draw bottom first. Only the list reverses this order.
function moveLayer(layout: Layout, item: Item, to: number, patch: Partial<Item> = {}): Layout {
  const layers = layout.layers.slice();
  layers.splice(item.zIndex, 1);
  layers.splice(to, 0, { ...item, ...patch });
  return { ...layout, layers: layers.map((layer, zIndex) => ({ ...layer, zIndex })) };
}

type Drop = { from: number; to: number };

export function LayerList({ layout, change, selected, select, compact, sources }: Controls & Selection & {
  compact?: boolean; sources: ComposeSource[];
}) {
  const rows = [...layout.layers].reverse();
  const [drop, setDrop] = useState<Drop | null>(null);
  const cancel = useRef<() => void>();
  useEffect(() => () => cancel.current?.(), []);

  function begin(e: React.PointerEvent<HTMLDivElement>, item: Item, from: number) {
    if (!e.isPrimary || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.stopPropagation();
    e.preventDefault();
    cancel.current?.();
    const row = e.currentTarget;
    const stack = row.parentElement!;
    const { pointerId, clientX, clientY } = e;
    row.setPointerCapture(pointerId);
    let dragging = false, y = clientY, to = from, frame = 0;
    // Client rectangles account for the React Flow zoom as well as list scrolling.
    function locate() {
      const first = stack.children[0].getBoundingClientRect();
      const last = stack.children[rows.length - 1].getBoundingClientRect();
      const pitch = (last.top - first.top) / (rows.length - 1);
      if (!pitch) return;
      const next = Math.max(0, Math.min(rows.length - 1, Math.round((y - first.top - first.height / 2) / pitch)));
      if (to !== next) {
        to = next;
        setDrop({ from, to });
      }
    }
    function scroll() {
      const rect = stack.getBoundingClientRect();
      const edge = Math.min(36, rect.height / 4);
      const speed = Math.max(0, y - rect.bottom + edge) - Math.max(0, rect.top + edge - y);
      if (speed) {
        stack.scrollTop += Math.max(-12, Math.min(12, speed * .4));
        locate();
      }
      frame = requestAnimationFrame(scroll);
    }
    function move(ev: PointerEvent) {
      if (ev.pointerId !== pointerId) return;
      y = ev.clientY;
      if (!dragging && Math.hypot(ev.clientX - clientX, y - clientY) >= 4) {
        dragging = true;
        if (item.locked || rows.length < 2) return;
        setDrop({ from, to });
        frame = requestAnimationFrame(scroll);
      }
      if (dragging && frame) locate();
    }
    function cleanup() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', cleanup);
      row.removeEventListener('lostpointercapture', cleanup);
      if (row.hasPointerCapture(pointerId)) row.releasePointerCapture(pointerId);
      cancelAnimationFrame(frame);
      cancel.current = undefined;
      setDrop(null);
    }
    function finish(ev: PointerEvent) {
      if (ev.pointerId !== pointerId) return;
      if (ev.type === 'pointerup') move(ev);
      cleanup();
      if (ev.type !== 'pointerup') return;
      if (!dragging) select(item.sourceNodeId);
      else if (from !== to) {
        change(moveLayer(layout, item, rows.length - 1 - to));
        if (!compact) select(item.sourceNodeId);
      }
    }
    cancel.current = cleanup;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', cleanup);
    row.addEventListener('lostpointercapture', cleanup);
  }

  return <div className="cp-stack" data-dragging={!!drop}>{rows.map((l, index) => {
    const src = l.kind === 'image' && sources.find(s => s.sourceNodeId === l.sourceNodeId)?.content;
    const toggle = (patch: Partial<Item>) => change(moveLayer(layout, l, l.zIndex, patch));
    const insert = drop && index === drop.to && index !== drop.from
      ? (index < drop.from ? 'before' : 'after') : undefined;
    return <div className="cp-row" key={l.sourceNodeId} aria-current={selected === l.sourceNodeId}
      data-visible={l.visible} data-locked={!!l.locked} data-lift={drop?.from === index} data-insert={insert}
      onPointerDown={e => begin(e, l, index)}>
      <span className="cp-grip" aria-hidden="true" />
      <span className="cp-thumb" data-kind={l.kind} aria-hidden="true">
        {src ? <img src={src} alt="" draggable={false} /> : l.kind === 'text' ? 'T' : '▧'}
      </span>
      <div className="cp-layer-info" role="button" tabIndex={0} title={l.label}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            select(l.sourceNodeId);
          }
        }}>
        <strong>{l.label}</strong>
        <small>{compact ? `${+l.x.toFixed(1)}, ${+l.y.toFixed(1)}`
          : l.kind === 'image' ? '图片' : `文案 · ${+l.fontSize.toFixed(1)}px`}</small>
      </div>
      <button type="button" title={l.visible ? '隐藏' : '显示'} aria-label={(l.visible ? '隐藏' : '显示') + l.label}
        onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); toggle({ visible: !l.visible }); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
          {!l.visible && <path d="M3 3l18 18" />}
        </svg>
      </button>
      <button type="button" className="cp-lock" title={l.locked ? '解锁' : '锁定'}
        aria-label={(l.locked ? '解锁' : '锁定') + l.label} onPointerDown={e => e.stopPropagation()}
        onClick={e => { e.stopPropagation(); toggle({ locked: !l.locked }); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="5" y="10" width="14" height="11" rx="2.5" />
          <path d={l.locked ? 'M8 10V7a4 4 0 0 1 8 0v3' : 'M8 10V7a4 4 0 0 1 8 0'} />
          <path d="M12 14v3" />
        </svg>
      </button>
    </div>;
  })}</div>;
}

function Numeric({ name, value, set, min = -99999, max = 99999, step = 1 }: {
  name: string; value: number; set: (n: number) => void; min?: number; max?: number; step?: number;
}) {
  const [draft, edit] = useState<string>();
  return <label>{name}<input type="number" min={min} max={max} step={step}
    value={draft ?? +value.toFixed(2)} onBlur={() => edit(undefined)}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    onChange={e => {
      edit(e.target.value);
      const n = e.target.valueAsNumber;
      if (Number.isFinite(n)) set(Math.min(max, Math.max(min, n)));
    }} /></label>;
}

type Patch = (patch: Partial<Item>) => void;
function Properties({ l, patch, layout, change }: Controls & { l: Item; patch: Patch }) {
  const [percent, toggle] = useState(false);
  const num = (name: string, k: keyof Item, min = 0, step = 1, max = 4096) =>
    <Numeric name={name} min={min} step={step} max={max} value={Number(l[k])} set={v => patch({ [k]: v })} />;
  const color = (name: string, k: keyof Item) => <label>{name}<input type="color" value={String(l[k])}
    onChange={e => patch({ [k]: e.target.value })} /></label>;
  const check = (name: string, k: keyof Item) => <label><input type="checkbox" checked={!!l[k]}
    onChange={e => patch({ [k]: e.target.checked })} />{name}</label>;
  const list = (name: string, k: keyof Item, options: Record<string, string>) =>
    <label className="cp-wide">{name}<select value={String(l[k])} onChange={e => patch({ [k]: e.target.value })}>
      {Object.entries(options).map(([label, value]) => <option key={label} value={value}>{label}</option>)}
    </select></label>;
  const box = bounds(l);
  return <fieldset disabled={l.locked}>
    <div className="cp-position cp-wide">
      <div className="cp-wide cp-tools"><b>坐标与尺寸</b><button onClick={() => toggle(!percent)}>{percent ? '% → px' : 'px → %'}</button></div>
      {(['x', 'y', 'width', 'height'] as const).map((k, i) => {
        const unit = percent ? (i % 2 ? layout.height : layout.width) / 100 : 1;
        return <Numeric key={k + unit} name={['X', 'Y', '宽', '高'][i]} value={l[k] / unit} step={percent ? .1 : 1}
          min={i < 2 ? -99999 : 1 / unit} max={i < 2 ? 99999 : 16384 / unit} set={v => patch({ [k]: v * unit })} />;
      })}
      {num('旋转°', 'rotation', -360, 1, 360)}{num('透明度', 'opacity', 0, .05, 1)}
      <div className="cp-tools cp-wide">{['左', '水平居中', '右', '上', '垂直居中', '下'].map((label, i) =>
        <button key={label} onClick={() => patch(i < 3 ? { x: l.x - box.x + (layout.width - box.width) * i / 2 }
          : { y: l.y - box.y + (layout.height - box.height) * (i - 3) / 2 })}>{label}</button>)}</div>
    </div>
    {l.kind === 'image' ? <>
      <button className="cp-wide" onClick={() => change(moveLayer(layout, l, 0, {
        x: 0, y: 0, width: layout.width, height: layout.height, rotation: 0, fit: 'cover',
      }))}>铺满底图</button>
      {list('适应方式', 'fit', { '铺满裁剪': 'cover', '完整显示': 'contain', '拉伸': 'fill' })}
      {list('混合模式', 'blendMode', { '正常': 'source-over', '正片叠底': 'multiply', '滤色': 'screen', '叠加': 'overlay' })}
      {num('圆角', 'borderRadius')}{check('纯色快速去背', 'removeBg')}
      {l.removeBg && <>
        {list('目标色', 'removeBgColor', { '自动四角': 'auto', '白底': '#ffffff', '黑底': '#000000' })}
        <label className="cp-wide">容差 {l.removeBgTolerance}<input type="range" min="0" max="255"
          value={l.removeBgTolerance} onChange={e => patch({ removeBgTolerance: +e.target.value })} /></label>
      </>}
    </> : <>
      {list('字体', 'fontFamily', FONTS)}
      {list('字重', 'fontWeight', { '常规': '400', '半粗': '600', '粗体': '700', '特粗': '800' })}
      {list('对齐', 'align', { '左对齐': 'left', '居中': 'center', '右对齐': 'right' })}
      {num('字号', 'fontSize', 1)}{color('颜色', 'color')}
      {num('行高', 'lineHeight', .5, .1, 10)}{num('字距', 'letterSpacing', -50)}
      {num('描边', 'strokeWidth')}{color('描边色', 'strokeColor')}
      {check('底色标签框', 'bgEnabled')}
      {l.bgEnabled && <>{color('背景色', 'bgColor')}{num('圆角', 'bgRadius')}
        {num('横向留白', 'bgPaddingX')}{num('纵向留白', 'bgPaddingY')}</>}
    </>}
    {check('投影', 'shadowEnabled')}
    {l.shadowEnabled && <>{color('阴影色', 'shadowColor')}{num('模糊', 'shadowBlur')}
      {num('偏移 X', 'shadowOffsetX', -4096)}{num('偏移 Y', 'shadowOffsetY', -4096)}</>}
  </fieldset>;
}

function bounds({ x, y, width, height, rotation }: Item) {
  const angle = rotation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  return {
    x: x + Math.min(0, width * c) + Math.min(0, -height * s), y: y + Math.min(0, width * s) + Math.min(0, height * c),
    width: Math.abs(width * c) + Math.abs(height * s), height: Math.abs(width * s) + Math.abs(height * c)
  };
}

type Feedback = { x?: number; y?: number; text: string };

function snap(start: number, size: number, targets: number[], scale: number) {
  let delta = 0, line: number | undefined;
  let distance = 7 / scale;
  for (const value of [start, start + size / 2, start + size]) {
    for (const target of targets) {
      const gap = target - value;
      if (Math.abs(gap) < distance) {
        distance = Math.abs(gap);
        delta = gap;
        line = target;
      }
    }
  }
  return { delta, line };
}

function Artwork({ l, content, active, select, patch, layout, scale, feedback }: {
  l: Item; content: string; active: boolean; select: () => void; patch: Patch; layout: Layout; scale: number;
  feedback: (info: Feedback | null) => void;
}) {
  const group = useRef<Konva.Group>(null);
  const [loaded, setLoaded] = useState<{ src: string; image?: HTMLImageElement }>();
  const src = l.kind === 'image' ? content : '';
  useEffect(() => {
    if (!src) return;
    let live = true;
    loadSafeImage(src).then(image => {
      if (live) setLoaded({ src, image });
    }, () => {
      if (live) setLoaded({ src });
    });
    return () => { live = false; };
  }, [src]);

  // Position, rotation and opacity belong to Group. Keep the painted children alive during a drag.
  useLayoutEffect(() => {
    const g = group.current!;
    const image = loaded?.src === src ? loaded.image : undefined;
    paintLayer(g, l, content, image);
    if (!content || (src && loaded?.src === src && !image)) {
      g.add(new Konva.Text({ text: content ? '图片加载失败' : '等待上游内容', fill: '#888888', fontSize: 28 }));
    }
    if (g.name() === 'selectedArtwork') g.getLayer()?.findOne<Konva.Transformer>('Transformer')?.forceUpdate();
  }, [content, src, loaded, l.kind, l.width, l.height, l.fit, l.borderRadius, l.blendMode,
    l.removeBg, l.removeBgColor, l.removeBgTolerance, l.fontFamily, l.fontSize, l.fontWeight,
    l.color, l.align, l.lineHeight, l.letterSpacing, l.strokeColor, l.strokeWidth,
    l.bgEnabled, l.bgColor, l.bgPaddingX, l.bgPaddingY, l.bgRadius, l.shadowEnabled,
    l.shadowColor, l.shadowBlur, l.shadowOffsetX, l.shadowOffsetY]);

  return <Group ref={group} name={active ? 'selectedArtwork' : 'artwork'} {...geometry(l)}
    draggable={!l.locked} listening={!l.locked} onMouseDown={select} onTouchStart={select}
    onDragMove={e => {
      const g = group.current!;
      const box = bounds({ ...l, ...g.position() });
      const xs = [0, layout.width / 2, layout.width], ys = [0, layout.height / 2, layout.height];
      for (const other of layout.layers) {
        if (!other.visible || other.sourceNodeId === l.sourceNodeId) continue;
        const b = bounds(other);
        xs.push(b.x, b.x + b.width / 2, b.x + b.width);
        ys.push(b.y, b.y + b.height / 2, b.y + b.height);
      }
      const sx = snap(box.x, box.width, xs, scale), sy = snap(box.y, box.height, ys, scale);
      if (!e.evt.altKey) g.position({ x: g.x() + sx.delta, y: g.y() + sy.delta });
      feedback({ x: e.evt.altKey ? undefined : sx.line, y: e.evt.altKey ? undefined : sy.line,
        text: `X: ${+g.x().toFixed(2)}   Y: ${+g.y().toFixed(2)}` });
      patch(g.position());
    }} onDragEnd={() => feedback(null)}
    onTransform={() => {
      const g = group.current!;
      const width = Math.max(1, g.width() * g.scaleX()), height = Math.max(1, g.height() * g.scaleY());
      g.scale({ x: 1, y: 1 });
      g.size({ width, height });
      feedback({ text: `W: ${+width.toFixed(2)} × H: ${+height.toFixed(2)}   ${+g.rotation().toFixed(1)}°` });
      patch({ ...g.position(), width, height, rotation: g.rotation() });
    }} onTransformEnd={() => feedback(null)} />;
}

function SelectionFrame({ selected }: { selected: string }) {
  const ref = useRef<Konva.Transformer>(null);
  useLayoutEffect(() => {
    const tr = ref.current!;
    const node = tr.getLayer()?.findOne('.selectedArtwork');
    tr.nodes(node ? [node] : []);
    tr.forceUpdate();
  }, [selected]);
  return <Transformer ref={ref} flipEnabled={false} ignoreStroke
    anchorSize={9} rotateAnchorOffset={22} borderStroke="#3578ff" anchorStroke="#3578ff"
    keepRatio={false} shiftBehavior="default" />;
}

export function CanvasComposeEditorModal({ layout, change, selected, select, sources, close, run, busy }: Controls & Selection & {
  sources: ComposeSource[]; close: () => void; run: (action: ComposeAction) => void; busy?: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ w: 1, h: 1 });
  const [magnification, zoom] = useState<number | null>(null);
  const [scroll, setScroll] = useState({ x: 0, y: 0 });
  const [hud, feedback] = useState<Feedback | null>(null);
  const { width, height, background, layers } = layout;
  const fit = Math.max(.01, Math.min((view.w - 76) / width, (view.h - 76) / height));
  const scale = magnification ?? fit;
  const left = Math.max(36, (view.w - width * scale) / 2);
  const top = Math.max(36, (view.h - height * scale) / 2);
  const current = layers.find(l => l.sourceNodeId === selected);
  const patch = (l: Item, p: Partial<Item>) => change({ ...layout, layers: layers.map(item => item === l ? { ...l, ...p } : item) });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: r }]) => setView({ w: r.width, h: r.height }));
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, []);
  // Scroll a virtual board while keeping the Konva backing canvas viewport-sized.
  const anchor = useRef<{ x: number; y: number; dx: number; dy: number }>();
  function changeZoom(next: number | null, dx = view.w / 2, dy = view.h / 2) {
    anchor.current = { x: (dx + scroll.x - left) / scale, y: (dy + scroll.y - top) / scale, dx, dy };
    zoom(next === null ? null : Math.min(8, Math.max(Math.min(.05, fit), next)));
  }
  useLayoutEffect(() => {
    const a = anchor.current, el = frame.current!;
    if (!a) return;
    el.scrollTo(left + a.x * scale - a.dx, top + a.y * scale - a.dy);
    setScroll({ x: el.scrollLeft, y: el.scrollTop });
    anchor.current = undefined;
  }, [scale, left, top]);
  useEffect(() => {
    const el = frame.current!;
    function wheel(e: WheelEvent) {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      changeZoom(scale * Math.exp(-e.deltaY * .004), e.clientX - r.left, e.clientY - r.top);
    }
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (!/INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName)) e.stopPropagation();
        return;
      }
      if (e.key === 'Escape') { close(); return; }
      if (!current || current.locked || /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return;
      const i = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(e.key);
      if (i < 0) return;
      e.preventDefault(); e.stopPropagation();
      const d = (e.shiftKey ? 10 : 1) * (i % 2 ? 1 : -1);
      patch(current, i < 2 ? { x: current.x + d } : { y: current.y + d });
    }
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  return createPortal(<div className="cp-overlay nodrag nopan nowheel" onKeyDown={e => e.stopPropagation()}
    onPointerDown={e => e.stopPropagation()} onWheel={e => e.stopPropagation()}>
    <div className="cp-editor" role="dialog" aria-modal="true" aria-label="图片拼装">
      <aside className="cp-layers">
        <h3>图片拼装</h3>
        <Preset layout={layout} change={change} />
        <div className="cp-size">{(['width', 'height'] as const).map((k, i) =>
          <Numeric key={k} name={i ? '高' : '宽'} min={320} max={4096} value={layout[k]}
            set={n => change(resizeLayout(layout, 'custom', i ? width : n, i ? n : height))} />)}</div>
        <div className="cp-tools">底色 {['transparent', '#ffffff', '#000000'].map((c, i) =>
          <button key={c} aria-pressed={background === c} onClick={() => change({ ...layout, background: c })}>{['透明', '白', '黑'][i]}</button>)}
          <input type="color" aria-label="自定义底色" value={background === 'transparent' ? '#ffffff' : background}
            onChange={e => change({ ...layout, background: e.target.value })} /></div>
        <h3>图层 · {layers.length}</h3>
        <LayerList {...{ layout, change, selected, select, sources }} />
        {!layers.length && '请先连入图片、文本或便签'}
      </aside>
      <div className="cp-workspace">
        {hud && <output className="cp-hud">{hud.text}</output>}
        <div className="cp-frame" ref={frame} onScroll={e => setScroll({ x: e.currentTarget.scrollLeft, y: e.currentTarget.scrollTop })}>
          <div style={{ position: 'relative', width: width * scale + 2 * left, height: height * scale + 2 * top }}>
            <div className="cp-board" style={{ left, top, width: width * scale, height: height * scale }} />
            <Stage width={view.w} height={view.h} x={left - scroll.x} y={top - scroll.y} scaleX={scale} scaleY={scale}
              onMouseDown={e => { if (e.target === e.target.getStage()) select(''); }}
              style={{ position: 'sticky', left: 0, top: 0, width: view.w, height: view.h }}>
              <Layer>
                <Rect width={width} height={height} fill={background} onMouseDown={() => select('')} onTap={() => select('')} />
                <Group clipWidth={width} clipHeight={height}>
                  {layers.map(l => l.visible && <Artwork key={l.sourceNodeId} l={l} layout={layout} scale={scale}
                    content={sources.find(s => s.sourceNodeId === l.sourceNodeId)?.content || ''}
                    active={l === current} select={() => select(l.sourceNodeId)} patch={p => patch(l, p)} feedback={feedback} />)}
                </Group>
                {current?.visible && !current.locked && <SelectionFrame selected={selected} />}
                {hud?.x !== undefined && <Line listening={false} points={[hud.x, 0, hud.x, height]} stroke="#ff3585" strokeWidth={1 / scale} />}
                {hud?.y !== undefined && <Line listening={false} points={[0, hud.y, width, hud.y]} stroke="#ff3585" strokeWidth={1 / scale} />}
              </Layer>
            </Stage>
          </div>
        </div>
      </div>
      <aside key={selected}><h3>{current?.label || '图层属性'} {current?.locked && ' · 已锁定'}</h3>
        {current ? <Properties change={change} key={selected} l={current} patch={p => patch(current, p)} layout={layout} /> : '选择图层以调整属性'}
        <p>拖动边框自由缩放，按住 Shift 等比缩放。方向键微调 1 px，按住 Shift 微调 10 px。</p>
      </aside>
      <footer>
        <button onClick={() => change({ ...layout, layers: syncComposeLayers({ ...layout, layers: [] }, sources) })}>重置默认排版</button>
        <span>{width} × {height}</span>
        <div className="cp-tools cp-zoom">
          <button aria-label="缩小" onClick={() => changeZoom(scale / 1.25)}>−</button>
          <button aria-pressed={magnification === null} onClick={() => changeZoom(null)}>适应</button>
          <button aria-pressed={scale === 1} onClick={() => changeZoom(1)}>100%</button>
          <button aria-label="放大" onClick={() => changeZoom(scale * 1.25)}>+</button>
          <output>{Math.round(scale * 100)}%</output>
        </div>
        <button disabled={busy} onClick={() => run('render')}>{busy ? '处理中…' : '合成高清图'}</button>
        <button disabled={busy} onClick={() => run('export')}>导出 PNG</button>
        <button disabled={busy} onClick={() => run('library')}>存素材库</button>
        <button className="cp-primary" onClick={close}>完成</button>
      </footer>
    </div>
  </div>, document.body);
}
