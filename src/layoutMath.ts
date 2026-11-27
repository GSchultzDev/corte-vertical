import type { ComputedBoxes, LayoutConfig } from './types.ts';

export const OUT_W = 1080;
export const OUT_H = 1920;
export const BLUR_BUF_W = 180;
export const BLUR_BUF_H = 320;

/** Half-up round identical to Rust `(x + 0.5).floor()` */
export function halfUpRound(x: number): number {
  return Math.floor(x + 0.5);
}

/** Even dimension >= 2 for yuv420p chroma alignment */
export function evenDim(v: number): number {
  return Math.max(2, halfUpRound(v / 2) * 2);
}

/** Even position clamped inside [0, maxPos] */
export function evenPos(v: number, maxPos: number): number {
  const limit = Math.max(0, Math.floor(maxPos / 2) * 2);
  return Math.min(Math.max(0, halfUpRound(v / 2) * 2), limit);
}

/**
 * Single source of truth mapping normalized LayoutConfig (0..1) to exact pixel boxes
 * on 1080x1920 output. Mirrored bit-for-bit in `src-tauri/src/ffmpeg.rs`.
 */
export function computeBoxes(
  rawSrcW: number,
  rawSrcH: number,
  cfg: LayoutConfig,
): ComputedBoxes {
  const srcEvenW = Math.max(2, Math.floor(rawSrcW / 2) * 2);
  const srcEvenH = Math.max(2, Math.floor(rawSrcH / 2) * 2);

  const gpW = evenDim(OUT_W * Math.max(0.2, cfg.gameplay.zoom));
  const gpH = evenDim(gpW * (srcEvenH / srcEvenW));
  const gpX = halfUpRound(cfg.gameplay.x * OUT_W - gpW / 2);
  const gpY = halfUpRound(cfg.gameplay.y * OUT_H - gpH / 2);

  const cropX = evenPos(cfg.webcam.cropX * srcEvenW, srcEvenW - 2);
  const cropY = evenPos(cfg.webcam.cropY * srcEvenH, srcEvenH - 2);
  const cropW = Math.min(evenDim(cfg.webcam.cropW * srcEvenW), srcEvenW - cropX);
  const cropH = Math.min(evenDim(cfg.webcam.cropH * srcEvenH), srcEvenH - cropY);

  const wcW = evenDim(Math.max(0.05, cfg.webcam.scale) * OUT_W);
  const wcH = evenDim(wcW * (cropH / cropW));
  const wcX = halfUpRound(cfg.webcam.x * OUT_W - wcW / 2);
  const wcY = halfUpRound(cfg.webcam.y * OUT_H - wcH / 2);

  const minSideHalf = Math.floor(Math.min(wcW, wcH) / 2);
  const rawRadius = halfUpRound(
    Math.max(0, Math.min(0.5, cfg.webcam.borderRadius)) * Math.min(wcW, wcH),
  );
  const wcRadius = Math.max(0, Math.min(rawRadius, minSideHalf));

  return {
    gpW,
    gpH,
    gpX,
    gpY,
    cropX,
    cropY,
    cropW,
    cropH,
    wcW,
    wcH,
    wcX,
    wcY,
    wcRadius,
  };
}

export interface SnapResult {
  value: number;
  snappedTo: number | null;
}

/** Magnetic snap helper on normalized [0..1] coordinates */
export function snapNormalized(
  value: number,
  targets: number[] = [0.5],
  threshold = 0.018,
): SnapResult {
  for (const t of targets) {
    if (Math.abs(value - t) <= threshold) {
      return { value: t, snappedTo: t };
    }
  }
  return { value, snappedTo: null };
}
