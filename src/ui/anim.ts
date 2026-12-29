import { useEffect, useState } from 'preact/hooks';

/** Count from 0 to `target` after `delay` ms, easing out. */
export function useCountUp(target: number, delay = 0, duration = 900): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = performance.now() + delay;
    const tick = (now: number): void => {
      const k = Math.min(1, Math.max(0, (now - start) / duration));
      setV(Math.round(target * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return v;
}
