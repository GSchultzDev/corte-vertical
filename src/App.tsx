import { useCallback, useEffect, useRef, useState } from 'react';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open, save } from '@tauri-apps/plugin-dialog';
import {
  Download,
  Eye,
  FolderOpen,
  Magnet,
  Pause,
  Play,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AuditModal } from './components/AuditModal';
import { OutputPreviewCanvas } from './components/OutputPreviewCanvas';
import { QueueSidebar } from './components/QueueSidebar';
import { SourceCropCanvas } from './components/SourceCropCanvas';
import { BLUR_BUF_H, BLUR_BUF_W, computeBoxes, OUT_H, OUT_W } from './layoutMath';
import { useStore } from './store';
import {
  DEFAULT_LAYOUT,
  type EncoderKind,
  type ProjectItem,
  type VideoMeta,
} from './types';

interface SystemInfo {
  encoders: EncoderKind[];
  preferredEncoder: EncoderKind;
  ffmpegPath: string;
  ffprobePath: string;
  defaultOutputDir: string;
}

interface RenderProgressEvent {
  id: string;
  status: ProjectItem['status'];
  progress: number;
  outputPath?: string;
  command?: string;
  errorMsg?: string;
}

const SUPPORTED_EXT = new Set(['mp4', 'mkv', 'mov', 'webm']);

