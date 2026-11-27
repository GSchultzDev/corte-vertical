import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Film,
  FolderPlus,
  Loader2,
  PlayCircle,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { ProjectItem } from '../types';

interface Props {
  items: ProjectItem[];
  activeId: string | null;
  onAddClick: () => void;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onQueueSingle: (id: string) => void;
  onQueueAll: () => void;
  onClearFinished: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function QueueSidebar({
  items,
  activeId,
  onAddClick,
  onSelect,
  onRemove,
  onQueueSingle,
  onQueueAll,
  onClearFinished,
}: Props) {
  const readyCount = items.filter((i) => i.status === 'editing' || i.status === 'error').length;
  const doneCount = items.filter((i) => i.status === 'done').length;

  return (
    <aside className="w-72 shrink-0 bg-zinc-900/90 border-r border-zinc-800 flex flex-col h-full">
      <div className="p-3 border-b border-zinc-800 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-1.5">
            <Film className="w-4 h-4 text-sky-400" />
            Fila de Vídeos ({items.length})
          </h2>
          {doneCount > 0 && (
            <button
              type="button"
              onClick={onClearFinished}
              className="text-[11px] text-zinc-400 hover:text-zinc-200 underline"
            >
              Limpar concluídos
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onAddClick}
          className="w-full py-2 px-3 rounded-lg bg-sky-500 hover:bg-sky-400 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition"
        >
          <FolderPlus className="w-4 h-4" />
          Importar Vídeos (ou Arraste)
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-4 text-xs text-zinc-500 border border-dashed border-zinc-800 rounded-lg">
            <p className="font-medium text-zinc-400 mb-1">Nenhum clipe na fila</p>
            <p>Solte arquivos .mp4, .mkv, .mov ou .webm aqui para editar em lote.</p>
          </div>
        ) : (
          items.map((item) => {
            const isActive = item.id === activeId;
            const over60 = item.meta.durationSec > 60.5;
            return (
              <div
                key={item.id}
                onClick={() => onSelect(item.id)}
                className={`group rounded-lg p-2.5 border transition cursor-pointer ${
                  isActive
                    ? 'bg-zinc-800/90 border-sky-500/70'
                    : 'bg-zinc-950/60 border-zinc-800/80 hover:border-zinc-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-medium text-zinc-100 truncate" title={item.meta.path}>
                    {item.meta.fileName}
                  </p>
                  {item.status !== 'rendering' && (
                    <button
                      type="button"
                      aria-label={`Remover ${item.meta.fileName}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemove(item.id);
                      }}
                      className="opacity-60 hover:opacity-100 text-zinc-400 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-400">
                  <span>
                    {item.meta.width}×{item.meta.height}
                  </span>
                  <span>·</span>
                  <span>{formatDuration(item.meta.durationSec)}</span>
                  {over60 && (
                    <span
                      title="Clipe maior que 60 segundos"
                      className="inline-flex items-center gap-0.5 text-amber-400 font-medium"
                    >
                      <AlertTriangle className="w-3 h-3" /> &gt;60s
                    </span>
                  )}
                </div>

                <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                  {item.status === 'editing' && (
                    <>
                      <span className="text-zinc-400">Aguardando edição</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onQueueSingle(item.id);
                        }}
                        className="px-2 py-0.5 rounded bg-zinc-700 hover:bg-sky-500 hover:text-zinc-950 text-zinc-200 font-medium transition"
                      >
                        Enfileirar
                      </button>
                    </>
                  )}
                  {item.status === 'queued' && (
                    <span className="inline-flex items-center gap-1 text-amber-300">
                      <Clock className="w-3.5 h-3.5" /> Pronto na fila
                    </span>
                  )}
                  {item.status === 'rendering' && (
                    <div className="w-full space-y-1">
                      <div className="flex justify-between text-sky-400 font-medium">
                        <span className="inline-flex items-center gap-1">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Renderizando
                        </span>
                        <span>{Math.round(item.progress)}%</span>
                      </div>
                      <progress
                        max={100}
                        value={item.progress}
                        className="w-full h-1.5 rounded overflow-hidden"
                      />
                    </div>
                  )}
                  {item.status === 'done' && (
                    <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Concluído
                    </span>
                  )}
                  {item.status === 'error' && (
                    <span
                      title={item.errorMsg}
                      className="inline-flex items-center gap-1 text-rose-400 truncate"
                    >
                      <XCircle className="w-3.5 h-3.5 shrink-0" />
                      {item.errorMsg || 'Erro no render'}
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="p-3 border-t border-zinc-800">
        <button
          type="button"
          disabled={readyCount === 0}
          onClick={onQueueAll}
          className="w-full py-2.5 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition"
        >
          <PlayCircle className="w-4 h-4" />
          Renderizar Todos ({readyCount})
        </button>
      </div>
    </aside>
  );
}
