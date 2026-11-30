import type { PlatformCompatibilityReport, TVPlatformId } from '../types/playlink';

export function detectPlatformCompatibility(): PlatformCompatibilityReport {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const lowerUa = ua.toLowerCase();

  let tvPlatform: TVPlatformId = 'desktop';
  let platformName = 'Navegador Desktop';
  let isSmartTV = false;
  let isMobile = false;
  const platformCaveats: string[] = [];

  if (lowerUa.includes('tizen')) {
    tvPlatform = 'tizen';
    platformName = 'Samsung Smart TV (Tizen)';
    isSmartTV = true;
    platformCaveats.push('Tizen OS exige WebGL 2.0 ou fallback HTML5 em modelos antigos e usa tecla Back 10009.');
  } else if (lowerUa.includes('web0s') || lowerUa.includes('webos')) {
    tvPlatform = 'webos';
    platformName = 'LG Smart TV (webOS)';
    isSmartTV = true;
    platformCaveats.push('LG webOS restringe codecs de baixa latência em versões anteriores ao webOS 6.0.');
  } else if (lowerUa.includes('aft') || lowerUa.includes('firetv') || lowerUa.includes('silk')) {
    tvPlatform = 'fire-tv';
    platformName = 'Amazon Fire TV (Silk / WebView)';
    isSmartTV = true;
    platformCaveats.push('Fire TV recomenda resolução 1080p/720p para estabilidade de WebGL e decodificação WebRTC.');
  } else if (lowerUa.includes('googletv')) {
    tvPlatform = 'google-tv';
    platformName = 'Google TV';
    isSmartTV = true;
    platformCaveats.push('Google TV suporta navegação por D-Pad do controle remoto além do smartphone PLAYLINK.');
  } else if (lowerUa.includes('android tv') || (lowerUa.includes('android') && lowerUa.includes('tv'))) {
    tvPlatform = 'android-tv';
    platformName = 'Android TV';
    isSmartTV = true;
    platformCaveats.push('Android TV WebView pode variar suporte a WebGL2 conforme GPU do televisor.');
  } else if (/iphone|ipad|ipod/i.test(ua)) {
    tvPlatform = 'mobile';
    platformName = 'Apple iOS / Safari';
    isMobile = true;
    platformCaveats.push('iOS Safari bloqueia captura de tela de outros apps (getDisplayMedia) no navegador.');
  } else if (/android/i.test(ua)) {
    tvPlatform = 'mobile';
    platformName = 'Android Mobile';
    isMobile = true;
    platformCaveats.push('Android Chrome não expõe captura de outros apps nativos via getDisplayMedia; use app auxiliar nativo ou câmera/vídeo local.');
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
  const supportsDisplayCapture =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');

  if (!webgl2) {
    platformCaveats.push('WebGL 2.0 indisponível: modo de compatibilidade HTML5 2D recomendado.');
  }
  if (!webrtc) {
    platformCaveats.push('WebRTC indisponível neste navegador: streaming de jogos externos desabilitado.');
  }

  const screenWidth = typeof window !== 'undefined' ? window.screen.width * (window.devicePixelRatio || 1) : 1920;
  let recommendedQuality: '4K' | '1080p' | '720p' = '1080p';
  if (webgl2 && screenWidth >= 3000 && !isMobile && !isSmartTV) {
    recommendedQuality = '4K';
  } else if (!webgl2 || tvPlatform === 'fire-tv') {
    recommendedQuality = '720p';
  } else if (isSmartTV) {
    recommendedQuality = '1080p';
  }

  const fallbackModeRecommended = !webgl2 || !webrtc || !websocket;

  return {
    tvPlatform,
    platformName,
    browserEngine,
    isSmartTV,
    isMobile,
    webgl2,
    websocket,
    webrtc,
    vibration,
    gamepadApi,
    supportsDisplayCapture,
    recommendedQuality,
    platformCaveats,
    fallbackModeRecommended,
  };
}
