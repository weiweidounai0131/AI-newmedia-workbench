import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import appIcon from '../assets/app-icon.png';

const SPLASH_DATE_KEY = 'nmw_splash_last_date';
const TOTAL_DURATION_MS = 6000;
const EXIT_START_MS = 5200;

const MODULES = ['选题', '借势', '改写', '提示词', '出图', '排版', '画布'] as const;
const BRAND_TITLE = 'AI 新媒体工作台';
const GLYPHS = '01ABCDEF∑∆ΩλΨ◆◇⚡✦';

export function localDateKey(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function shouldShowDailySplash(): boolean {
  try {
    return localStorage.getItem(SPLASH_DATE_KEY) !== localDateKey();
  } catch {
    return false;
  }
}

export function markDailySplashShown(): void {
  try {
    localStorage.setItem(SPLASH_DATE_KEY, localDateKey());
  } catch {
    /* ignore */
  }
}

export function triggerReplaySplash(): void {
  window.dispatchEvent(new CustomEvent('nmw:replay-splash'));
}

interface Particle {
  angle: number;
  radius: number;
  baseRadius: number;
  orbitSpeed: number;
  tilt: number;
  size: number;
  hue: number;
  phase: number;
  warpSpeed: number;
}

export function TechSplash({ onDone }: { onDone: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const doneRef = useRef(false);
  const [exiting, setExiting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [decodedTitle, setDecodedTitle] = useState('');
  const [litModules, setLitModules] = useState(0);
  const [statusLabel, setStatusLabel] = useState('INITIALIZING NEURAL CORE');

  const finishNow = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    markDailySplashShown();
    setExiting(true);
    window.setTimeout(() => {
      onDone();
    }, 620);
  };

  // ESC 键快速跳过
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finishNow();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 主时间线 + 60fps 高清量子星环 Canvas 引擎
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let rafId = 0;
    const startTs = performance.now();
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    // 初始化 110 颗深空量子轨道粒子
    const maxDim = Math.max(width, height);
    const particles: Particle[] = Array.from({ length: 110 }, (_, idx) => {
      const ringGroup = idx % 3;
      const baseRadius =
        ringGroup === 0
          ? 125 + Math.random() * 55
          : ringGroup === 1
            ? 190 + Math.random() * 95
            : 280 + Math.random() * 190;
      return {
        angle: Math.random() * Math.PI * 2,
        radius: maxDim * (0.48 + Math.random() * 0.45),
        baseRadius,
        orbitSpeed: (ringGroup === 0 ? 0.55 : ringGroup === 1 ? -0.34 : 0.2) * (0.75 + Math.random() * 0.5),
        tilt: 0.46 + (ringGroup * 0.17) + Math.random() * 0.14,
        size: 1.1 + Math.random() * 2.1,
        hue: idx % 4 === 0 ? 190 : idx % 4 === 1 ? 215 : idx % 4 === 2 ? 252 : 275,
        phase: Math.random() * Math.PI * 2,
        warpSpeed: 0.8 + Math.random() * 1.4,
      };
    });

    let lastUiTick = 0;

    const frame = (now: number) => {
      const elapsed = now - startTs;
      const t = Math.min(1, elapsed / TOTAL_DURATION_MS);

      // 定时更新进度百分比、标题全息解码、模块依次点火（限频 30fps，避免 React 过多重渲染）
      if (now - lastUiTick > 32) {
        lastUiTick = now;
        const smoothPct = Math.min(100, Math.round(Math.pow(t, 0.86) * 100));
        setProgress(smoothPct);

        // 1.7s - 3.1s：标题逐字解码锁定
        if (elapsed < 1650) {
          setDecodedTitle('');
        } else {
          const revealRatio = Math.min(1, (elapsed - 1650) / 1350);
          const lockedCount = Math.floor(revealRatio * BRAND_TITLE.length);
          let str = '';
          for (let i = 0; i < BRAND_TITLE.length; i++) {
            const ch = BRAND_TITLE[i];
            if (ch === ' ') {
              str += ' ';
            } else if (i < lockedCount) {
              str += ch;
            } else if (i <= lockedCount + 1 && revealRatio < 1) {
              str += GLYPHS[Math.floor((now / 45 + i * 7) % GLYPHS.length)];
            } else {
              str += ' ';
            }
          }
          setDecodedTitle(str);
        }

        // 2.6s - 4.4s：六大能力节点依次通电点亮
        if (elapsed > 2500) {
          const lit = Math.min(MODULES.length, Math.floor((elapsed - 2500) / 280) + 1);
          setLitModules(lit);
        }

        if (elapsed < 1600) {
          setStatusLabel('INITIALIZING NEURAL CORE');
        } else if (elapsed < 3400) {
          setStatusLabel('SYNCHRONIZING CREATIVE ENGINE');
        } else if (elapsed < 4900) {
          setStatusLabel('CALIBRATING WECHAT & MEDIA PIPELINE');
        } else {
          setStatusLabel('WORKBENCH READY');
        }
      }

      if (elapsed >= EXIT_START_MS && !doneRef.current) {
        finishNow();
      }

      // ===== Canvas 渲染 =====
      ctx.clearRect(0, 0, width, height);
      const cx = width * 0.5;
      const cy = height * 0.44;

      // 1. 细腻空间极坐标参考网格
      const gridAlpha = elapsed < 1200 ? (elapsed / 1200) * 0.08 : elapsed > 5000 ? Math.max(0, (1 - (elapsed - 5000) / 1000) * 0.08) : 0.08;
      if (gridAlpha > 0.002) {
        ctx.save();
        ctx.strokeStyle = `rgba(125, 211, 252, ${gridAlpha})`;
        ctx.lineWidth = 0.75;
        const step = 64;
        const driftY = (elapsed * 0.015) % step;
        for (let x = cx % step; x < width; x += step) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, height);
          ctx.stroke();
        }
        for (let y = driftY; y < height; y += step) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(width, y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 2. 中心极光体积辉光（随阶段脉动）
      const pulse = 1 + Math.sin(elapsed * 0.0032) * 0.08;
      const coreGlowR = (elapsed < 1400 ? 110 + (elapsed / 1400) * 190 : 300) * pulse;
      const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, coreGlowR);
      grad.addColorStop(0, 'rgba(56, 189, 248, 0.28)');
      grad.addColorStop(0.42, 'rgba(99, 102, 241, 0.14)');
      grad.addColorStop(0.75, 'rgba(168, 85, 247, 0.05)');
      grad.addColorStop(1, 'rgba(4, 7, 18, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(cx - coreGlowR, cy - coreGlowR, coreGlowR * 2, coreGlowR * 2);

      // 3. 1.25s 与 2.05s 两道径向能量冲击波
      for (const waveStart of [1220, 2050]) {
        const dt = elapsed - waveStart;
        if (dt > 0 && dt < 1600) {
          const p = dt / 1600;
          const ease = 1 - Math.pow(1 - p, 3);
          const r = 42 + ease * Math.min(width, height) * 0.56;
          const alpha = (1 - p) * 0.55;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.strokeStyle = waveStart === 1220
            ? `rgba(56, 189, 248, ${alpha})`
            : `rgba(167, 139, 250, ${alpha * 0.85})`;
          ctx.lineWidth = (1 - p) * 2.4 + 0.5;
          ctx.stroke();
        }
      }

      // 4. 粒子动力学（Phase1 引力坍缩 -> Phase2/3 倾斜星轨环绕 -> Phase4 超光速散逸）
      const dtSec = 0.016;
      const coords: { x: number; y: number; alpha: number; hue: number }[] = [];

      for (let i = 0; i < particles.length; i++) {
        const pt = particles[i];
        if (elapsed < 1450) {
          // 螺旋坍缩进轨道
          const pull = 0.058 + (elapsed / 1450) * 0.05;
          pt.radius += (pt.baseRadius - pt.radius) * pull;
          pt.angle += pt.orbitSpeed * dtSec * 2.6;
        } else if (elapsed < 4950) {
          // 优雅稳定星环轨道
          pt.radius += (pt.baseRadius - pt.radius) * 0.04;
          pt.angle += pt.orbitSpeed * dtSec;
        } else {
          // 超光速向外绽放散逸
          const warpP = (elapsed - 4950) / 1050;
          pt.radius += (14 + warpP * 38) * pt.warpSpeed;
          pt.angle += pt.orbitSpeed * dtSec * 0.6;
        }

        const ox = Math.cos(pt.angle) * pt.radius;
        const oy = Math.sin(pt.angle) * pt.radius * pt.tilt;
        // 轻微 16° 轴倾角让轨道呈现 3D 星环质感
        const rot = -0.26;
        const x = cx + ox * Math.cos(rot) - oy * Math.sin(rot);
        const y = cy + ox * Math.sin(rot) + oy * Math.cos(rot);
        const depth = (Math.sin(pt.angle) + 1) * 0.5; // 0(后方) ~ 1(前方)
        const twinkle = 0.65 + 0.35 * Math.sin(elapsed * 0.005 + pt.phase);
        const alpha = (0.28 + depth * 0.65) * twinkle * (elapsed > 5300 ? Math.max(0, 1 - (elapsed - 5300) / 700) : 1);
        const sz = pt.size * (0.72 + depth * 0.58);

        if (elapsed >= 4950) {
          // 散逸阶段拖出流光尾迹
          const prevR = Math.max(0, pt.radius - 26 * pt.warpSpeed);
          const pox = Math.cos(pt.angle) * prevR;
          const poy = Math.sin(pt.angle) * prevR * pt.tilt;
          const px = cx + pox * Math.cos(rot) - poy * Math.sin(rot);
          const py = cy + pox * Math.sin(rot) + poy * Math.cos(rot);
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(x, y);
          ctx.strokeStyle = `hsla(${pt.hue}, 92%, 72%, ${alpha * 0.7})`;
          ctx.lineWidth = sz * 0.9;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(x, y, sz, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${pt.hue}, 94%, 76%, ${alpha})`;
        ctx.fill();

        if (i < 52) {
          coords.push({ x, y, alpha, hue: pt.hue });
        }
      }

      // 5. 神经星座微连线（仅前 52 颗参与，O(n^2) 极轻量保证稳定 60fps）
      if (elapsed < 5100) {
        const maxDistSq = 92 * 92;
        ctx.lineWidth = 0.65;
        for (let i = 0; i < coords.length; i++) {
          const a = coords[i];
          for (let j = i + 1; j < coords.length; j++) {
            const b = coords[j];
            const dx = a.x - b.x;
            const dy = a.y - b.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < maxDistSq) {
              const strength = (1 - Math.sqrt(d2) / 92) * 0.22 * Math.min(a.alpha, b.alpha);
              ctx.strokeStyle = `rgba(125, 211, 252, ${strength})`;
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b.x, b.y);
              ctx.stroke();
            }
          }
        }
      }

      if (elapsed < TOTAL_DURATION_MS + 400) {
        rafId = window.requestAnimationFrame(frame);
      }
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <AnimatePresence>
      {!exiting && (
        <m.div
          key="tech-splash"
          className="tech-splash-overlay"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.035 }}
          transition={{ duration: 0.62, ease: [0.22, 1, 0.36, 1] }}
          onDoubleClick={finishNow}
        >
          <canvas ref={canvasRef} className="tech-splash-canvas" aria-hidden="true" />

          {/* 顶部极光扫描光带 */}
          <m.div
            className="tech-splash-scanline"
            initial={{ y: '-12vh', opacity: 0 }}
            animate={{ y: '112vh', opacity: [0, 0.55, 0.55, 0] }}
            transition={{ duration: 2.8, delay: 0.6, ease: 'easeInOut' }}
            aria-hidden="true"
          />

          {/* 核心舞台 */}
          <div className="tech-splash-stage">
            {/* 三层精密全息星环 + 中心 App 图标 */}
            <div className="tech-splash-core">
              <m.svg
                className="tech-splash-ring ring-outer"
                viewBox="0 0 260 260"
                initial={{ scale: 0.55, opacity: 0, rotate: -40 }}
                animate={{ scale: 1, opacity: 0.9, rotate: 320 }}
                transition={{
                  scale: { duration: 1.4, delay: 0.4, ease: [0.16, 1, 0.3, 1] },
                  opacity: { duration: 1.0, delay: 0.4 },
                  rotate: { duration: 18, ease: 'linear', repeat: Infinity },
                }}
              >
                <defs>
                  <linearGradient id="nmwRingA" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.95" />
                    <stop offset="50%" stopColor="#818cf8" stopOpacity="0.2" />
                    <stop offset="100%" stopColor="#c084fc" stopOpacity="0.9" />
                  </linearGradient>
                </defs>
                <circle
                  cx="130"
                  cy="130"
                  r="120"
                  fill="none"
                  stroke="url(#nmwRingA)"
                  strokeWidth="1.25"
                  strokeDasharray="6 8 28 8"
                />
                <circle
                  cx="130"
                  cy="130"
                  r="108"
                  fill="none"
                  stroke="rgba(56,189,248,0.22)"
                  strokeWidth="0.8"
                  strokeDasharray="2 6"
                />
              </m.svg>

              <m.svg
                className="tech-splash-ring ring-mid"
                viewBox="0 0 200 200"
                initial={{ scale: 0.5, opacity: 0, rotate: 30 }}
                animate={{ scale: 1, opacity: 1, rotate: -330 }}
                transition={{
                  scale: { duration: 1.2, delay: 0.75, ease: [0.16, 1, 0.3, 1] },
                  opacity: { duration: 0.9, delay: 0.75 },
                  rotate: { duration: 12, ease: 'linear', repeat: Infinity },
                }}
              >
                <defs>
                  <linearGradient id="nmwRingB" x1="100%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.95" />
                    <stop offset="55%" stopColor="#6366f1" stopOpacity="0.1" />
                    <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.85" />
                  </linearGradient>
                </defs>
                <circle
                  cx="100"
                  cy="100"
                  r="86"
                  fill="none"
                  stroke="url(#nmwRingB)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeDasharray="95 75 45 95"
                />
              </m.svg>

              {/* 中央玻璃芯片与 App 图标 */}
              <m.div
                className="tech-splash-emblem"
                initial={{ scale: 0.45, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{
                  delay: 1.05,
                  type: 'spring',
                  stiffness: 210,
                  damping: 20,
                  mass: 0.9,
                }}
              >
                <img src={appIcon} alt="AI新媒体工作台" className="tech-splash-icon" />
                <m.span
                  className="tech-splash-sheen"
                  initial={{ x: '-140%' }}
                  animate={{ x: '220%' }}
                  transition={{ delay: 1.85, duration: 1.15, ease: [0.22, 1, 0.36, 1] }}
                />
              </m.div>
            </div>

            {/* 品牌标题（全息解密揭示） */}
            <m.div
              className="tech-splash-brand"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 1.6, duration: 0.75, ease: [0.22, 1, 0.36, 1] }}
            >
              <h1 className="tech-splash-title" aria-label={BRAND_TITLE}>
                {decodedTitle || '\u00A0'}
              </h1>
              <m.p
                className="tech-splash-sub"
                initial={{ opacity: 0, letterSpacing: '0.46em' }}
                animate={{ opacity: 0.82, letterSpacing: '0.28em' }}
                transition={{ delay: 2.25, duration: 1.0, ease: [0.22, 1, 0.36, 1] }}
              >
                NEXT-GEN CREATIVE NEURAL WORKBENCH
              </m.p>
            </m.div>

            {/* 六大创作引擎节点依次通电点亮 */}
            <m.div
              className="tech-splash-modules"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 2.35, duration: 0.6 }}
            >
              {MODULES.map((name, idx) => {
                const active = idx < litModules;
                return (
                  <span
                    key={name}
                    className={`tech-splash-mod ${active ? 'lit' : ''}`}
                  >
                    <i />
                    {name}
                  </span>
                );
              })}
            </m.div>

            {/* 底部精密流体能量进度条 */}
            <m.div
              className="tech-splash-progress-wrap"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.9, duration: 0.6 }}
            >
              <div className="tech-splash-progress-meta">
                <span>{statusLabel}</span>
                <strong>{String(progress).padStart(2, '0')}%</strong>
              </div>
              <div className="tech-splash-progress-track">
                <div
                  className="tech-splash-progress-fill"
                  style={{ transform: `scaleX(${progress / 100})` }}
                />
              </div>
            </m.div>
          </div>

          <button
            type="button"
            className="tech-splash-skip"
            onClick={finishNow}
            title="按 Esc 或点击立即进入"
          >
            跳过动画 · ESC
          </button>
        </m.div>
      )}
    </AnimatePresence>
  );
}
