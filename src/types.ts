export type ItemStatus =
  | 'editing'
  | 'queued'
  | 'rendering'
  | 'done'
  | 'error';

export type EncoderKind =
  | 'h264_nvenc'
  | 'h264_amf'
  | 'h264_qsv'
  | 'libx264';

export interface GameplayConfig {
  zoom: number; // 0.5 .. 4.0 (1.0 = fits 1080px width)
  x: number;    // 0.0 .. 1.0 center anchor on 1080px output
  y: number;    // 0.0 .. 1.0 center anchor on 1920px output
}

export interface WebcamConfig {
  enabled: boolean;
  cropX: number;        // 0.0 .. 1.0 of source width
  cropY: number;        // 0.0 .. 1.0 of source height
  cropW: number;        // 0.02 .. 1.0 of source width
  cropH: number;        // 0.02 .. 1.0 of source height
  x: number;            // 0.0 .. 1.0 center anchor on 1080px output
  y: number;            // 0.0 .. 1.0 center anchor on 1920px output
  scale: number;        // 0.1 .. 1.0 relative to 1080px output width
  borderRadius: number; // 0.0 .. 0.5 corner roundness
  lockAspect: boolean;
}

export interface LayoutConfig {
  blurEnabled: boolean;
  blurStrength: number; // 2 .. 25 (applied on 180x320 buffer)
  gameplay: GameplayConfig;
  webcam: WebcamConfig;
  loudnorm: boolean;
}

export interface VideoMeta {
  path: string;
  fileName: string;
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  hasAudio: boolean;
}

export interface ProjectItem {
  id: string;
  meta: VideoMeta;
  layout: LayoutConfig;
  status: ItemStatus;
  progress: number; // 0 .. 100
  outputPath?: string;
  lastCommand?: string;
  errorMsg?: string;
}

export interface Preset {
  id: string;
  name: string;
  layout: LayoutConfig;
}

export interface ComputedBoxes {
  gpW: number;
  gpH: number;
  gpX: number;
  gpY: number;
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  wcW: number;
  wcH: number;
  wcX: number;
  wcY: number;
  wcRadius: number;
}

export const DEFAULT_LAYOUT: LayoutConfig = {
  blurEnabled: true,
  blurStrength: 10,
  gameplay: {
    zoom: 1.8,
    x: 0.5,
    y: 0.58,
  },
  webcam: {
    enabled: true,
    cropX: 0.02,
    cropY: 0.04,
    cropW: 0.24,
    cropH: 0.24,
    x: 0.5,
    y: 0.18,
    scale: 0.62,
    borderRadius: 0.08,
    lockAspect: false,
  },
  loudnorm: false,
};
