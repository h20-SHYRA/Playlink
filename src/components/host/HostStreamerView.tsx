import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Film,
  Gamepad2,
  Maximize2,
  Minimize2,
  MonitorUp,
  Radio,
  StopCircle,
  Tv,
  Wifi,
} from 'lucide-react';
import type { ControllerCustomization, ControllerInputState } from '../../types/playlink';
import { useFullscreen } from '../../utils/useFullscreen';
import { ControllerView } from '../controller/ControllerView';

interface HostStreamerViewProps {
  initialCode?: string;
  savedLayouts: Record<string, ControllerCustomization>;
  onSaveLayout: (gameId: string, layout: ControllerCustomization) => void;
  onSwitchToTV?: () => void;
}

const DEFAULT_RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

type HostLayoutMode = 'both' | 'stream-only' | 'controller-only';

export const HostStreamerView: React.FC<HostStreamerViewProps> = ({
  initialCode = '',
  savedLayouts,
  onSaveLayout,
  onSwitchToTV,
}) => {
  const [pairingCode, setPairingCode] = useState(initialCode.replace(/\D/g, '').slice(0, 6));
  const [connectedCode, setConnectedCode] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [rtcState, setRtcState] = useState<string>('Aguardando pareamento com a TV');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [layoutMode, setLayoutMode] = useState<HostLayoutMode>('both');
  const [commandsForwarded, setCommandsForwarded] = useState(0);
  const [outboundStats, setOutboundStats] = useState<{ fps: number | null; bitrateKbps: number | null; rttMs: number | null }>({
    fps: null,
    bitrateKbps: null,
    rttMs: null,
  });
  const [lastControllerInput, setLastControllerInput] = useState<{
    slot: number;
    input: ControllerInputState;
  } | null>(null);

  const { isFullscreen, toggleFullscreen } = useFullscreen();

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const rtcConfigRef = useRef<RTCConfiguration>(DEFAULT_RTC_CONFIG);
  const streamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const localObjectUrlRef = useRef<string | null>(null);
  const prevBytesSentRef = useRef<{ bytes: number; ts: number } | null>(null);

  const supportsDisplayMedia =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');
  const supportsUserMedia =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');

  const closePeerConnection = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    pendingIceRef.current = [];
  }, []);

  const stopStream = useCallback(() => {
    closePeerConnection();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
    if (fileVideoRef.current) {
      fileVideoRef.current.pause();
      fileVideoRef.current.removeAttribute('src');
      fileVideoRef.current.load();
    }
    if (localObjectUrlRef.current) {
      URL.revokeObjectURL(localObjectUrlRef.current);
      localObjectUrlRef.current = null;
    }
    setStreaming(false);
    setSourceLabel('');
    setRtcState((prev) => (prev.startsWith('Conectado') ? prev : 'Transmissão encerrada'));

    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'host:stream_status', streaming: false }));
    }
  }, [closePeerConnection]);

  const sendWebRTCOffer = useCallback(
    async (media: MediaStream, activeLabel: string) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        setErrorMsg('Conecte-se primeiro à sessão da TV.');
        return;
      }

      closePeerConnection();
      const pc = new RTCPeerConnection(rtcConfigRef.current);
      pcRef.current = pc;

      media.getTracks().forEach((track) => {
        pc.addTrack(track, media);
      });

      pc.onicecandidate = (e) => {
        if (e.candidate && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'rtc:ice', payload: e.candidate }));
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setRtcState(`Transmitindo "${activeLabel}" ao vivo para Smart TV via WebRTC`);
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          setRtcState(`Conexão WebRTC: ${pc.connectionState} · Tentando restaurar...`);
          if (streamRef.current && ws.readyState === WebSocket.OPEN) {
            pc.restartIce();
          }
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      ws.send(JSON.stringify({ type: 'rtc:offer', payload: offer }));
      ws.send(JSON.stringify({ type: 'host:stream_status', streaming: true, sourceLabel: activeLabel }));
      setRtcState(`Negociando "${activeLabel}" com a TV...`);
    },
    [closePeerConnection],
  );

  // Load configurable STUN / TURN servers + poll real WebRTC outbound stats
  useEffect(() => {
    fetch('/api/rtc-config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.iceServers)) {
          rtcConfigRef.current = { iceServers: data.iceServers };
        }
      })
      .catch(() => {});

    const statsTimer = window.setInterval(async () => {
      const pc = pcRef.current;
      if (!pc || pc.connectionState !== 'connected') {
        setOutboundStats({ fps: null, bitrateKbps: null, rttMs: null });
        prevBytesSentRef.current = null;
        return;
      }
      try {
        const stats = await pc.getStats();
        let fps: number | null = null;
        let bitrateKbps: number | null = null;
        let rttMs: number | null = null;

        stats.forEach((report) => {
          if (report.type === 'outbound-rtp' && report.kind === 'video') {
            if (typeof report.framesPerSecond === 'number') {
              fps = Math.round(report.framesPerSecond);
            }
            if (typeof report.bytesSent === 'number') {
              const nowTs = report.timestamp || Date.now();
              if (prevBytesSentRef.current) {
                const dtSec = Math.max(0.2, (nowTs - prevBytesSentRef.current.ts) / 1000);
                bitrateKbps = Math.round(((report.bytesSent - prevBytesSentRef.current.bytes) * 8) / dtSec / 1000);
              }
              prevBytesSentRef.current = { bytes: report.bytesSent, ts: nowTs };
            }
          }
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            if (typeof report.currentRoundTripTime === 'number') {
              rttMs = Math.round(report.currentRoundTripTime * 1000);
            }
          }
        });
        setOutboundStats({ fps, bitrateKbps, rttMs });
      } catch {
        // ignore stats error
      }
    }, 1000);

    return () => clearInterval(statsTimer);
  }, []);

  const connectHostSocket = useCallback(
    async (code: string) => {
      const clean = code.replace(/\D/g, '').slice(0, 6);
      if (clean.length !== 6) {
        setErrorMsg('Informe o código de 6 dígitos exibido na Smart TV.');
        return;
      }
      setErrorMsg(null);

      try {
        const check = await fetch(`/api/sessions/validate/${clean}`, { cache: 'no-store' });
        if (!check.ok) {
          setWsConnected(false);
          setErrorMsg(
            'Sessão não encontrada ou expirada neste endereço. Verifique se a TV e este dispositivo estão na mesma URL pública.',
          );
          return;
        }
      } catch {
        // Proceed with WebSocket attempt if HTTP check fails transiently
      }

      if (wsRef.current) wsRef.current.close();

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'host:join', pairingCode: clean }));
      };

      ws.onmessage = async (evt) => {
        try {
          const msg = JSON.parse(evt.data as string);
          if (msg.type === 'error') {
            setErrorMsg(msg.message || 'Erro de pareamento.');
            setWsConnected(false);
            return;
          }
          if (msg.type === 'host:joined') {
            setWsConnected(true);
            setConnectedCode(clean);
            setRtcState('Conectado à TV · Pronto para transmitir vídeo e controlar');
            return;
          }
          if (msg.type === 'tv:request_offer') {
            if (streamRef.current) {
              await sendWebRTCOffer(streamRef.current, sourceLabel || 'Stream Ao Vivo');
            }
            return;
          }
          if (msg.type === 'tv:player_input') {
            setLastControllerInput({ slot: msg.slot, input: msg.input });
            setCommandsForwarded((c) => c + 1);
            return;
          }
          if (msg.type === 'rtc:answer' && pcRef.current && msg.payload) {
            await pcRef.current.setRemoteDescription(new RTCSessionDescription(msg.payload));
            for (const candidate of pendingIceRef.current) {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
            }
            pendingIceRef.current = [];
            setRtcState('Stream WebRTC ativo na Smart TV');
            return;
          }
          if (msg.type === 'rtc:ice' && msg.payload) {
            if (pcRef.current && pcRef.current.remoteDescription) {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(msg.payload)).catch(() => {});
            } else {
              pendingIceRef.current.push(msg.payload);
            }
          }
        } catch {
          // ignore signaling errors
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
      };
    },
    [sendWebRTCOffer, sourceLabel],
  );

  useEffect(() => {
    if (initialCode && initialCode.replace(/\D/g, '').length === 6) {
      connectHostSocket(initialCode);
    }
    return () => {
      stopStream();
      if (wsRef.current) wsRef.current.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const attachMediaAndBroadcast = async (media: MediaStream, label: string) => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
    }
    streamRef.current = media;
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = media;
    }
    media.getTracks().forEach((track) => {
      track.onended = () => stopStream();
    });
    setStreaming(true);
    setSourceLabel(label);
    await sendWebRTCOffer(media, label);
  };

  const startScreenCapture = async () => {
    if (!wsConnected) {
      setErrorMsg('Conecte-se primeiro à sessão da TV.');
      return;
    }
    if (!supportsDisplayMedia) {
      setErrorMsg(
        'Este navegador móvel não suporta captura de tela de outros apps via Web. Use "Câmera do Celular" ou "Vídeo Local" abaixo, ou abra o Host no PC para capturar a janela do jogo.',
      );
      return;
    }
    try {
      setErrorMsg(null);
      const media = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 60 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: true,
      });
      await attachMediaAndBroadcast(media, 'Tela / Janela do Jogo');
    } catch {
      setErrorMsg('Captura de janela cancelada ou bloqueada pelo navegador.');
    }
  };

  const startCameraCapture = async () => {
    if (!wsConnected) {
      setErrorMsg('Conecte-se primeiro à sessão da TV.');
      return;
    }
    if (!supportsUserMedia) {
      setErrorMsg('Câmera não disponível neste navegador.');
      return;
    }
    try {
      setErrorMsg(null);
      let media: MediaStream;
      try {
        media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: true,
        });
      } catch {
        media = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      await attachMediaAndBroadcast(media, 'Câmera Ao Vivo');
    } catch {
      setErrorMsg('Permissão de câmera/microfone negada ou indisponível.');
    }
  };

  const handleVideoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!wsConnected) {
      setErrorMsg('Conecte-se primeiro à sessão da TV.');
      return;
    }

    try {
      setErrorMsg(null);
      const v = fileVideoRef.current;
      if (!v) return;
      if (localObjectUrlRef.current) URL.revokeObjectURL(localObjectUrlRef.current);
      const url = URL.createObjectURL(file);
      localObjectUrlRef.current = url;
      v.src = url;
      v.loop = true;
      v.muted = true;
      await v.play();

      const captureFn =
        (v as HTMLVideoElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream })
          .captureStream ||
        (v as HTMLVideoElement & { mozCaptureStream?: () => MediaStream }).mozCaptureStream;

      if (typeof captureFn !== 'function') {
        setErrorMsg('Este navegador não suporta stream direto de arquivo de vídeo via WebRTC.');
        return;
      }

      const media = captureFn.call(v);
      await attachMediaAndBroadcast(media, file.name.slice(0, 24));
    } catch {
      setErrorMsg('Não foi possível iniciar o stream deste arquivo de vídeo.');
    }
  };

  const activeButtons = lastControllerInput
    ? Object.entries(lastControllerInput.input.buttons)
        .filter(([, v]) => v)
        .map(([k]) => k.toUpperCase())
    : [];

  return (
    <div className="min-h-screen bg-[#070A10] text-slate-100 p-4 sm:p-6 flex flex-col gap-5">
      {/* Hidden video element for file-to-WebRTC captureStream */}
      <video ref={fileVideoRef} className="hidden" playsInline loop muted />
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*"
        onChange={handleVideoFileSelected}
        className="hidden"
      />

      {/* TOP BAR */}
      <div className="max-w-7xl w-full mx-auto bg-[#0D1322] border border-white/10 rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-lg font-bold text-white">
            <span>PLAYLINK Host + Controle</span>
            {wsConnected && (
              <span className="text-xs font-mono-tabular text-emerald-400 flex items-center gap-1 font-medium">
                <Wifi className="w-3.5 h-3.5" />
                TV {connectedCode}
              </span>
            )}
          </div>
          <div className="text-xs text-slate-400">
            Transmita o jogo para a Smart TV via WebRTC e use este mesmo dispositivo como controle sem fio.
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-950 border border-white/10 rounded-xl">
            <button
              onClick={() => setLayoutMode('both')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                layoutMode === 'both' ? 'bg-sky-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
              }`}
            >
              Transmissão + Controle
            </button>
            <button
              onClick={() => setLayoutMode('stream-only')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                layoutMode === 'stream-only'
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Somente Transmissor
            </button>
            <button
              onClick={() => setLayoutMode('controller-only')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                layoutMode === 'controller-only'
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Somente Controle
            </button>
          </div>

          <button
            onClick={() => toggleFullscreen()}
            className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white flex items-center gap-1.5"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4 text-sky-400" /> : <Maximize2 className="w-4 h-4 text-sky-400" />}
            {isFullscreen ? 'Sair' : 'Tela Cheia'}
          </button>

          {onSwitchToTV && (
            <button
              onClick={onSwitchToTV}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white flex items-center gap-1.5"
            >
              <Tv className="w-4 h-4 text-sky-400" />
              Voltar para TV
            </button>
          )}
        </div>
      </div>

      {/* TRANSMITTER PANEL (shown in 'both' or 'stream-only') */}
      {layoutMode !== 'controller-only' && (
        <div className="max-w-7xl w-full mx-auto bg-[#0D1322] border border-white/10 rounded-2xl p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Código da Sessão na TV</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={pairingCode}
                  onChange={(e) => setPairingCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-950 border border-white/10 font-mono-tabular text-lg font-bold tracking-widest text-sky-400"
                />
                <button
                  onClick={() => connectHostSocket(pairingCode)}
                  className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs"
                >
                  {wsConnected ? 'Reconectar' : 'Parear'}
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-200 leading-relaxed">
                {errorMsg}
              </div>
            )}

            <div className="rounded-xl bg-[#070B14] border border-white/10 p-3.5 space-y-1.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-white">
                <Radio className={`w-4 h-4 ${wsConnected ? 'text-emerald-400' : 'text-slate-500'}`} />
                <span>Status da Transmissão WebRTC</span>
              </div>
              <div className="text-slate-400">{rtcState}</div>
            </div>

            {!streaming ? (
              <div className="space-y-2">
                <button
                  onClick={startScreenCapture}
                  disabled={!wsConnected || !supportsDisplayMedia}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
                >
                  <MonitorUp className="w-4 h-4" />
                  {supportsDisplayMedia
                    ? 'Capturar Tela / Janela do Jogo (PC)'
                    : 'Captura de Tela Indisponível no Navegador Móvel'}
                </button>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    onClick={startCameraCapture}
                    disabled={!wsConnected || !supportsUserMedia}
                    className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Camera className="w-4 h-4 text-sky-400" />
                    Câmera Ao Vivo
                  </button>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    disabled={!wsConnected}
                    className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Film className="w-4 h-4 text-sky-400" />
                    Vídeo / Replay Local
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={stopStream}
                className="w-full py-3 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-bold text-xs flex items-center justify-center gap-2 transition-colors"
              >
                <StopCircle className="w-4 h-4" />
                Encerrar Transmissão ({sourceLabel})
              </button>
            )}
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
            <div className="md:col-span-8 bg-[#070B14] border border-white/10 rounded-xl overflow-hidden flex flex-col">
              <div className="px-4 py-2 border-b border-white/10 text-xs text-slate-400 flex items-center justify-between">
                <span>Prévia do Vídeo Enviado à Smart TV</span>
                {streaming && <span className="text-emerald-400 font-semibold">Ao Vivo</span>}
              </div>
              <video
                ref={previewVideoRef}
                autoPlay
                muted
                playsInline
                className="w-full aspect-video bg-black object-contain"
              />
            </div>

            <div className="md:col-span-4 bg-[#070B14] border border-white/10 rounded-xl p-4 flex flex-col justify-between text-xs space-y-3">
              <div>
                <div className="flex items-center gap-2 font-semibold text-white mb-2">
                  <Gamepad2 className="w-4 h-4 text-sky-400" />
                  <span>Telemetria Recebida</span>
                </div>
                {lastControllerInput ? (
                  <div className="font-mono-tabular text-slate-300 space-y-1">
                    <div>
                      Slot P{lastControllerInput.slot} · Comandos: {commandsForwarded}
                    </div>
                    <div>
                      Esq: ({lastControllerInput.input.leftStick.x.toFixed(2)},{' '}
                      {lastControllerInput.input.leftStick.y.toFixed(2)})
                    </div>
                    <div>Botões: {activeButtons.length > 0 ? activeButtons.join(', ') : 'Nenhum'}</div>
                  </div>
                ) : (
                  <div className="text-slate-500 leading-relaxed">
                    Use o controle virtual abaixo ou outro smartphone para enviar comandos à TV.
                  </div>
                )}
                {streaming && (
                  <div className="mt-3 pt-2.5 border-t border-white/10 font-mono-tabular text-[11px] text-slate-300 space-y-1">
                    <div>FPS: {outboundStats.fps !== null ? outboundStats.fps : '—'}</div>
                    <div>Bitrate: {outboundStats.bitrateKbps !== null ? `${outboundStats.bitrateKbps} kbps` : '—'}</div>
                    <div>RTT: {outboundStats.rttMs !== null ? `${outboundStats.rttMs} ms` : '—'}</div>
                  </div>
                )}
              </div>
              <div className="text-[11px] text-slate-500 border-t border-white/10 pt-2">
                {supportsDisplayMedia
                  ? 'PC detectado: captura de janela do jogo habilitada.'
                  : 'Dispositivo móvel: controle integrado ativo + câmera/vídeo WebRTC disponíveis.'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* INTEGRATED VIRTUAL GAMEPAD (shown in 'both' or 'controller-only') */}
      {layoutMode !== 'stream-only' && (
        <div className="max-w-7xl w-full mx-auto flex-1 flex flex-col">
          <ControllerView
            embedded
            initialCode={connectedCode || pairingCode}
            savedLayouts={savedLayouts}
            onSaveLayout={onSaveLayout}
          />
        </div>
      )}
    </div>
  );
};
