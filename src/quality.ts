/** Graphics presets. Everything here is applied live; textures are re-uploaded when the size cap changes. */
export type Preset = 'low' | 'medium' | 'high' | 'ultra';
export interface Quality {
  tex: number; // max texture edge (px)
  pixelRatio: number; // render-scale cap
  msaa: number;
  ao: boolean;
  aoSamples: number;
  bloom: boolean;
  sunShadow: number;
  lampShadow: number; // 0 = lamp casts no shadow
  mirror: number; // reflector texture size, 0 = static mirror
  debris: number; // crumbs / fluff instance multiplier
  aniso: number;
}
export const PRESETS: Record<Preset, Quality> = {
  low: { tex: 512, pixelRatio: 0.8, msaa: 0, ao: false, aoSamples: 8, bloom: false, sunShadow: 1024, lampShadow: 0, mirror: 0, debris: 0.35, aniso: 2 },
  medium: { tex: 1024, pixelRatio: 1, msaa: 2, ao: false, aoSamples: 8, bloom: true, sunShadow: 2048, lampShadow: 1024, mirror: 256, debris: 0.65, aniso: 4 },
  high: { tex: 2048, pixelRatio: 1, msaa: 4, ao: true, aoSamples: 10, bloom: true, sunShadow: 2048, lampShadow: 1024, mirror: 512, debris: 1, aniso: 8 },
  ultra: { tex: 4096, pixelRatio: 1.75, msaa: 4, ao: true, aoSamples: 16, bloom: true, sunShadow: 4096, lampShadow: 2048, mirror: 1024, debris: 1.6, aniso: 16 },
};
export function savedPreset(): Preset {
  try {
    const p = JSON.parse(localStorage.getItem('rcs_settings') || '{}').preset;
    if (p in PRESETS) return p;
  } catch { /* ignore */ }
  return suggested();
}
/** first visit: laptops with integrated graphics start on Medium, everything else on High (changeable in Settings) */
function suggested(): Preset {
  const gpu = (window as unknown as { rcsGpu?: string }).rcsGpu ?? '';
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 'low';
  if (/intel(?!.*\barc\b)|radeon(\(tm\))? (vega \d+ |\d{3}m )?graphics|mali|adreno|powervr/i.test(gpu)) return 'medium';
  return 'high';
}
