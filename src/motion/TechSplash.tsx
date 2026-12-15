import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { m, useReducedMotion } from 'motion/react';
import { welcomePaths } from './welcomePaths';

const SPLASH_DATE_KEY = 'nmw_splash_last_date';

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

const ease = [0.22, 1, 0.36, 1] as const;
const overlap = 0.018;
const totalLength = welcomePaths.reduce((sum, path) => sum + path.length, 0);
const secondsPerUnit = (1.85 + overlap * (welcomePaths.length - 1)) / totalLength;
const strokes = welcomePaths.map(({ d, length }, i) => {
  const before = welcomePaths.slice(0, i).reduce((sum, path) => sum + path.length, 0);
  return { d, delay: before * secondsPerUnit - i * overlap, duration: length * secondsPerUnit };
});

interface TechSplashProps {
  replay?: boolean;
  onRevealStart?: () => void;
  onDone: () => void;
}

export function TechSplash({ replay, onRevealStart, onDone }: TechSplashProps) {
  const reduced = useReducedMotion();
  const lead = replay ? 0.15 : 0;
  const [exiting, setExiting] = useState(false);
  const started = useRef(false);
  const reveal = useCallback(() => {
    if (started.current) return;
    started.current = true;
    markDailySplashShown();
    onRevealStart?.();
    setExiting(true);
  }, [onRevealStart]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add('tech-splash-active');
    return () => root.classList.remove('tech-splash-active');
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(reveal, reduced ? 550 : (lead + 2.65) * 1000);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      reveal();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [lead, reduced, reveal]);

  return (
    <m.div
      className="tech-splash-overlay"
      initial={{ opacity: replay ? 0 : 1 }}
      animate={{ opacity: exiting ? 0 : 1 }}
      transition={{ duration: reduced ? 0.12 : exiting ? 0.65 : lead, ease }}
      onAnimationComplete={() => { if (exiting) onDone(); }}
      onDoubleClick={reveal}
    >
      <m.div
        className="tech-splash-word"
        initial={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
        animate={reduced ? undefined : { opacity: 0, scale: 1.018, filter: 'blur(4px)' }}
        transition={{ delay: lead + 2.2, duration: 0.48, ease }}
      >
        <svg viewBox="0 0 900 200" role="img" aria-label="welcome">
          <defs>
            <linearGradient id="welcome-ink" gradientUnits="userSpaceOnUse" x1="28" x2="870" y1="0" y2="0">
              <stop stopColor="var(--ink-blue)" />
              <stop offset="34%" stopColor="var(--ink-lavender)" />
              <stop offset="66%" stopColor="var(--ink-pink)" />
              <stop offset="83%" stopColor="var(--ink-coral)" />
              <stop offset="100%" stopColor="var(--ink-apricot)" />
            </linearGradient>
          </defs>
          <g fill="none" stroke="url(#welcome-ink)" strokeWidth="15" strokeLinecap="round" strokeLinejoin="round">
            {strokes.map(({ d, delay, duration }, i) => (
              <m.path
                key={i}
                d={d}
                initial={reduced ? false : { pathLength: 0, opacity: 0 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ delay: lead + delay, duration, ease: [0.32, 0, 0.68, 1],
                  opacity: { delay: lead + delay, duration: 0.016 } }}
              />
            ))}
          </g>
        </svg>
      </m.div>
      <button type="button" className="tech-splash-skip" onClick={reveal}>跳过 · ESC</button>
    </m.div>
  );
}
