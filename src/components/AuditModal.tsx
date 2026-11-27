import { useEffect, useId, useState } from 'react';
import { Copy, Check, ShieldCheck, X } from 'lucide-react';
import type { EncoderKind, ProjectItem } from '../types';

interface Props {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  activeItem: ProjectItem | null;
  commandPreview: string;
  ffmpegPath: string;
  ffprobePath: string;
  selectedEncoder: EncoderKind;
  items: ProjectItem[];
}

export function AuditModal({
  dialogRef,
  activeItem,
  commandPreview,
  ffmpegPath,
  ffprobePath,
  selectedEncoder,
  items,
}: Props) {
  const titleId = useId();
  const [copied, setCopied] = useState(false);

  // Fallback for browsers where <dialog closedby="any"> is not yet supported
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const handleClick = (event: MouseEvent) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    };
    dialog.addEventListener('click', handleClick);
    return () => dialog.removeEventListener('click', handleClick);
  }, [dialogRef]);

  const copyCommand = async () => {
    if (!commandPreview) return;
    await navigator.clipboard.writeText(commandPreview);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={titleId}
      className="w-full max-w-3xl rounded-xl bg-zinc-900 text-zinc-100 border border-zinc-700 shadow-2xl p-0 open:flex open:flex-col max-h-[85vh]"
    >
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800">
        <h1 id={titleId} className="text-sm font-semibold flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          Auditoria Transparente &amp; Comando FFmpeg
        </h1>
        <form method="dialog">
          <button
            type="submit"
            autoFocus
            aria-label="Fechar janela de auditoria"
            className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"
          >
            <X className="w-4 h-4" />
          </button>
        </form>
      </div>

      <div className="p-5 overflow-y-auto space-y-4 text-xs">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 bg-zinc-950 p-3 rounded-lg border border-zinc-800">
          <div>
            <span className="text-zinc-500 block">Modo de Rede</span>
            <span className="text-emerald-400 font-semibold">100% Offline (CSP Bloqueada)</span>
          </div>
          <div>
            <span className="text-zinc-500 block">Encoder Ativo</span>
            <span className="text-sky-400 font-mono">{selectedEncoder}</span>
          </div>
          <div className="truncate" title={ffmpegPath}>
            <span className="text-zinc-500 block">Binário FFmpeg</span>
            <span className="font-mono text-zinc-300">{ffmpegPath || 'Auto'}</span>
          </div>
          <div className="md:col-span-3 truncate" title={ffprobePath}>
            <span className="text-zinc-500">Binário FFprobe: </span>
            <span className="font-mono text-zinc-300">{ffprobePath || 'Auto'}</span>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-zinc-200">
              Comando FFmpeg Exato ({activeItem ? activeItem.meta.fileName : 'Nenhum vídeo selecionado'})
            </span>
            <button
              type="button"
              onClick={copyCommand}
              disabled={!commandPreview}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-200"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copiado!' : 'Copiar comando'}
            </button>
          </div>
          <pre className="p-3 rounded-lg bg-zinc-950 border border-zinc-800 font-mono text-[11px] text-sky-300 whitespace-pre-wrap break-all select-text">
            {commandPreview || 'Selecione um vídeo na fila para inspecionar os argumentos exatos passados ao processo ffmpeg.'}
          </pre>
          <p className="text-[11px] text-zinc-400">
            Nota de segurança: os argumentos acima são passados diretamente como array (<code>Command::args</code> no Rust), sem invocar <code>cmd.exe</code> ou <code>powershell</code>.
          </p>
        </div>

        <div className="space-y-1.5">
          <span className="font-semibold text-zinc-200 block">Histórico da Sessão</span>
          <div className="rounded-lg bg-zinc-950 border border-zinc-800 divide-y divide-zinc-800/80 max-h-44 overflow-y-auto">
            {items.length === 0 ? (
              <p className="p-3 text-zinc-500">Nenhum job registrado nesta sessão.</p>
            ) : (
              items.map((it) => (
                <div key={it.id} className="p-2.5 space-y-1">
                  <div className="flex justify-between">
                    <span className="font-medium text-zinc-200">{it.meta.fileName}</span>
                    <span className="uppercase font-mono text-[10px] text-zinc-400">{it.status}</span>
                  </div>
                  {it.outputPath && (
                    <p className="text-emerald-400 font-mono text-[11px] break-all select-text">
                      Saída: {it.outputPath}
                    </p>
                  )}
                  {it.errorMsg && (
                    <p className="text-rose-400 font-mono text-[11px] break-all select-text">
                      Erro: {it.errorMsg}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}
