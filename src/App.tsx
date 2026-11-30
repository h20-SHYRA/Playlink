import { useCallback, useEffect, useState } from 'react';
import { ControllerView } from './components/controller/ControllerView';
import { HostStreamerView } from './components/host/HostStreamerView';
import { TVConsoleView } from './components/tv/TVConsoleView';
import type {
  AppViewMode,
  ConsoleSettings,
  ControllerCustomization,
  MatchHistoryEntry,
  PlayerProfile,
} from './types/playlink';

const DEFAULT_SETTINGS: ConsoleSettings = {
  audioVolume: 70,
  sfxEnabled: true,
  graphicsQuality: '1080p',
  stickSensitivity: 1.0,
  vibrationEnabled: true,
  language: 'pt-BR',
  accessibilityHighContrast: false,
  accessibilityLargeText: false,
  autoReconnect: true,
  publicBaseUrl: '',
};

function readInitialRoute(): { mode: AppViewMode; session: string } {
  if (typeof window === 'undefined') {
    return { mode: 'tv', session: '' };
  }
  const params = new URLSearchParams(window.location.search);
  const rawMode = (params.get('mode') || '').trim().toLowerCase();
  const pathLower = window.location.pathname.toLowerCase();
  const rawSession = (params.get('session') || params.get('code') || '').replace(/\D/g, '').slice(0, 6);

  if (rawMode === 'controller' || pathLower.startsWith('/controller')) {
    return { mode: 'controller', session: rawSession };
  }
  if (rawMode === 'host' || pathLower.startsWith('/host')) {
    return { mode: 'host', session: rawSession };
  }
  return { mode: 'tv', session: rawSession };
}

export default function App() {
  const initialRoute = readInitialRoute();

  const [viewMode, setViewMode] = useState<AppViewMode>(initialRoute.mode);
  const [controllerSessionCode, setControllerSessionCode] = useState<string>(initialRoute.session);

  const [profiles, setProfiles] = useState<PlayerProfile[]>([]);
  const [history, setHistory] = useState<MatchHistoryEntry[]>([]);
  const [settings, setSettings] = useState<ConsoleSettings>(DEFAULT_SETTINGS);
  const [controllerLayouts, setControllerLayouts] = useState<Record<string, ControllerCustomization>>({});
  const [showSplash, setShowSplash] = useState(initialRoute.mode === 'tv');

  // Preserve URL query params when entering/refreshing controller or host mode
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (viewMode === 'controller') {
      const target = controllerSessionCode
        ? `/?mode=controller&session=${controllerSessionCode}`
        : '/?mode=controller';
      if (`${window.location.pathname}${window.location.search}` !== target) {
        window.history.replaceState({}, '', target);
      }
    } else if (viewMode === 'host') {
      const target = controllerSessionCode
        ? `/?mode=host&session=${controllerSessionCode}`
        : '/?mode=host';
      if (`${window.location.pathname}${window.location.search}` !== target) {
        window.history.replaceState({}, '', target);
      }
    }
  }, [viewMode, controllerSessionCode]);

  useEffect(() => {
    if (!showSplash) return;
    const t = window.setTimeout(() => setShowSplash(false), 900);
    return () => clearTimeout(t);
  }, [showSplash]);

  const loadPersistedState = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.profiles)) setProfiles(data.profiles);
      if (Array.isArray(data.history)) setHistory(data.history);
      if (data.settings) setSettings({ ...DEFAULT_SETTINGS, ...data.settings });
      if (data.controllerLayouts) setControllerLayouts(data.controllerLayouts);
    } catch {
      // ignore initial offline retry
    }
  }, []);

  useEffect(() => {
    loadPersistedState();
  }, [loadPersistedState]);

  const handleCreateProfile = async (name: string, avatarColor: string) => {
    const res = await fetch('/api/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, avatarColor }),
    });
    if (res.ok) {
      const created = (await res.json()) as PlayerProfile;
      setProfiles((prev) => [...prev, created]);
    }
  };

  const handleDeleteProfile = async (id: string) => {
    const res = await fetch(`/api/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) {
      setProfiles((prev) => prev.filter((p) => p.id !== id));
    }
  };

  const handleUpdateSettings = async (partial: Partial<ConsoleSettings>) => {
    setSettings((prev) => ({ ...prev, ...partial }));
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(partial),
    });
    if (res.ok) {
      const updated = (await res.json()) as ConsoleSettings;
      setSettings(updated);
    }
  };

  const handleRecordMatch = async (entry: Omit<MatchHistoryEntry, 'id' | 'playedAt'>) => {
    const res = await fetch('/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
    if (res.ok) {
      await loadPersistedState();
    }
  };

  const handleSaveControllerLayout = async (gameId: string, layout: ControllerCustomization) => {
    setControllerLayouts((prev) => ({ ...prev, [gameId]: layout }));
    const res = await fetch(`/api/controller-layout/${encodeURIComponent(gameId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(layout),
    });
    if (res.ok) {
      const updated = (await res.json()) as Record<string, ControllerCustomization>;
      setControllerLayouts(updated);
    }
  };

  if (viewMode === 'host') {
    return (
      <HostStreamerView
        initialCode={controllerSessionCode}
        savedLayouts={controllerLayouts}
        onSaveLayout={handleSaveControllerLayout}
        onSwitchToTV={() => {
          window.history.replaceState({}, '', '/');
          setViewMode('tv');
        }}
      />
    );
  }

  if (viewMode === 'controller') {
    return (
      <ControllerView
        initialCode={controllerSessionCode}
        savedLayouts={controllerLayouts}
        onSaveLayout={handleSaveControllerLayout}
        onSessionCodeChange={(code) => setControllerSessionCode(code)}
        onSwitchToTV={() => {
          window.history.replaceState({}, '', '/');
          setViewMode('tv');
        }}
      />
    );
  }

  return (
    <>
      {showSplash && (
        <div
          onClick={() => setShowSplash(false)}
          className="fixed inset-0 z-50 bg-[#050810] flex flex-col items-center justify-center cursor-pointer transition-opacity duration-300"
        >
          <div className="text-5xl sm:text-6xl font-extrabold tracking-tight text-white">PLAYLINK</div>
          <div className="mt-3 text-xs tracking-[0.35em] text-sky-400 uppercase">Smart TV Console Platform</div>
        </div>
      )}

      <TVConsoleView
        profiles={profiles}
        history={history}
        settings={settings}
        onCreateProfile={handleCreateProfile}
        onDeleteProfile={handleDeleteProfile}
        onUpdateSettings={handleUpdateSettings}
        onRecordMatch={handleRecordMatch}
        onSwitchToControllerMode={(code) => {
          setControllerSessionCode(code);
          window.history.replaceState({}, '', `/?mode=controller&session=${code}`);
          setViewMode('controller');
        }}
        onSwitchToHostMode={(code) => {
          setControllerSessionCode(code);
          window.history.replaceState({}, '', `/?mode=host&session=${code}`);
          setViewMode('host');
        }}
      />
    </>
  );
}
