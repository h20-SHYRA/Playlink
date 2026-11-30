import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, ExternalLink, RefreshCw, Smartphone, Trash2, Wifi, X } from 'lucide-react';
import type { ConnectedPlayer } from '../../types/playlink';

interface PairingModalProps {
  open: boolean;
  pairingCode: string;
  expiresAt: number;
  players: ConnectedPlayer[];
  onClose: () => void;
  onRenewCode: () => void;
  onEnsureSession: () => void;
  onKickPlayer: (playerId: string) => void;
  onOpenLocalController: () => void;
}

export const PairingModal: React.FC<PairingModalProps> = ({
  open,
  pairingCode,
  expiresAt,
  players,
  onClose,
  onRenewCode,
  onEnsureSession,
  onKickPlayer,
  onOpenLocalController,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const controllerUrl = pairingCode && origin ? `${origin}/?mode=controller&session=${pairingCode}` : '';
  const serverQrUrl =
    pairingCode.length === 6 && origin
      ? `/api/qr?code=${encodeURIComponent(pairingCode)}&origin=${encodeURIComponent(origin)}`
      : '';

  useEffect(() => {
    if (!open) return;
    if (!pairingCode) {
      onEnsureSession();
      return;
    }
    if (!controllerUrl) return;
    let cancelled = false;

    const qrLib = (QRCode as unknown as { toDataURL?: typeof QRCode.toDataURL; default?: { toDataURL?: typeof QRCode.toDataURL } });
    const toDataURL = qrLib.toDataURL || qrLib.default?.toDataURL;

    if (typeof toDataURL === 'function') {
      toDataURL(controllerUrl, {
        width: 240,
        margin: 2,
        color: { dark: '#070A10', light: '#FFFFFF' },
      })
        .then((url) => {
          if (!cancelled) setQrDataUrl(url);
        })
        .catch(() => {
          if (!cancelled) setQrDataUrl('');
        });
    } else {
      setQrDataUrl('');
    }

    return () => {
      cancelled = true;
    };
  }, [open, pairingCode, controllerUrl, onEnsureSession]);

  if (!open) return null;

  const formattedCode = pairingCode ? `${pairingCode.slice(0, 3)} ${pairingCode.slice(3)}` : '--- ---';
  const remainingMins = Math.max(1, Math.round((expiresAt - Date.now()) / 60000));
  const qrImageSrc = qrDataUrl || serverQrUrl;

  const handleCopy = () => {
    if (!controllerUrl) return;
    navigator.clipboard?.writeText(controllerUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6">
      <div className="w-full max-w-4xl bg-[#0B101D] border border-white/15 rounded-2xl overflow-hidden shadow-2xl">
        <div className="px-7 py-5 border-b border-white/10 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-white">Conectar Smartphones como Controles</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Escaneie o QR Code com a câmera do celular ou digite o código numérico no navegador.
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Fechar"
            className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-7 grid grid-cols-1 md:grid-cols-12 gap-8 items-start">
          {/* QR & Pairing Code */}
          <div className="md:col-span-5 flex flex-col items-center bg-[#070B14] border border-white/10 rounded-2xl p-6">
            <div className="w-52 h-52 rounded-xl bg-white p-2.5 flex items-center justify-center mb-4">
              {qrImageSrc ? (
                <img
                  src={qrImageSrc}
                  alt="QR Code PLAYLINK"
                  onError={() => {
                    if (qrDataUrl && serverQrUrl) setQrDataUrl('');
                  }}
                  className="w-full h-full object-contain"
                />
              ) : (
                <button
                  onClick={onEnsureSession}
                  className="text-xs text-slate-700 font-medium underline"
                >
                  Gerar sessão e QR Code
                </button>
              )}
            </div>

            <div className="text-xs text-slate-400 mb-1">Código Numérico Alternativo</div>
            <div className="text-3xl font-bold font-mono-tabular tracking-[0.2em] text-sky-400 mb-2">
              {formattedCode}
            </div>
            <div className="text-[11px] text-slate-500 mb-4 font-mono-tabular">
              Sessão válida por {remainingMins} min
            </div>

            <div className="w-full flex flex-col gap-2">
              <div className="flex gap-2">
                <button
                  onClick={handleCopy}
                  disabled={!controllerUrl}
                  className="flex-1 py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-white/10 text-xs font-medium text-slate-200 flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copied ? 'Link Copiado' : 'Copiar Link'}
                </button>
                <button
                  onClick={pairingCode ? onRenewCode : onEnsureSession}
                  className="py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-white/10 text-xs font-medium text-slate-200 flex items-center justify-center gap-1.5 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Novo Código
                </button>
              </div>
              <button
                onClick={onOpenLocalController}
                disabled={!pairingCode}
                className="w-full py-2.5 px-4 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Abrir Controle Neste Dispositivo
              </button>
            </div>
          </div>

          {/* Connected Players 1..4 */}
          <div className="md:col-span-7 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Controles Conectados (Até 4 Jogadores)</h3>
              <span className="text-xs font-mono-tabular text-slate-400">{players.length} / 4 ativos</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {([1, 2, 3, 4] as const).map((slot) => {
                const player = players.find((p) => p.slot === slot);
                const slotColors: Record<number, string> = {
                  1: '#00D4FF',
                  2: '#FF4D6D',
                  3: '#10B981',
                  4: '#F59E0B',
                };
                const color = slotColors[slot];

                return (
                  <div
                    key={slot}
                    className={`rounded-xl border p-4 transition-colors ${
                      player ? 'bg-slate-900/90 border-white/15' : 'bg-[#070B14] border-white/5 opacity-60'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold font-mono-tabular" style={{ color }}>
                        Jogador {slot}
                      </span>
                      {player ? (
                        <span className="text-[11px] font-mono-tabular text-emerald-400 flex items-center gap-1">
                          <Wifi className="w-3 h-3" />
                          {player.connected ? `${player.latencyMs}ms` : 'Reconectando'}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-500">Vago</span>
                      )}
                    </div>

                    {player ? (
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white truncate">{player.name}</div>
                          <div className="text-xs text-slate-400 flex items-center gap-1 mt-0.5">
                            <Smartphone className="w-3 h-3" />
                            <span className="truncate">{player.deviceLabel}</span>
                          </div>
                        </div>
                        <button
                          onClick={() => onKickPlayer(player.playerId)}
                          aria-label={`Desconectar Jogador ${slot}`}
                          className="p-2 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="text-xs text-slate-500">Escaneie o QR Code para entrar no Slot {slot}</div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="rounded-xl bg-[#070B14] border border-white/10 p-4 text-xs text-slate-400 leading-relaxed">
              Cada smartphone conectado assume automaticamente sua cor, número de jogador e perfil de controle específico do jogo em execução na Smart TV.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
