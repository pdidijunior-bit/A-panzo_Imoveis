/**
 * Utilitários seguros para análise e incorporação de vídeos externos.
 * Allowlist estrita: apenas YouTube (nocookie), Vimeo (dnt) ou HTTPS direto (.mp4/.webm/.mov).
 * Bloqueia javascript:, data:, http: inseguro e domínios arbitrários.
 */

export interface ParsedVideo {
  type: 'youtube' | 'vimeo' | 'direct' | 'none';
  embedUrl?: string;
  directUrl?: string;
}

const DIRECT_VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)(\?.*)?$/i;

export function parseVideoSource(url?: string | null): ParsedVideo {
  if (!url || typeof url !== 'string') {
    return { type: 'none' };
  }

  const clean = url.trim();
  if (!clean) {
    return { type: 'none' };
  }

  // Block dangerous schemes immediately
  if (/^(javascript|data|vbscript|blob|file):/i.test(clean)) {
    return { type: 'none' };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(clean);
  } catch {
    return { type: 'none' };
  }

  if (parsedUrl.protocol !== 'https:') {
    return { type: 'none' };
  }

  const host = parsedUrl.hostname.toLowerCase();

  // 1. YouTube strict host check
  if (
    host === 'youtube.com' ||
    host === 'www.youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtube-nocookie.com' ||
    host === 'www.youtube-nocookie.com' ||
    host === 'youtu.be'
  ) {
    const ytMatch = clean.match(
      /(?:youtube(?:-nocookie)?\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/i
    );
    if (ytMatch && ytMatch[1]) {
      return {
        type: 'youtube',
        embedUrl: `https://www.youtube-nocookie.com/embed/${ytMatch[1]}?rel=0&modestbranding=1&playsinline=1`,
      };
    }
    return { type: 'none' };
  }

  // 2. Vimeo strict host check
  if (host === 'vimeo.com' || host === 'www.vimeo.com' || host === 'player.vimeo.com') {
    const vimeoMatch = clean.match(
      /vimeo\.com\/(?:channels\/(?:\w+\/)?|groups\/(?:[^/]*)\/videos\/|album\/(?:\d+)\/video\/|video\/|)(\d+)/i
    );
    if (vimeoMatch && vimeoMatch[1]) {
      return {
        type: 'vimeo',
        embedUrl: `https://player.vimeo.com/video/${vimeoMatch[1]}?dnt=1&playsinline=1`,
      };
    }
    return { type: 'none' };
  }

  // 3. Direct HTTPS video URLs only with known video extensions
  if (DIRECT_VIDEO_EXT_RE.test(parsedUrl.pathname + parsedUrl.search)) {
    return {
      type: 'direct',
      directUrl: parsedUrl.toString(),
    };
  }

  return { type: 'none' };
}

export function isAllowedVideoUrl(url?: string | null): boolean {
  if (!url || !url.trim()) return true; // optional field
  return parseVideoSource(url).type !== 'none';
}
