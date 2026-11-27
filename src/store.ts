import { create } from 'zustand';
import {
  DEFAULT_LAYOUT,
  type EncoderKind,
  type LayoutConfig,
  type Preset,
  type ProjectItem,
  type VideoMeta,
} from './types';

const PRESETS_KEY = 'ovc.presets.v1';
const SETTINGS_KEY = 'ovc.settings.v1';

function cloneLayout(l: LayoutConfig): LayoutConfig {
  return {
    ...l,
    gameplay: { ...l.gameplay },
    webcam: { ...l.webcam },
  };
}

function loadPresets(): Preset[] {
  try {
    const raw = localStorage.getItem(PRESETS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore corrupt localStorage
  }
  return [
    {
      id: 'default-cam-top',
      name: 'Padrão — Webcam Topo + Blur',
      layout: cloneLayout(DEFAULT_LAYOUT),
    },
    {
      id: 'no-cam-zoom',
      name: 'Só Gameplay — Tela Cheia',
      layout: {
        ...cloneLayout(DEFAULT_LAYOUT),
        gameplay: { zoom: 3.16, x: 0.5, y: 0.5 },
        webcam: { ...DEFAULT_LAYOUT.webcam, enabled: false },
      },
    },
  ];
}

function savePresetsToDisk(presets: Preset[]) {
  localStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
}

function loadSavedSettings(): { outputDir: string; encoder: EncoderKind | null } {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return { outputDir: '', encoder: null };
}

interface AppState {
  items: ProjectItem[];
  activeId: string | null;
  presets: Preset[];
  availableEncoders: EncoderKind[];
  selectedEncoder: EncoderKind;
  outputDir: string;
  showSafeZones: boolean;
  snapEnabled: boolean;

  setEncoders: (list: EncoderKind[], preferred: EncoderKind) => void;
  setSelectedEncoder: (enc: EncoderKind) => void;
  setOutputDir: (dir: string) => void;
  toggleSafeZones: () => void;
  toggleSnap: () => void;

  addVideos: (metas: VideoMeta[]) => void;
  selectItem: (id: string) => void;
  removeItem: (id: string) => void;
  clearFinished: () => void;
  updateActiveLayout: (updater: (prev: LayoutConfig) => LayoutConfig) => void;

  markItemQueued: (id: string, commandPreview?: string) => void;
  updateRenderEvent: (payload: {
    id: string;
    status: ProjectItem['status'];
    progress: number;
    outputPath?: string;
    command?: string;
    errorMsg?: string;
  }) => void;

  savePreset: (name: string) => void;
  deletePreset: (id: string) => void;
  applyPresetToActive: (presetId: string) => void;
  applyPresetToAll: (presetId: string) => void;
  importPresetsJson: (jsonText: string) => boolean;
}

const initialSettings = loadSavedSettings();

export const useStore = create<AppState>((set, get) => ({
  items: [],
  activeId: null,
  presets: loadPresets(),
  availableEncoders: ['libx264'],
  selectedEncoder: initialSettings.encoder ?? 'libx264',
  outputDir: initialSettings.outputDir,
  showSafeZones: false,
  snapEnabled: true,

  setEncoders: (list, preferred) =>
    set((s) => {
      const saved = initialSettings.encoder;
      const chosen = saved && list.includes(saved) ? saved : preferred;
      return { availableEncoders: list, selectedEncoder: chosen ?? s.selectedEncoder };
    }),

  setSelectedEncoder: (enc) => {
    const { outputDir } = get();
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ outputDir, encoder: enc }));
    set({ selectedEncoder: enc });
  },

  setOutputDir: (dir) => {
    const { selectedEncoder } = get();
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ outputDir: dir, encoder: selectedEncoder }));
    set({ outputDir: dir });
  },

  toggleSafeZones: () => set((s) => ({ showSafeZones: !s.showSafeZones })),
  toggleSnap: () => set((s) => ({ snapEnabled: !s.snapEnabled })),

  addVideos: (metas) =>
    set((s) => {
      const activeItem = s.items.find((i) => i.id === s.activeId);
      const baseLayout = activeItem ? cloneLayout(activeItem.layout) : cloneLayout(DEFAULT_LAYOUT);
      const existingPaths = new Set(s.items.map((i) => i.meta.path));
      const added: ProjectItem[] = metas
        .filter((m) => !existingPaths.has(m.path))
        .map((meta) => ({
          id: crypto.randomUUID(),
          meta,
          layout: cloneLayout(baseLayout),
          status: 'editing',
          progress: 0,
        }));
      const nextItems = [...s.items, ...added];
      return {
        items: nextItems,
        activeId: s.activeId ?? nextItems[0]?.id ?? null,
      };
    }),

  selectItem: (id) => set({ activeId: id }),

  removeItem: (id) =>
    set((s) => {
      const next = s.items.filter((i) => i.id !== id);
      return {
        items: next,
        activeId: s.activeId === id ? (next[0]?.id ?? null) : s.activeId,
      };
    }),

  clearFinished: () =>
    set((s) => {
      const next = s.items.filter((i) => i.status !== 'done');
      return {
        items: next,
        activeId: next.some((i) => i.id === s.activeId) ? s.activeId : (next[0]?.id ?? null),
      };
    }),

  updateActiveLayout: (updater) =>
    set((s) => ({
      items: s.items.map((item) => {
        if (item.id !== s.activeId || item.status === 'rendering') return item;
        return {
          ...item,
          status: item.status === 'done' || item.status === 'error' ? 'editing' : item.status,
          layout: updater(cloneLayout(item.layout)),
        };
      }),
    })),

  markItemQueued: (id, commandPreview) =>
    set((s) => ({
      items: s.items.map((item) =>
        item.id === id
          ? {
              ...item,
              status: 'queued',
              progress: 0,
              errorMsg: undefined,
              lastCommand: commandPreview ?? item.lastCommand,
            }
          : item,
      ),
    })),

  updateRenderEvent: (ev) =>
    set((s) => ({
      items: s.items.map((item) =>
        item.id === ev.id
          ? {
              ...item,
              status: ev.status,
              progress: ev.progress,
              outputPath: ev.outputPath ?? item.outputPath,
              lastCommand: ev.command ?? item.lastCommand,
              errorMsg: ev.errorMsg,
            }
          : item,
      ),
    })),

  savePreset: (name) =>
    set((s) => {
      const active = s.items.find((i) => i.id === s.activeId);
      const layout = active ? cloneLayout(active.layout) : cloneLayout(DEFAULT_LAYOUT);
      const next: Preset[] = [
        ...s.presets,
        { id: crypto.randomUUID(), name: name.trim() || 'Novo Preset', layout },
      ];
      savePresetsToDisk(next);
      return { presets: next };
    }),

  deletePreset: (id) =>
    set((s) => {
      const next = s.presets.filter((p) => p.id !== id);
      savePresetsToDisk(next);
      return { presets: next };
    }),

  applyPresetToActive: (presetId) =>
    set((s) => {
      const preset = s.presets.find((p) => p.id === presetId);
      if (!preset || !s.activeId) return s;
      return {
        items: s.items.map((item) =>
          item.id === s.activeId && item.status !== 'rendering'
            ? { ...item, status: 'editing', layout: cloneLayout(preset.layout) }
            : item,
        ),
      };
    }),

  applyPresetToAll: (presetId) =>
    set((s) => {
      const preset = s.presets.find((p) => p.id === presetId);
      if (!preset) return s;
      return {
        items: s.items.map((item) =>
          item.status === 'rendering' || item.status === 'queued'
            ? item
            : { ...item, status: 'editing', layout: cloneLayout(preset.layout) }
        ),
      };
    }),

  importPresetsJson: (jsonText) => {
    try {
      const parsed = JSON.parse(jsonText);
      if (!Array.isArray(parsed)) return false;
      const valid: Preset[] = parsed.filter(
        (p) => p && typeof p.name === 'string' && p.layout?.gameplay && p.layout?.webcam,
      );
      if (!valid.length) return false;
      set((s) => {
        const merged = [...s.presets, ...valid.map((p) => ({ ...p, id: crypto.randomUUID() }))];
        savePresetsToDisk(merged);
        return { presets: merged };
      });
      return true;
    } catch {
      return false;
    }
  },
}));
