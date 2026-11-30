import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';

interface QRCodeSVGProps {
  value: string;
  size?: number;
  className?: string;
}

interface QRMatrix {
  size: number;
  data: number[];
}

export const QRCodeSVG: React.FC<QRCodeSVGProps> = ({ value, size = 208, className = '' }) => {
  const [fallbackSvgSrc, setFallbackSvgSrc] = useState<string>('');

  const matrix: QRMatrix | null = useMemo(() => {
    if (!value) return null;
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
  }, [value]);

  useEffect(() => {
    if (matrix || !value) {
      setFallbackSvgSrc('');
      return;
    }
    try {
      const u = new URL(value);
      const code = u.searchParams.get('session') || '';
      const mode = u.searchParams.get('mode') === 'host' ? 'host' : 'controller';
      if (code.length === 6) {
        setFallbackSvgSrc(
          `/api/qr?code=${encodeURIComponent(code)}&mode=${mode}&origin=${encodeURIComponent(u.origin)}`,
        );
      }
    } catch {
      setFallbackSvgSrc('');
    }
  }, [matrix, value]);

  if (!value) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-xl bg-white flex items-center justify-center text-xs text-slate-600 ${className}`}
      >
        Gerando código...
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
      {fallbackSvgSrc ? (
        <img src={fallbackSvgSrc} alt="QR Code PLAYLINK" className="w-full h-full object-contain" />
      ) : (
        <div className="text-xs text-slate-600">QR indisponível</div>
      )}
    </div>
  );
};
