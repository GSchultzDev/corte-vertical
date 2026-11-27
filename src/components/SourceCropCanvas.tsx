import { useRef, useState } from 'react';
import type { LayoutConfig } from '../types';

interface Props {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  srcW: number;
  srcH: number;
  layout: LayoutConfig;
  disabled: boolean;
  onChange: (updater: (prev: LayoutConfig) => LayoutConfig) => void;
}

type DragMode = 'move' | 'resize' | null;

export function SourceCropCanvas({
  canvasRef,
  srcW,
  srcH,
  layout,
  disabled,
  onChange,
}: Props) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [dragMode, setDragMode] = useState<DragMode>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const dragStartRef = useRef({
    clientX: 0,
    clientY: 0,
    cropX: 0,
    cropY: 0,
    cropW: 0,
    cropH: 0,
  });

  const wc = layout.webcam;

  const startDrag = (e: React.PointerEvent<HTMLElement>, mode: DragMode) => {
    if (disabled || !wc.enabled || e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      cropX: wc.cropX,
      cropY: wc.cropY,
      cropW: wc.cropW,
      cropH: wc.cropH,
    };
    setDragMode(mode);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragMode || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const container = overlayRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dx = (e.clientX - dragStartRef.current.clientX) / rect.width;
    const dy = (e.clientY - dragStartRef.current.clientY) / rect.height;
    const s = dragStartRef.current;

    onChange((prev) => {
      if (dragMode === 'move') {
        const nx = Math.max(0, Math.min(1 - s.cropW, s.cropX + dx));
        const ny = Math.max(0, Math.min(1 - s.cropH, s.cropY + dy));
        return { ...prev, webcam: { ...prev.webcam, cropX: nx, cropY: ny } };
      }
      let nw = Math.max(0.05, Math.min(1 - s.cropX, s.cropW + dx));
      let nh = Math.max(0.05, Math.min(1 - s.cropY, s.cropH + dy));
      if (prev.webcam.lockAspect && s.cropW > 0) {
        const aspect = s.cropH / s.cropW;
        nh = Math.min(1 - s.cropY, Math.max(0.05, nw * aspect));
      }
      return { ...prev, webcam: { ...prev.webcam, cropW: nw, cropH: nh } };
    });
  };

  const endDrag = () => {
    if (dragMode) {
      setLiveAnnouncement(
        dragMode === 'move' ? 'Área da webcam reposicionada' : 'Área da webcam redimensionada',
      );
      setDragMode(null);
    }
  };

  const onKeyDownMove = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || !wc.enabled) return;
    const step = e.shiftKey ? 0.05 : 0.01;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return;

    e.preventDefault();
    onChange((prev) => ({
      ...prev,
      webcam: {
        ...prev.webcam,
        cropX: Math.max(0, Math.min(1 - prev.webcam.cropW, prev.webcam.cropX + dx)),
        cropY: Math.max(0, Math.min(1 - prev.webcam.cropH, prev.webcam.cropY + dy)),
      },
    }));
    setLiveAnnouncement('Recorte da webcam movido pelo teclado');
  };

  return (
    <div className="flex flex-col gap-2 min-w-0">
      <div className="flex items-center justify-between text-xs text-zinc-400">
        <span className="font-medium text-zinc-200">1. Origem (16:9) — Recorte da Webcam</span>
        <span>
          {srcW}×{srcH}px
        </span>
      </div>

      <div
        ref={overlayRef}
        className="relative w-full bg-black rounded-lg overflow-hidden border border-zinc-800 shadow-inner"
        style={{ aspectRatio: `${srcW} / ${srcH}` }}
      >
        <canvas
          ref={canvasRef}
          width={srcW}
          height={srcH}
          className="w-full h-full block"
        />

        {wc.enabled && (
          <div
            style={{
              left: `${wc.cropX * 100}%`,
              top: `${wc.cropY * 100}%`,
              width: `${wc.cropW * 100}%`,
              height: `${wc.cropH * 100}%`,
            }}
            className="absolute border-2 border-sky-400 bg-sky-400/15 shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]"
          >
            <button
              type="button"
              aria-label="Alça de recorte da webcam. Use as setas do teclado ou arraste para mover."
              onPointerDown={(e) => startDrag(e, 'move')}
              onPointerMove={onPointerMove}
              onLostPointerCapture={endDrag}
              onKeyDown={onKeyDownMove}
              className={`drag-surface absolute inset-0 w-full h-full flex items-start justify-start p-1 text-[10px] font-semibold text-sky-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${
                dragMode === 'move' ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <span className="bg-sky-400 px-1.5 py-0.5 rounded shadow">Webcam</span>
            </button>

            <button
              type="button"
              aria-label="Redimensionar recorte da webcam"
              onPointerDown={(e) => startDrag(e, 'resize')}
              onPointerMove={onPointerMove}
              onLostPointerCapture={endDrag}
              className="drag-surface absolute -right-2 -bottom-2 w-4 h-4 rounded-full bg-sky-400 border-2 border-zinc-950 cursor-nwse-resize focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            />
          </div>
        )}

        <div className="visually-hidden" aria-live="polite">
          {liveAnnouncement}
        </div>
      </div>
    </div>
  );
}
