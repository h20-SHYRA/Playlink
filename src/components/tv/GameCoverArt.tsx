import React, { useState } from 'react';
import { Cloud, Compass, Gamepad2, Layers, Sparkles, Zap } from 'lucide-react';
import type { GameDefinition } from '../../types/playlink';

interface GameCoverArtProps {
  game: GameDefinition;
  className?: string;
}

export const GameCoverArt: React.FC<GameCoverArtProps> = ({ game, className = '' }) => {
  const [imgError, setImgError] = useState(false);

  if (game.coverImage && !imgError) {
    return (
      <img
        src={game.coverImage}
        alt={game.title}
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className={`w-full h-full object-cover ${className}`}
      />
    );
  }

  // Bespoke inline vector/CSS art for External / Cloud catalog titles or fallback
  const Icon =
    game.id.includes('genshin')
      ? Compass
      : game.id.includes('honkai')
        ? Sparkles
        : game.id.includes('minecraft')
          ? Layers
          : game.id.includes('asphalt')
            ? Zap
            : game.isExternal
              ? Cloud
              : Gamepad2;

  return (
    <div
      className={`relative w-full h-full overflow-hidden flex flex-col justify-end p-5 ${className}`}
      style={{
        background: `radial-gradient(circle at 75% 25%, ${game.accentColor}38 0%, #0D1528 55%, #070A12 100%)`,
      }}
    >
      {/* Subtle geometric grid */}
      <svg
        className="absolute inset-0 w-full h-full opacity-20 pointer-events-none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern id={`grid-${game.id}`} width="32" height="32" patternUnits="userSpaceOnUse">
            <path d="M 32 0 L 0 0 0 32" fill="none" stroke="currentColor" strokeWidth="0.6" className="text-slate-400" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#grid-${game.id})`} />
      </svg>

      {/* Architectural emblem */}
      <div
        className="absolute top-5 right-5 w-14 h-14 rounded-2xl border border-white/15 flex items-center justify-center bg-black/30"
        style={{ color: game.accentColor }}
      >
        <Icon className="w-7 h-7" />
      </div>

      <div className="relative z-10">
        <div className="text-[11px] font-medium text-slate-300/80 mb-1">{game.originalPlatform}</div>
        <div className="text-lg font-bold text-white leading-tight">{game.title}</div>
      </div>
    </div>
  );
};
