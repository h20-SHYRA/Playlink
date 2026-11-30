import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Gamepad2, MonitorUp, Radio, StopCircle, Tv } from 'lucide-react';
import type { ControllerInputState } from '../../types/playlink';

interface HostStreamerViewProps {
  initialCode?: string;
  onSwitchToTV?: () => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export const HostStreamerView: React.FC<HostStreamerViewProps> = ({ initialCode = '', onSwitchToTV }) => {
  const [pairingCode, setPairingCode] = useState(initialCode.replace(/\D/g, '').slice(0, 6));
  const [wsConnected, setWsConnected] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [rtcState, setRtcState] = useState<string>('Aguardando captura');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastControllerInput, setLastControllerInput] = useState<{
    slot: number;
    input: ControllerInputState;
  } | null>(null);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopStream = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
    setStreaming(false);
    setRtcState('Transmissão encerrada');
  }, []);

  const connectHostSocket = useCallback(
    (code: string) => {
      const clean = code.replace(/\D/g, '').slice(0, 6);
      if (clean.length !== 6) {
        setErrorMsg('Informe o código de 6 dígitos exibido na Smart TV.');
        return;
      }
      setErrorMsg(null);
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
            setRtcState('Conectado à TV · Pronto para capturar janela do jogo');
            return;
          }
          if (msg.type === 'tv:player_input') {
            setLastControllerInput({ slot: msg.slot, input: msg.input });
            return;
          }
          if (msg.type === 'rtc:answer' && pcRef.current && msg.payload) {
            await pcRef.current.setRemoteDescription(new RTCSessionDescription(msg.payload));
            setRtcState('Stream WebRTC ativo na Smart TV');
            return;
          }
          if (msg.type === 'rtc:ice' && pcRef.current && msg.payload) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(msg.payload));
          }
        } catch {
          // ignore signaling errors
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
      };
    },
    [],
  );

  useEffect(() => {
    if (initialCode && initialCode.replace(/\D/g, '').length === 6) {
      connectHostSocket(initialCode);
    }
    return () => {
      stopStream();
      if (wsRef.current) wsRef.current.close();
    };
  }, [initialCode, connectHostSocket, stopStream]);

  const startCaptureAndBroadcast = async () => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setErrorMsg('Conecte-se primeiro à sessão da TV.');
      return;
    }

    try {
      setErrorMsg(null);
      const media = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 60 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: true,
      });

      stopStream();
      streamRef.current = media;
      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = media;
      }

      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcRef.current = pc;

      media.getTracks().forEach((track) => {
        pc.addTrack(track, media);
        track.onended = () => stopStream();
      });

      pc.onicecandidate = (e) => {
        if (e.candidate && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'rtc:ice', payload: e.candidate }));
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setRtcState('Transmitindo ao vivo para Smart TV via WebRTC');
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          setRtcState(`Conexão WebRTC: ${pc.connectionState}`);
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      ws.send(JSON.stringify({ type: 'rtc:offer', payload: offer }));

      setStreaming(true);
      setRtcState('Negociando stream WebRTC com a TV...');
    } catch {
      setErrorMsg('Captura cancelada ou não suportada neste navegador.');
    }
  };

  const activeButtons = lastControllerInput
    ? Object.entries(lastControllerInput.input.buttons)
        .filter(([, v]) => v)
        .map(([k]) => k.toUpperCase())
    : [];

  return (
    <div className="min-h-screen bg-[#070A10] text-slate-100 p-6 flex flex-col items-center justify-center">
      <div className="w-full max-w-4xl bg-[#0D1322] border border-white/10 rounded-2xl overflow-hidden shadow-2xl">
        <div className="px-6 py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-lg font-bold text-white">PLAYLINK Host Streamer (PC / Dispositivo Externo)</div>
            <div className="text-xs text-slate-400">
              Capture uma janela de jogo (Genshin Impact, Honkai, Minecraft) e transmita para a TV via WebRTC.
            </div>
          </div>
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

        <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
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
              <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}

            <div className="rounded-xl bg-[#070B14] border border-white/10 p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-white">
                <Radio className={`w-4 h-4 ${wsConnected ? 'text-emerald-400' : 'text-slate-500'}`} />
                <span>Status da Ponte</span>
              </div>
              <div className="text-slate-400">{rtcState}</div>
            </div>

            {!streaming ? (
              <button
                onClick={startCaptureAndBroadcast}
                disabled={!wsConnected}
                className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
              >
                <MonitorUp className="w-4 h-4" />
                Selecionar Janela do Jogo e Transmitir
              </button>
            ) : (
              <button
                onClick={stopStream}
                className="w-full py-3 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-bold text-xs flex items-center justify-center gap-2 transition-colors"
              >
                <StopCircle className="w-4 h-4" />
                Encerrar Transmissão
              </button>
            )}

            <div className="rounded-xl bg-[#070B14] border border-white/10 p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-white">
                <Gamepad2 className="w-4 h-4 text-sky-400" />
                <span>Comandos Recebidos do Smartphone</span>
              </div>
              {lastControllerInput ? (
                <div className="font-mono-tabular text-slate-300 space-y-1">
                  <div>
                    P{lastControllerInput.slot} · Analógico Esq: ({lastControllerInput.input.leftStick.x.toFixed(2)},{' '}
                    {lastControllerInput.input.leftStick.y.toFixed(2)})
                  </div>
                  <div>Botões ativos: {activeButtons.length > 0 ? activeButtons.join(', ') : 'Nenhum'}</div>
                </div>
              ) : (
                <div className="text-slate-500">Aguardando entrada do smartphone pareado...</div>
              )}
            </div>
          </div>

          <div className="lg:col-span-7 bg-[#070B14] border border-white/10 rounded-xl overflow-hidden flex flex-col">
            <div className="px-4 py-2.5 border-b border-white/10 text-xs text-slate-400">
              Prévia Local da Captura (Enviada para Smart TV)
            </div>
            <video
              ref={previewVideoRef}
              autoPlay
              muted
              playsInline
              className="w-full aspect-video bg-black object-contain"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
