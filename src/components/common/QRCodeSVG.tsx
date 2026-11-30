import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';

interface QRCodeSVGProps {
  value: string;
  size?: number;
  className?: string;
  onStatusChange?: (status: 'generating' | 'ready' | 'error') => void;
}

interface QRMatrix {
  size: number;
  data: number[];
}

export function isValidPlaylinkQRUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const mode = parsed.searchParams.get('mode');
    const session = parsed.searchParams.get('session') || '';
    if (mode !== 'controller' && mode !== 'host') return false;
    if (!/^\d{6}$/.test(session)) return false;
    return true;
  } catch {
    return false;
  }
}

export const QRCodeSVG: React.FC<QRCodeSVGProps> = ({ value, size = 208, className = '', onStatusChange }) => {
  const [fallbackSvgSrc, setFallbackSvgSrc] = useState<string>('');
  const [fallbackFailed, setFallbackFailed] = useState(false);

  const isUrlValid = useMemo(() => isValidPlaylinkQRUrl(value), [value]);

  const matrix: QRMatrix | null = useMemo(() => {
    if (!value || !isUrlValid) return null;
    try {
      const qrLib = QRCode as unknown as {
        create?: (text: string, opts?: { errorCorrectionLevel?: string }) => { modules: { size: number; data: ArrayLike<number> } };
        default?: {
          create?: (text: string, opts?: { errorCorrectionLevel?: string }) => { modules: { size: number; data: ArrayLike<number> } };
        };
      };
      const createFn = qrLib.create || qrLib.default?.create;
      if (typeof createFn !== 'function') return null;

      const qr = createFn(value, { errorCorrectionLevel: 'M' });
      const mSize = qr.modules.size;
      const arr: number[] = [];
      for (let i = 0; i < qr.modules.data.length; i++) {
        arr.push(qr.modules.data[i] ? 1 : 0);
      }
      return { size: mSize, data: arr };
    } catch {
      return null;
    }
  }, [value, isUrlValid]);

  useEffect(() => {
    if (!value || !isUrlValid) {
      setFallbackSvgSrc('');
      setFallbackFailed(false);
      onStatusChange?.(value ? 'error' : 'generating');
      return;
    }

    if (matrix) {
      setFallbackSvgSrc('');
      setFallbackFailed(false);
      onStatusChange?.('ready');
      return;
    }

    onStatusChange?.('generating');
    try {
      const u = new URL(value);
      const code = u.searchParams.get('session') || '';
      const mode = u.searchParams.get('mode') === 'host' ? 'host' : 'controller';
      setFallbackFailed(false);
      setFallbackSvgSrc(
        `/api/qr?code=${encodeURIComponent(code)}&mode=${mode}&origin=${encodeURIComponent(u.origin)}`,
      );
    } catch {
      setFallbackSvgSrc('');
      setFallbackFailed(true);
      onStatusChange?.('error');
    }
  }, [matrix, value, isUrlValid, onStatusChange]);

  if (!value) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-xl bg-slate-900 border border-white/10 flex items-center justify-center text-xs text-slate-400 text-center p-4 ${className}`}
      >
        Aguardando confirmação da sessão...
      </div>
    );
  }

  if (!isUrlValid) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-xl bg-rose-950/40 border border-rose-500/30 flex items-center justify-center text-xs text-rose-200 text-center p-4 ${className}`}
      >
        URL pública inválida para gerar QR Code.
      </div>
    );
  }

  if (matrix) {
    const rects: React.ReactElement[] = [];
    for (let r = 0; r < matrix.size; r++) {
      for (let c = 0; c < matrix.size; c++) {
        if (matrix.data[r * matrix.size + c]) {
          rects.push(<rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#070A10" />);
        }
      }
    }
    const quiet = 2;
    const total = matrix.size + quiet * 2;
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-xl bg-white p-2 flex items-center justify-center ${className}`}
      >
        <svg
          viewBox={`${-quiet} ${-quiet} ${total} ${total}`}
          width="100%"
          height="100%"
          shapeRendering="crispEdges"
          role="img"
          aria-label="QR Code PLAYLINK"
        >
          <rect x={-quiet} y={-quiet} width={total} height={total} fill="#FFFFFF" />
          {rects}
        </svg>
      </div>
    );
  }

  return (
    <div
      style={{ width: size, height: size }}
      className={`rounded-xl bg-white p-2 flex items-center justify-center ${className}`}
    >
      {fallbackSvgSrc && !fallbackFailed ? (
        <img
          src={fallbackSvgSrc}
          alt="QR Code PLAYLINK"
          className="w-full h-full object-contain"
          onLoad={() => onStatusChange?.('ready')}
          onError={() => {
            setFallbackFailed(true);
            onStatusChange?.('error');
          }}
        />
      ) : (
        <div className="text-xs text-rose-700 text-center px-3">Falha ao gerar QR Code</div>
      )}
    </div>
  );
};