export default function App() {
  const {
    items,
    activeId,
    presets,
    availableEncoders,
    selectedEncoder,
    outputDir,
    showSafeZones,
    snapEnabled,
    setEncoders,
    setSelectedEncoder,
    setOutputDir,
    toggleSafeZones,
    toggleSnap,
    addVideos,
    selectItem,
    removeItem,
    clearFinished,
    updateActiveLayout,
    markItemQueued,
    updateRenderEvent,
    savePreset,
    deletePreset,
    applyPresetToActive,
    applyPresetToAll,
    importPresetsJson,
  } = useStore();

  const activeItem = items.find((i) => i.id === activeId) ?? null;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const srcCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const outCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const blurCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const auditDialogRef = useRef<HTMLDialogElement | null>(null);
  const snapGuidesRef = useRef<{ x: number | null; y: number | null }>({ x: null, y: null });

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [presetName, setPresetName] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(presets[0]?.id ?? '');
  const [ffmpegPaths, setFfmpegPaths] = useState({ ffmpeg: '', ffprobe: '' });
  const [commandPreview, setCommandPreview] = useState('');
  const [bannerError, setBannerError] = useState<string | null>(null);

  const importPaths = useCallback(
    async (paths: string[]) => {
      const filtered = paths.filter((p) => {
        const ext = p.split('.').pop()?.toLowerCase() ?? '';
        return SUPPORTED_EXT.has(ext);
      });
      if (!filtered.length) return;
      setBannerError(null);
      try {
        const metas = await invoke<VideoMeta[]>('probe_videos', { paths: filtered });
        addVideos(metas);
      } catch (err) {
        setBannerError(String(err));
      }
    },
    [addVideos],
  );

  // Startup GPU detection + Tauri event listeners (render progress & native file drop)
  useEffect(() => {
    invoke<SystemInfo>('init_system')
      .then((info) => {
        setEncoders(info.encoders, info.preferredEncoder);
        setFfmpegPaths({ ffmpeg: info.ffmpegPath, ffprobe: info.ffprobePath });
        if (!useStore.getState().outputDir && info.defaultOutputDir) {
          setOutputDir(info.defaultOutputDir);
        }
      })
      .catch((err) => setBannerError(String(err)));

    const unlistenProgress = listen<RenderProgressEvent>('render-progress', (ev) => {
      updateRenderEvent(ev.payload);
    });

    const unlistenDrop = getCurrentWebview().onDragDropEvent((ev) => {
      if (ev.payload.type === 'drop') {
        importPaths(ev.payload.paths);
      }
    });

    return () => {
      unlistenProgress.then((fn) => fn());
      unlistenDrop.then((fn) => fn());
    };
  }, [importPaths, setEncoders, setOutputDir, updateRenderEvent]);

  // Keep audit command preview synchronized with active item & encoder
  useEffect(() => {
    if (!activeItem) {
      setCommandPreview('');
      return;
    }
    invoke<string>('preview_ffmpeg_command', {
      meta: activeItem.meta,
      layout: activeItem.layout,
      encoder: selectedEncoder,
      outputDir,
    })
      .then(setCommandPreview)
      .catch(() => setCommandPreview(''));
  }, [activeItem, selectedEncoder, outputDir]);

  // Spacebar shortcut for Play/Pause when not typing in inputs
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
      if (e.code === 'Space' && videoRef.current && activeItem) {
        e.preventDefault();
        if (videoRef.current.paused) {
          videoRef.current.play();
        } else {
          videoRef.current.pause();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeItem]);

  // Load selected video source
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    setIsPlaying(false);
    setCurrentTime(0);
    if (activeItem) {
      v.src = convertFileSrc(activeItem.meta.path);
      v.load();
    } else {
      v.removeAttribute('src');
      v.load();
    }
  }, [activeItem?.id, activeItem?.meta.path]);

  // 60fps Dual-Canvas Compositor Loop (Zero FFmpeg overhead during editing)
  useEffect(() => {
    if (!blurCanvasRef.current) {
      const off = document.createElement('canvas');
      off.width = BLUR_BUF_W;
      off.height = BLUR_BUF_H;
      blurCanvasRef.current = off;
    }

    let rafId = 0;
    const renderTick = () => {
      const video = videoRef.current;
      const srcCanvas = srcCanvasRef.current;
      const outCanvas = outCanvasRef.current;
      const blurBuf = blurCanvasRef.current;

      if (video && activeItem && video.readyState >= 2) {
        const srcW = activeItem.meta.width;
        const srcH = activeItem.meta.height;
        const cfg = activeItem.layout;
        const boxes = computeBoxes(srcW, srcH, cfg);

        if (srcCanvas) {
          const sctx = srcCanvas.getContext('2d');
          if (sctx) {
            sctx.clearRect(0, 0, srcW, srcH);
            sctx.drawImage(video, 0, 0, srcW, srcH);
          }
        }

        if (outCanvas && blurBuf) {
          const ctx = outCanvas.getContext('2d');
          if (ctx) {
            // Layer 0: Blurred Cover Background (via 180x320 offscreen buffer) or Solid Black
            if (cfg.blurEnabled) {
              const bctx = blurBuf.getContext('2d');
              if (bctx) {
                const scaleCover = Math.max(BLUR_BUF_W / srcW, BLUR_BUF_H / srcH);
                const drawW = srcW * scaleCover;
                const drawH = srcH * scaleCover;
                const drawX = (BLUR_BUF_W - drawW) / 2;
                const drawY = (BLUR_BUF_H - drawH) / 2;
                bctx.filter = `blur(${Math.max(1, cfg.blurStrength * 0.45)}px)`;
                // Slight overscan avoids dark edge vignette from CSS blur
                const pad = cfg.blurStrength * 0.8;
                bctx.drawImage(
                  video,
                  drawX - pad,
                  drawY - pad,
                  drawW + pad * 2,
                  drawH + pad * 2,
                );
                bctx.filter = 'none';
              }
              ctx.drawImage(blurBuf, 0, 0, OUT_W, OUT_H);
            } else {
              ctx.fillStyle = '#000000';
              ctx.fillRect(0, 0, OUT_W, OUT_H);
            }

            // Layer 1: Gameplay (Zoom & Pan)
            ctx.drawImage(
              video,
              0,
              0,
              srcW,
              srcH,
              boxes.gpX,
              boxes.gpY,
              boxes.gpW,
              boxes.gpH,
            );

            // Layer 2: Cropped Webcam with optional Rounded Corners
            if (cfg.webcam.enabled) {
              ctx.save();
              ctx.beginPath();
              ctx.roundRect(
                boxes.wcX,
                boxes.wcY,
                boxes.wcW,
                boxes.wcH,
                boxes.wcRadius,
              );
              ctx.clip();
              ctx.drawImage(
                video,
                boxes.cropX,
                boxes.cropY,
                boxes.cropW,
                boxes.cropH,
                boxes.wcX,
                boxes.wcY,
                boxes.wcW,
                boxes.wcH,
              );
              ctx.restore();

              // Subtle interactive border + resize grip on preview only
              ctx.save();
              ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.roundRect(
                boxes.wcX,
                boxes.wcY,
                boxes.wcW,
                boxes.wcH,
                boxes.wcRadius,
              );
              ctx.stroke();

              ctx.fillStyle = '#38bdf8';
              ctx.beginPath();
              ctx.arc(boxes.wcX + boxes.wcW, boxes.wcY + boxes.wcH, 14, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }

            // Magnetic Snap Visual Guides (preview only)
            const guides = snapGuidesRef.current;
            if (guides.x !== null || guides.y !== null) {
              ctx.save();
              ctx.strokeStyle = '#38bdf8';
              ctx.lineWidth = 3;
              ctx.setLineDash([14, 10]);
              if (guides.x !== null) {
                ctx.beginPath();
                ctx.moveTo(guides.x * OUT_W, 0);
                ctx.lineTo(guides.x * OUT_W, OUT_H);
                ctx.stroke();
              }
              if (guides.y !== null) {
                ctx.beginPath();
                ctx.moveTo(0, guides.y * OUT_H);
                ctx.lineTo(OUT_W, guides.y * OUT_H);
                ctx.stroke();
              }
              ctx.restore();
            }
          }
        }
      }
      rafId = requestAnimationFrame(renderTick);
    };

    rafId = requestAnimationFrame(renderTick);
    return () => cancelAnimationFrame(rafId);
  }, [activeItem]);

  const handleOpenFiles = async () => {
    const selected = await open({
      multiple: true,
      filters: [{ name: 'Vídeos', extensions: ['mp4', 'mkv', 'mov', 'webm'] }],
    });
    if (!selected) return;
    const list = Array.isArray(selected) ? selected : [selected];
    await importPaths(list);
  };

  const handlePickOutputDir = async () => {
    const dir = await open({ directory: true, multiple: false });
    if (typeof dir === 'string') {
      setOutputDir(dir);
    }
  };

  const enqueueItems = async (targets: ProjectItem[]) => {
    if (!targets.length) return;
    setBannerError(null);
    for (const item of targets) {
      markItemQueued(item.id);
      try {
        await invoke('enqueue_render', {
          job: {
            id: item.id,
            meta: item.meta,
            layout: item.layout,
            encoder: selectedEncoder,
            outputDir,
          },
        });
      } catch (err) {
        updateRenderEvent({
          id: item.id,
          status: 'error',
          progress: 0,
          errorMsg: String(err),
        });
      }
    }
  };

  const handleExportPresets = async () => {
    const filePath = await save({
      defaultPath: 'presets-cortes.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (!filePath) return;
    await invoke('write_text_file', {
      path: filePath,
      contents: JSON.stringify(presets, null, 2),
    });
  };

  const handleImportPresets = async () => {
    const filePath = await open({
      multiple: false,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (typeof filePath !== 'string') return;
    const text = await invoke<string>('read_text_file', { path: filePath });
    if (!importPresetsJson(text)) {
      setBannerError('Arquivo de presets inválido.');
    }
  };

  const cfg = activeItem?.layout ?? DEFAULT_LAYOUT;
  const isLocked = !activeItem || activeItem.status === 'rendering';

  return (
    <div className="h-screen w-screen flex flex-col bg-zinc-950 text-zinc-100">
      {/* Hidden synchronized HTML5 video decoder */}
      <video
        ref={videoRef}
        playsInline
        muted={isMuted}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || activeItem?.meta.durationSec || 0)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onEnded={() => setIsPlaying(false)}
        className="hidden"
      />

      {/* Top Header */}
      <header className="h-12 shrink-0 px-4 border-b border-zinc-800 bg-zinc-900/80 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="font-bold text-sm tracking-tight text-sky-400">
            OpenVerticalClip
          </span>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 border border-zinc-700">
            16:9 → 9:16 · GPL-3.0 Offline
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={toggleSnap}
            className={`px-2.5 py-1 rounded-md border flex items-center gap-1.5 transition ${
              snapEnabled
                ? 'bg-sky-500/15 border-sky-500/60 text-sky-300'
                : 'bg-zinc-900 border-zinc-800 text-zinc-400'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
            Ímã
          </button>

          <button
            type="button"
            onClick={toggleSafeZones}
            className={`px-2.5 py-1 rounded-md border flex items-center gap-1.5 transition ${
              showSafeZones
                ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                : 'bg-zinc-900 border-zinc-800 text-zinc-400'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            Safe Zones (TikTok/Reels)
          </button>

          <label className="flex items-center gap-1.5 bg-zinc-900 border border-zinc-800 rounded-md px-2 py-1">
            <span className="text-zinc-400">Encoder:</span>
            <select
              value={selectedEncoder}
              onChange={(e) => setSelectedEncoder(e.target.value as EncoderKind)}
              className="bg-zinc-900 text-sky-300 font-mono text-xs focus:outline-none"
            >
              {availableEncoders.map((enc) => (
                <option key={enc} value={enc}>
                  {enc}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={handlePickOutputDir}
            title={outputDir || 'Mesma pasta do vídeo original'}
            className="px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 flex items-center gap-1.5 max-w-48 truncate"
          >
            <FolderOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="truncate">{outputDir || 'Saída: Pasta Original'}</span>
          </button>

          <button
            type="button"
            onClick={() => auditDialogRef.current?.showModal()}
            className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-emerald-300 flex items-center gap-1.5"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Auditar FFmpeg
          </button>
        </div>
      </header>

      {bannerError && (
        <div className="bg-rose-950/90 border-b border-rose-800 px-4 py-1.5 text-xs text-rose-200 flex justify-between items-center">
          <span>{bannerError}</span>
          <button type="button" onClick={() => setBannerError(null)} className="underline">
            Fechar
          </button>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 min-h-0 flex">
        <QueueSidebar
          items={items}
          activeId={activeId}
          onAddClick={handleOpenFiles}
          onSelect={selectItem}
          onRemove={removeItem}
          onQueueSingle={(id) => {
            const target = items.find((i) => i.id === id);
            if (target) enqueueItems([target]);
          }}
          onQueueAll={() =>
            enqueueItems(items.filter((i) => i.status === 'editing' || i.status === 'error'))
          }
          onClearFinished={clearFinished}
        />

        {/* Center Dual Visual Editor */}
        <main className="flex-1 min-w-0 p-4 flex flex-col gap-3">
          {!activeItem ? (
            <div className="flex-1 flex flex-col items-center justify-center border border-dashed border-zinc-800 rounded-xl bg-zinc-900/30 text-center p-8">
              <Sparkles className="w-10 h-10 text-sky-400 mb-3" />
              <h2 className="text-base font-semibold text-zinc-100">
                Importe seus cortes horizontais (16:9)
              </h2>
              <p className="text-xs text-zinc-400 max-w-md mt-1 mb-4">
                Arraste 1 ou dezenas de vídeos para a janela. Posicione a webcam e a gameplay em tempo real a 60fps enquanto o FFmpeg renderiza a fila na placa de vídeo.
              </p>
              <button
                type="button"
                onClick={handleOpenFiles}
                className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-zinc-950 font-semibold text-xs"
              >
                Selecionar Vídeos (.mp4, .mkv, .mov, .webm)
              </button>
            </div>
          ) : (
            <>
              <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                <div className="lg:col-span-7 flex flex-col justify-center min-h-0">
                  <SourceCropCanvas
                    canvasRef={srcCanvasRef}
                    srcW={activeItem.meta.width}
                    srcH={activeItem.meta.height}
                    layout={cfg}
                    disabled={isLocked}
                    onChange={updateActiveLayout}
                  />
                </div>

                <div className="lg:col-span-5 h-full min-h-0 flex justify-center">
                  <OutputPreviewCanvas
                    canvasRef={outCanvasRef}
                    srcW={activeItem.meta.width}
                    srcH={activeItem.meta.height}
                    layout={cfg}
                    snapEnabled={snapEnabled}
                    showSafeZones={showSafeZones}
                    disabled={isLocked}
                    snapGuidesRef={snapGuidesRef}
                    onChange={updateActiveLayout}
                  />
                </div>
              </div>

              {/* Playback Transport Bar */}
              <div className="h-11 shrink-0 px-3 rounded-lg bg-zinc-900 border border-zinc-800 flex items-center gap-3">
                <button
                  type="button"
                  aria-label={isPlaying ? 'Pausar' : 'Reproduzir'}
                  onClick={() => {
                    const v = videoRef.current;
                    if (!v) return;
                    if (v.paused) v.play();
                    else v.pause();
                  }}
                  className="p-1.5 rounded-md bg-sky-500 hover:bg-sky-400 text-zinc-950"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                </button>

                <span className="text-xs font-mono text-zinc-300 w-24 text-center">
                  {currentTime.toFixed(1)}s / {duration.toFixed(1)}s
                </span>

                <input
                  type="range"
                  aria-label="Linha do tempo do vídeo"
                  min={0}
                  max={Math.max(0.1, duration)}
                  step={0.05}
                  value={currentTime}
                  onChange={(e) => {
                    const t = Number(e.target.value);
                    setCurrentTime(t);
                    if (videoRef.current) videoRef.current.currentTime = t;
                  }}
                  className="flex-1 cursor-pointer"
                />

                <button
                  type="button"
                  aria-label={isMuted ? 'Ativar som' : 'Silenciar'}
                  onClick={() => setIsMuted((m) => !m)}
                  className="p-1.5 rounded-md hover:bg-zinc-800 text-zinc-300"
                >
                  {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
              </div>
            </>
          )}
        </main>

        {/* Right Inspector & Batch Presets Panel */}
        <aside className="w-80 shrink-0 bg-zinc-900/90 border-l border-zinc-800 overflow-y-auto p-3.5 space-y-4 text-xs">
          {/* Presets Block */}
          <section className="space-y-2 pb-3 border-b border-zinc-800">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-zinc-100">Presets de Layout (Escala)</h3>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleImportPresets}
                  title="Importar presets (.json)"
                  className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100"
                >
                  <Upload className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleExportPresets}
                  title="Exportar presets (.json)"
                  className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex gap-1.5">
              <select
                value={selectedPresetId}
                onChange={(e) => setSelectedPresetId(e.target.value)}
                className="flex-1 rounded-md bg-zinc-950 border border-zinc-800 px-2 py-1.5 text-zinc-200"
              >
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              {presets.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    deletePreset(selectedPresetId);
                    const next = presets.find((p) => p.id !== selectedPresetId);
                    if (next) setSelectedPresetId(next.id);
                  }}
                  className="px-2 rounded-md bg-zinc-800 hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300"
                >
                  ×
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={isLocked || !selectedPresetId}
                onClick={() => applyPresetToActive(selectedPresetId)}
                className="py-1.5 px-2 rounded-md bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-200 font-medium"
              >
                Aplicar neste
              </button>
              <button
                type="button"
                disabled={items.length === 0 || !selectedPresetId}
                onClick={() => applyPresetToAll(selectedPresetId)}
                className="py-1.5 px-2 rounded-md bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 disabled:opacity-40 text-sky-300 font-medium"
              >
                Aplicar a TODOS
              </button>
            </div>

            <div className="flex gap-1.5 pt-1">
              <input
                type="text"
                placeholder="Nome do novo preset..."
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                className="flex-1 rounded-md bg-zinc-950 border border-zinc-800 px-2 py-1 text-zinc-200"
              />
              <button
                type="button"
                onClick={() => {
                  savePreset(presetName);
                  setPresetName('');
                }}
                className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-100 inline-flex items-center gap-1"
              >
                <Save className="w-3.5 h-3.5" /> Salvar
              </button>
            </div>
          </section>

          {/* Layer 0: Blurred Background */}
          <section className="space-y-2 pb-3 border-b border-zinc-800">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 font-semibold text-zinc-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cfg.blurEnabled}
                  disabled={isLocked}
                  onChange={(e) =>
                    updateActiveLayout((p) => ({ ...p, blurEnabled: e.target.checked }))
                  }
                />
                <span>Camada 0: Fundo Borrado</span>
              </label>
            </div>
            {cfg.blurEnabled && (
              <label className="block space-y-1">
                <div className="flex justify-between text-zinc-400">
                  <span>Intensidade do Desfoque</span>
                  <span>{cfg.blurStrength}</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={25}
                  step={1}
                  disabled={isLocked}
                  value={cfg.blurStrength}
                  onChange={(e) =>
                    updateActiveLayout((p) => ({
                      ...p,
                      blurStrength: Number(e.target.value),
                    }))
                  }
                  className="w-full"
                />
              </label>
            )}
          </section>

          {/* Layer 1: Gameplay */}
          <section className="space-y-2 pb-3 border-b border-zinc-800">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-zinc-100">Camada 1: Gameplay</span>
              <button
                type="button"
                disabled={isLocked}
                onClick={() =>
                  updateActiveLayout((p) => ({
                    ...p,
                    gameplay: { zoom: 1.8, x: 0.5, y: 0.58 },
                  }))
                }
                className="text-[11px] text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Resetar
              </button>
            </div>

            <label className="block space-y-1">
              <div className="flex justify-between text-zinc-400">
                <span>Zoom</span>
                <span>{cfg.gameplay.zoom.toFixed(2)}×</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={4.0}
                step={0.02}
                disabled={isLocked}
                value={cfg.gameplay.zoom}
                onChange={(e) =>
                  updateActiveLayout((p) => ({
                    ...p,
                    gameplay: { ...p.gameplay, zoom: Number(e.target.value) },
                  }))
                }
                className="w-full"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <div className="flex justify-between text-zinc-400">
                  <span>Posição X</span>
                  <span>{Math.round(cfg.gameplay.x * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={-0.3}
                  max={1.3}
                  step={0.005}
                  disabled={isLocked}
                  value={cfg.gameplay.x}
                  onChange={(e) =>
                    updateActiveLayout((p) => ({
                      ...p,
                      gameplay: { ...p.gameplay, x: Number(e.target.value) },
                    }))
                  }
                  className="w-full"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-zinc-400">
                  <span>Posição Y</span>
                  <span>{Math.round(cfg.gameplay.y * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.005}
                  disabled={isLocked}
                  value={cfg.gameplay.y}
                  onChange={(e) =>
                    updateActiveLayout((p) => ({
                      ...p,
                      gameplay: { ...p.gameplay, y: Number(e.target.value) },
                    }))
                  }
                  className="w-full"
                />
              </label>
            </div>
          </section>

          {/* Layer 2: Webcam */}
          <section className="space-y-2 pb-3 border-b border-zinc-800">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 font-semibold text-zinc-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cfg.webcam.enabled}
                  disabled={isLocked}
                  onChange={(e) =>
                    updateActiveLayout((p) => ({
                      ...p,
                      webcam: { ...p.webcam, enabled: e.target.checked },
                    }))
                  }
                />
                <span>Camada 2: Webcam</span>
              </label>

              {cfg.webcam.enabled && (
                <label className="flex items-center gap-1 text-[11px] text-zinc-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg.webcam.lockAspect}
                    disabled={isLocked}
                    onChange={(e) =>
                      updateActiveLayout((p) => ({
                        ...p,
                        webcam: { ...p.webcam, lockAspect: e.target.checked },
                      }))
                    }
                  />
                  <span>Travar prop.</span>
                </label>
              )}
            </div>

            {cfg.webcam.enabled && (
              <>
                <label className="block space-y-1">
                  <div className="flex justify-between text-zinc-400">
                    <span>Tamanho no 9:16</span>
                    <span>{Math.round(cfg.webcam.scale * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.15}
                    max={1.0}
                    step={0.01}
                    disabled={isLocked}
                    value={cfg.webcam.scale}
                    onChange={(e) =>
                      updateActiveLayout((p) => ({
                        ...p,
                        webcam: { ...p.webcam, scale: Number(e.target.value) },
                      }))
                    }
                    className="w-full"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <div className="flex justify-between text-zinc-400">
                      <span>Saída X</span>
                      <span>{Math.round(cfg.webcam.x * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.005}
                      disabled={isLocked}
                      value={cfg.webcam.x}
                      onChange={(e) =>
                        updateActiveLayout((p) => ({
                          ...p,
                          webcam: { ...p.webcam, x: Number(e.target.value) },
                        }))
                      }
                      className="w-full"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-zinc-400">
                      <span>Saída Y</span>
                      <span>{Math.round(cfg.webcam.y * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.005}
                      disabled={isLocked}
                      value={cfg.webcam.y}
                      onChange={(e) =>
                        updateActiveLayout((p) => ({
                          ...p,
                          webcam: { ...p.webcam, y: Number(e.target.value) },
                        }))
                      }
                      className="w-full"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <div className="flex justify-between text-zinc-400">
                    <span>Borda Arredondada</span>
                    <span>{Math.round(cfg.webcam.borderRadius * 200)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.5}
                    step={0.01}
                    disabled={isLocked}
                    value={cfg.webcam.borderRadius}
                    onChange={(e) =>
                      updateActiveLayout((p) => ({
                        ...p,
                        webcam: { ...p.webcam, borderRadius: Number(e.target.value) },
                      }))
                    }
                    className="w-full"
                  />
                </label>
              </>
            )}
          </section>

          {/* Audio Options */}
          <section className="space-y-2">
            <label className="flex items-center gap-2 font-semibold text-zinc-100 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.loudnorm}
                disabled={isLocked}
                onChange={(e) =>
                  updateActiveLayout((p) => ({ ...p, loudnorm: e.target.checked }))
                }
              />
              <span>Normalizar Volume (loudnorm -16 LUFS)</span>
            </label>
          </section>
        </aside>
      </div>

      <AuditModal
        dialogRef={auditDialogRef}
        activeItem={activeItem}
        commandPreview={commandPreview}
        ffmpegPath={ffmpegPaths.ffmpeg}
        ffprobePath={ffmpegPaths.ffprobe}
        selectedEncoder={selectedEncoder}
        items={items}
      />
    </div>
  );
}
