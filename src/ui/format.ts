import type { Settings } from '../contracts/game';

export const money = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;
export const num = (n: number): string => Math.round(n).toLocaleString('en-US');

/** m:ss.cc */
export function clock(seconds: number, centis = true): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  const whole = Math.floor(rest);
  const head = `${m}:${whole < 10 ? '0' : ''}${whole}`;
  if (!centis) return head;
  const c = Math.floor((rest - whole) * 100);
  return `${head}.${c < 10 ? '0' : ''}${c}`;
}

export const speedFactor = (units: Settings['units']): number => (units === 'mph' ? 0.621371 : 1);
export const speedUnit = (units: Settings['units']): string => (units === 'mph' ? 'MPH' : 'KM/H');
export const speed = (kmh: number, units: Settings['units']): string => num(kmh * speedFactor(units));

export const hex = (n: number): string => `#${(n >>> 0).toString(16).padStart(6, '0').slice(-6)}`;
