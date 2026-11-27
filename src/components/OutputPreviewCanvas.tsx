import { useRef, useState } from 'react';
import { computeBoxes, OUT_H, OUT_W, snapNormalized } from '../layoutMath';
import type { LayoutConfig } from '../types';

interface Props {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  srcW: number;
  srcH: number;
  layout: LayoutConfig;
  snapEnabled: boolean;
  showSafeZones: boolean;
  disabled: boolean;
  snapGuidesRef: React.MutableRefObject<{ x: number | null; y: number | null }>;
  onChange: (updater: (prev: LayoutConfig) => LayoutConfig) => void;
}

type TargetLayer = 'webcam-move' | 'webcam-scale' | 'gameplay-move' | null;

export function OutputPreviewCanvas({
  canvasRef,
  srcW,
  srcH,
  layout,
  snapEnabled,
  showSafeZones,
  disabled,
  snapGuidesRef,
  onChange,
}: Props) {
  const [dragTarget, setDragTarget] = useState<TargetLayer>(null);
  const [liveMsg, setLiveMsg] = useState('');

  const dragOrigin = useRef({
    clientX: 0,
    clientY: 0,
    startX: 0,
    startY: 0,
    startScale: 0,
  });

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || e.button !== 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const px = ((e.clientX - rect.left) / rect.width) * OUT_W;
    const py = ((e.clientY - rect.top) / rect.height) * OUT_H;
    const boxes = computeBoxes(srcW, srcH, layout);

    let mode: TargetLayer = 'gameplay-move';
    if (layout.webcam.enabled) {
      const distCorner = Math.hypot(
        px - (boxes.wcX + boxes.wcW),
        py - (boxes.wcY + boxes.wcH),
      );
      if (distCorner <= 42) {
        mode = 'webcam-scale';
      } else if (
        px >= boxes.wcX &&
        px <= boxes.wcX + boxes.wcW &&
        py >= boxes.wcY &&
        py <= boxes.wcY + boxes.wcH
      ) {
        mode = 'webcam-move';
      }
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    dragOrigin.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startX: mode === 'gameplay-move' ? layout.gameplay.x : layout.webcam.x,
      startY: mode === 'gameplay-move' ? layout.gameplay.y : layout.webcam.y,
      startScale: layout.webcam.scale,
    };
    setDragTarget(mode);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragTarget || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dxNorm = (e.clientX - dragOrigin.current.clientX) / rect.width;
    const dyNorm = (e.clientY - dragOrigin.current.clientY) / rect.height;

    if (dragTarget === 'webcam-scale') {
      const nextScale = Math.max(
        0.1,
        Math.min(1.0, dragOrigin.current.startScale + dxNorm * 1.4),
      );
      onChange((prev) => ({
        ...prev,
        webcam: { ...prev.webcam, scale: Number(nextScale.toFixed(3)) },
      }));
      return;
    }

    let nx = Math.max(-0.5, Math.min(1.5, dragOrigin.current.startX + dxNorm));
    let ny = Math.max(-0.5, Math.min(1.5, dragOrigin.current.startY + dyNorm));

    if (snapEnabled) {
      const sx = snapNormalized(nx, [0.5]);
      const sy = snapNormalized(ny, [0.5, 0.2, 0.8]);
      nx = sx.value;
      ny = sy.value;
      snapGuidesRef.current = { x: sx.snappedTo, y: sy.snappedTo };
    } else {
      snapGuidesRef.current = { x: null, y: null };
    }

    onChange((prev) => {
      if (dragTarget === 'webcam-move') {
        return {
          ...prev,
          webcam: {
            ...prev.webcam,
            x: Number(nx.toFixed(4)),
            y: Number(ny.toFixed(4)),
          },
        };
      }
      return {
        ...prev,
        gameplay: {
          ...prev.gameplay,
          x: Number(nx.toFixed(4)),
          y: Number(ny.toFixed(4)),
        },
      };
    });
  };

  const endDrag = () => {
    snapGuidesRef.current = { x: null, y: null };
    if (dragTarget) {
      setLiveMsg(
        dragTarget === 'gameplay-move'
          ? 'Posição da gameplay atualizada'
          : 'Posição ou tamanho da webcam atualizado',
      );
      setDragTarget(null);
    }
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    const delta = e.deltaY < 0 ? 0.08 : -0.08;
    onChange((prev) => ({
      ...prev,
      gameplay: {
        ...prev.gameplay,
        zoom: Number(Math.max(0.4, Math.min(4.5, prev.gameplay.zoom + delta)).toFixed(2)),
      },
    }));
  };

  return (
    <div className="flex flex-col items-center gap-2 h-full min-h-0">
      <div className="w-full flex items-center justify-between text-xs text-zinc-400">
        <span className="font-medium text-zinc-200">
          2. Resultado Final (9:16 — 1080×1920)
        </span>
        <span>Arraste camadas · Scroll = Zoom</span>
      </div>

      <div className="relative flex-1 min-h-0 aspect-[9/16] max-h-full bg-black rounded-xl overflow-hidden border border-zinc-800 shadow-xl">
        <canvas
          ref={canvasRef}
          width={OUT_W}
          height={OUT_H}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onLostPointerCapture={endDrag}
          onWheel={onWheel}
          className={`drag-surface w-full h-full block ${
            dragTarget ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        />

        {showSafeZones && (
          <div className="pointer-events-none absolute inset-0 text-[10px] font-medium text-amber-200/90">
            <div className="absolute inset-x-0 top-0 h-[9.5%] bg-amber-500/15 border-b border-dashed border-amber-400/60 flex items-center justify-center">
              Zona Topo (Busca / Live)
            </div>
            <div className="absolute right-2 top-[42%] bottom-[19%] w-[15%] bg-amber-500/15 border border-dashed border-amber-400/60 rounded-lg flex items-center justify-center text-center p-1">
              Ícones Redes
            </div>
            <div className="absolute inset-x-0 bottom-0 h-[18%] bg-amber-500/15 border-t border-dashed border-amber-400/60 flex items-center justify-center">
              Legenda / Descrição / Música
            </div>
          </div>
        )}

        <div className="visually-hidden" aria-live="polite">
          {liveMsg}
        </div>
      </div>
    </div>
  );
}
