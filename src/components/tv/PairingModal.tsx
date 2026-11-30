import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  ExternalLink,
  RefreshCw,
  Smartphone,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import type { ConnectedPlayer } from '../../types/playlink';
import { QRCodeSVG } from '../common/QRCodeSVG';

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
  const [copied, setCopied] = useState(false);
  const [customOrigin, setCustomOrigin] = useState(() =>
    typeof window !== 'undefined' ? window.location.origin : '',
  );

  useEffect(() => {
    if (!open) return;
    if (!pairingCode) {
      onEnsureSession();
    }
  }, [open, pairingCode, onEnsureSession]);

  if (!open) return null;

  const activeOrigin = (customOrigin || (typeof window !== 'undefined' ? window.location.origin : '')).replace(
    /\/+$/,
    '',
  );
  const isPrivateDevPreview =
    typeof window !== 'undefined' && window.location.hostname.startsWith('ais-dev-');
  const sharedPublicOrigin =
    typeof window !== 'undefined'
      ? window.location.origin.replace('https://ais-dev-', 'https://ais-pre-')
      : '';

  const controllerUrl =
    pairingCode && activeOrigin ? `${activeOrigin}/?mode=controller&session=${pairingCode}` : '';

  const formattedCode = pairingCode ? `${pairingCode.slice(0, 3)} ${pairingCode.slice(3)}` : '--- ---';
  const remainingMins = Math.max(1, Math.round((expiresAt - Date.now()) / 60000));

  const handleCopy = () => {
    if (!controllerUrl) return;
    navigator.clipboard?.writeText(controllerUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
      <div className="w-full max-w-4xl bg-[#0B101D] border border-white/15 rounded-2xl overflow-hidden shadow-2xl my-auto">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-white">Conectar Smartphones como Controles</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Escaneie o QR Code com o celular ou digite o código numérico no navegador.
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

        <div className="p-6 grid grid-cols-1 md:grid-cols-12 gap-7 items-start">
          {/* QR & Pairing Code */}
          <div className="md:col-span-5 flex flex-col items-center bg-[#070B14] border border-white/10 rounded-2xl p-5">
            <QRCodeSVG value={controllerUrl} size={208} className="mb-4" />

            <div className="text-xs text-slate-400 mb-1">Código Numérico Alternativo</div>
            <div className="text-3xl font-bold font-mono-tabular tracking-[0.2em] text-sky-400 mb-1.5">
              {formattedCode}
            </div>
            <div className="text-[11px] text-slate-500 mb-3 font-mono-tabular">
              Sessão válida por {remainingMins} min
            </div>

            {controllerUrl && (
              <div className="w-full mb-3 rounded-lg bg-slate-950 border border-white/10 px-3 py-2 text-[11px] font-mono-tabular text-slate-400 break-all text-center">
                {controllerUrl}
              </div>
            )}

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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <a
                  href={controllerUrl || '#'}
                  target="_blank"
                  rel="noreferrer"
                  className="py-2.5 px-3 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors text-center"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  Abrir em Nova Aba
                </a>
                <button
                  onClick={onOpenLocalController}
                  disabled={!pairingCode}
                  className="py-2.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Smartphone className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                  Usar Nesta Tela
                </button>
              </div>
            </div>
          </div>

          {/* Connected Players 1..4 + Cross-device instructions */}
          <div className="md:col-span-7 space-y-4">
            {isPrivateDevPreview && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-4 space-y-2.5">
                <div className="flex items-start gap-2.5 text-xs text-amber-200">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="leading-relaxed">
                    <strong>Atenção ao escanear no celular:</strong> você está visualizando a TV no link privado de desenvolvimento (<code className="text-amber-300">ais-dev</code>), que exige login da conta Google no celular. Para conectar um smartphone externo via QR Code sem bloqueio de login, abra a TV no link público compartilhado (<code className="text-amber-300">ais-pre</code>):
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  <a
                    href={sharedPublicOrigin}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Abrir TV no Link Público (QR Code Liberado)
                  </a>
                </div>
              </div>
            )}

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

            <div className="rounded-xl bg-[#070B14] border border-white/10 p-4 space-y-2">
              <label className="block text-[11px] font-medium text-slate-400">
                Endereço Base do QR Code (ajuste se estiver usando IP da rede local, ex: http://192.168.0.10:3000)
              </label>
              <input
                type="text"
                value={customOrigin}
                onChange={(e) => setCustomOrigin(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-white/10 text-xs font-mono-tabular text-slate-200 focus:outline-none focus:border-sky-400"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
