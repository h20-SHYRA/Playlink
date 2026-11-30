import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { ConnectedPlayer, QRGenerationState } from '../../types/playlink';
import { isValidPlaylinkQRUrl, QRCodeSVG } from '../common/QRCodeSVG';

interface PairingModalProps {
  open: boolean;
  pairingCode: string;
  expiresAt: number;
  tvName: string;
  sessionState: QRGenerationState;
  sessionError: string | null;
  publicOrigin: string;
  isPrivateOrigin: boolean;
  players: ConnectedPlayer[];
  onClose: () => void;
  onRenewCode: () => void;
  onEnsureSession: () => void;
  onSavePublicBaseUrl: (url: string) => Promise<void>;
  onKickPlayer: (playerId: string) => void;
  onOpenLocalController: () => void;
}

const STATE_LABELS: Record<QRGenerationState, string> = {
  'creating-session': 'Criando sessão...',
  'session-created': 'Sessão criada',
  'generating-qr': 'Gerando QR Code...',
  'qr-ready': 'QR Code disponível',
  error: 'Falha na geração',
  expired: 'Sessão expirada',
};

export const PairingModal: React.FC<PairingModalProps> = ({
  open,
  pairingCode,
  expiresAt,
  tvName,
  sessionState,
  sessionError,
  publicOrigin,
  isPrivateOrigin,
  players,
  onClose,
  onRenewCode,
  onEnsureSession,
  onSavePublicBaseUrl,
  onKickPlayer,
  onOpenLocalController,
}) => {
  const [copied, setCopied] = useState(false);
  const [customOriginInput, setCustomOriginInput] = useState(publicOrigin || '');
  const [qrRenderState, setQrRenderState] = useState<'generating' | 'ready' | 'error'>('generating');
  const [savedOriginConfirm, setSavedOriginConfirm] = useState(false);

  useEffect(() => {
    if (publicOrigin) {
      setCustomOriginInput(publicOrigin);
    }
  }, [publicOrigin]);

  useEffect(() => {
    if (!open) return;
    if (!pairingCode && sessionState !== 'creating-session') {
      onEnsureSession();
    }
  }, [open, pairingCode, sessionState, onEnsureSession]);

  const now = Date.now();
  const isSessionExpired = sessionState === 'expired' || (Boolean(pairingCode) && expiresAt <= now);

  const normalizedOrigin = useMemo(() => {
    const candidate = (customOriginInput || publicOrigin || (typeof window !== 'undefined' ? window.location.origin : '')).trim();
    try {
      const u = new URL(candidate);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u.origin;
      }
    } catch {
      return '';
    }
    return '';
  }, [customOriginInput, publicOrigin]);

  const hasValidSession =
    /^\d{6}$/.test(pairingCode) &&
    !isSessionExpired &&
    sessionState !== 'creating-session' &&
    sessionState !== 'error';

  const controllerUrl =
    hasValidSession && normalizedOrigin
      ? `${normalizedOrigin}/?mode=controller&session=${pairingCode}`
      : '';

  const urlIsValid = isValidPlaylinkQRUrl(controllerUrl);

  const effectiveState: QRGenerationState = useMemo(() => {
    if (isSessionExpired) return 'expired';
    if (sessionState === 'creating-session') return 'creating-session';
    if (sessionState === 'error' || (hasValidSession && !urlIsValid)) return 'error';
    if (!hasValidSession) return 'creating-session';
    if (qrRenderState === 'error') return 'error';
    if (qrRenderState === 'generating') return 'generating-qr';
    return 'qr-ready';
  }, [hasValidSession, isSessionExpired, qrRenderState, sessionState, urlIsValid]);

  if (!open) return null;

  const formattedCode = hasValidSession ? `${pairingCode.slice(0, 3)} ${pairingCode.slice(3)}` : '--- ---';
  const remainingMins = hasValidSession ? Math.max(1, Math.round((expiresAt - Date.now()) / 60000)) : 0;
  const activeCount = players.filter((p) => p.connected).length;

  const handleCopy = () => {
    if (!controllerUrl || effectiveState !== 'qr-ready') return;
    navigator.clipboard?.writeText(controllerUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
      <div className="w-full max-w-4xl bg-[#0B101D] border border-white/15 rounded-2xl overflow-hidden shadow-2xl my-auto">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-white">Conectar Smartphones · {tvName}</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Escaneie o QR Code no celular para abrir o controle virtual e parear automaticamente.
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
            <div className="w-full flex items-center justify-between text-xs mb-3">
              <span className="text-slate-400">Estado do Pareamento</span>
              <span
                className={`font-medium flex items-center gap-1.5 ${
                  effectiveState === 'qr-ready'
                    ? 'text-emerald-400'
                    : effectiveState === 'error' || effectiveState === 'expired'
                      ? 'text-rose-400'
                      : 'text-sky-400'
                }`}
              >
                {effectiveState === 'qr-ready' ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : effectiveState === 'creating-session' || effectiveState === 'generating-qr' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5" />
                )}
                {STATE_LABELS[effectiveState]}
              </span>
            </div>

            {effectiveState === 'creating-session' ? (
              <div className="w-[208px] h-[208px] rounded-xl bg-slate-900 border border-white/10 flex flex-col items-center justify-center gap-2 text-xs text-slate-300 mb-4 p-4 text-center">
                <Loader2 className="w-6 h-6 text-sky-400 animate-spin" />
                <span>Confirmando sessão no servidor...</span>
              </div>
            ) : effectiveState === 'expired' ? (
              <div className="w-[208px] h-[208px] rounded-xl bg-rose-950/30 border border-rose-500/30 flex flex-col items-center justify-center gap-3 text-xs text-rose-200 mb-4 p-4 text-center">
                <AlertTriangle className="w-6 h-6 text-rose-400" />
                <span>Sessão expirada. Gere um novo código para continuar.</span>
                <button
                  onClick={onRenewCode}
                  className="px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs"
                >
                  Gerar Nova Sessão
                </button>
              </div>
            ) : effectiveState === 'error' && !urlIsValid ? (
              <div className="w-[208px] h-[208px] rounded-xl bg-rose-950/30 border border-rose-500/30 flex flex-col items-center justify-center gap-3 text-xs text-rose-200 mb-4 p-4 text-center">
                <AlertTriangle className="w-6 h-6 text-rose-400" />
                <span>{sessionError || 'Endereço inválido ou sessão indisponível.'}</span>
                <button
                  onClick={onEnsureSession}
                  className="px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs"
                >
                  Tentar Novamente
                </button>
              </div>
            ) : (
              <QRCodeSVG
                value={controllerUrl}
                size={208}
                className="mb-4"
                onStatusChange={setQrRenderState}
              />
            )}

            <div className="text-xs text-slate-400 mb-1">Código da Sessão</div>
            <div className="text-3xl font-bold font-mono-tabular tracking-[0.2em] text-sky-400 mb-1.5">
              {formattedCode}
            </div>
            <div className="text-[11px] text-slate-500 mb-3 font-mono-tabular">
              {hasValidSession ? `Sessão ativa · expira em ${remainingMins} min` : 'Sem sessão ativa'}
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
                  disabled={effectiveState !== 'qr-ready'}
                  className="flex-1 py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-white/10 text-xs font-medium text-slate-200 flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copied ? 'Link Copiado' : 'Copiar Link'}
                </button>
                <button
                  onClick={hasValidSession ? onRenewCode : onEnsureSession}
                  className="py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-white/10 text-xs font-medium text-slate-200 flex items-center justify-center gap-1.5 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {hasValidSession ? 'Novo Código' : 'Tentar Novamente'}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <a
                  href={controllerUrl || '#'}
                  target="_blank"
                  rel="noreferrer"
                  aria-disabled={effectiveState !== 'qr-ready'}
                  onClick={(e) => {
                    if (effectiveState !== 'qr-ready') e.preventDefault();
                  }}
                  className={`py-2.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors text-center ${
                    effectiveState === 'qr-ready'
                      ? 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                      : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                  }`}
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  Abrir em Nova Aba
                </a>
                <button
                  onClick={onOpenLocalController}
                  disabled={!hasValidSession}
                  className="py-2.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Smartphone className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                  Usar Nesta Tela
                </button>
              </div>
            </div>
          </div>

          {/* Connected Players 1..4 + Public URL Settings */}
          <div className="md:col-span-7 space-y-4">
            {isPrivateOrigin && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-4 space-y-2 text-xs text-amber-200 leading-relaxed">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <strong>Origem local/privada detectada ({normalizedOrigin || 'indefinida'}):</strong> se este endereço exigir autenticação de desenvolvedor ou apontar para localhost, um smartphone externo não conseguirá alcançar o servidor. Configure abaixo a URL pública HTTPS da implantação ou acesse a TV diretamente pelo domínio público antes de escanear.
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Controles Conectados (Até 4 Jogadores)</h3>
              <span className="text-xs font-mono-tabular text-slate-400">
                {activeCount} conectado(s) · {players.length} / 4 slots
              </span>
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
                        player.connected ? (
                          <span className="text-[11px] font-mono-tabular text-emerald-400 flex items-center gap-1">
                            <Wifi className="w-3 h-3" />
                            Ativo · {player.latencyMs}ms
                          </span>
                        ) : (
                          <span className="text-[11px] font-mono-tabular text-amber-400 flex items-center gap-1">
                            <WifiOff className="w-3 h-3" />
                            Desconectado
                          </span>
                        )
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

            <div className="rounded-xl bg-[#070B14] border border-white/10 p-4 space-y-2.5">
              <label className="block text-[11px] font-medium text-slate-400">
                Domínio Público da Aplicação (validado no QR Code · HTTPS em produção)
              </label>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={customOriginInput}
                  onChange={(e) => setCustomOriginInput(e.target.value)}
                  placeholder="https://seu-dominio-playlink.com"
                  className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-white/10 text-xs font-mono-tabular text-slate-200 focus:outline-none focus:border-sky-400"
                />
                <button
                  onClick={async () => {
                    await onSavePublicBaseUrl(customOriginInput.trim());
                    setSavedOriginConfirm(true);
                    setTimeout(() => setSavedOriginConfirm(false), 1800);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white flex items-center gap-1.5 shrink-0"
                >
                  <Check className="w-3.5 h-3.5 text-sky-400" />
                  {savedOriginConfirm ? 'Salvo' : 'Aplicar URL'}
                </button>
              </div>
              {!normalizedOrigin && (
                <div className="text-[11px] text-rose-400">
                  Informe uma URL válida começando com https:// ou http://.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
