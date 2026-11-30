import type { PlatformCompatibilityReport } from '../types/playlink';

export function detectPlatformCompatibility(): PlatformCompatibilityReport {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const lowerUa = ua.toLowerCase();

  let platformName = 'Navegador Desktop';
  let isSmartTV = false;
  let isMobile = false;

  if (lowerUa.includes('tizen')) {
    platformName = 'Samsung Smart TV (Tizen)';
    isSmartTV = true;
  } else if (lowerUa.includes('web0s') || lowerUa.includes('webos')) {
    platformName = 'LG Smart TV (webOS)';
    isSmartTV = true;
  } else if (lowerUa.includes('aft') || lowerUa.includes('firetv')) {
    platformName = 'Amazon Fire TV';
    isSmartTV = true;
  } else if (lowerUa.includes('googletv') || lowerUa.includes('android tv') || (lowerUa.includes('android') && lowerUa.includes('tv'))) {
    platformName = 'Android TV / Google TV';
    isSmartTV = true;
  } else if (/iphone|ipad|ipod/i.test(ua)) {
    platformName = 'Apple iOS / Safari';
    isMobile = true;
  } else if (/android/i.test(ua)) {
    platformName = 'Android Mobile';
    isMobile = true;
  } else if (lowerUa.includes('mac')) {
    platformName = 'macOS Desktop';
  } else if (lowerUa.includes('windows')) {
    platformName = 'Windows Desktop';
  } else if (lowerUa.includes('linux')) {
    platformName = 'Linux Desktop';
  }

  let browserEngine = 'Chromium / Blink';
  if (lowerUa.includes('firefox')) browserEngine = 'Gecko (Firefox)';
  else if (lowerUa.includes('safari') && !lowerUa.includes('chrome')) browserEngine = 'WebKit (Safari)';

  let webgl2 = false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    webgl2 = Boolean(gl);
    if (gl) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    webgl2 = false;
  }

  const websocket = typeof WebSocket !== 'undefined';
  const webrtc = typeof RTCPeerConnection !== 'undefined';
  const vibration = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  const gamepadApi = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function';

  const screenWidth = typeof window !== 'undefined' ? window.screen.width * (window.devicePixelRatio || 1) : 1920;
  let recommendedQuality: '4K' | '1080p' | '720p' = '1080p';
  if (webgl2 && screenWidth >= 3000 && !isMobile) {
    recommendedQuality = '4K';
  } else if (!webgl2 || isSmartTV) {
    recommendedQuality = webgl2 ? '1080p' : '720p';
  }

  return {
    platformName,
    browserEngine,
    isSmartTV,
    isMobile,
    webgl2,
    websocket,
    webrtc,
    vibration,
    gamepadApi,
    recommendedQuality,
  };
}
