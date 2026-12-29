/** Heights the owner dragged charts to, kept in this browser, one set for the computer and one for the phone. */
export const STORAGE_KEY = 'gmf.chartHeights';
export const MIN_HEIGHT = 60;
export const MAX_HEIGHT = 900;
export const KEY_STEP = 10;

export type Device = 'desktop' | 'phone';
type Saved = Partial<Record<Device, Record<string, number>>>;

export const clampHeight = (h: number): number => Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, h)));

/** Anything that is not the expected shape reads as nothing saved. */
export function parseSizes(raw: string | null): Saved {
  try {
    const value: unknown = JSON.parse(raw ?? '{}');
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Saved) : {};
  } catch {
    return {};
  }
}

export function savedHeight(raw: string | null, device: Device, chart: string): number | null {
  const h = parseSizes(raw)[device]?.[chart];
  return typeof h === 'number' && Number.isFinite(h) ? clampHeight(h) : null;
}

/** The storage text with this chart set to `height`, or back to its default with `null`. */
export function withHeight(raw: string | null, device: Device, chart: string, height: number | null): string {
  const all = parseSizes(raw);
  const own = { ...(all[device] ?? {}) };
  if (height === null) delete own[chart];
  else own[chart] = clampHeight(height);
  return JSON.stringify({ ...all, [device]: own });
}
