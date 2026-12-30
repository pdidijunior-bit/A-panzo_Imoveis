/**
 * Utilitários de validação, orientação EXIF e compressão WebP de imagens
 * para envio direto ao Cloudflare R2 (Zero Base64 no Firestore).
 */

export const MAX_IMAGES_PER_PROPERTY = 20;
export const MAX_IMAGE_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB por ficheiro antes da compressão

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/heic',
  'image/heif',
]);

const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|avif|heic|heif)$/i;

export interface UploadProgressInfo {
  current: number;
  total: number;
  percent: number;
  message: string;
}

export interface CompressedImagePair {
  mainBlob: Blob;
  thumbBlob: Blob;
  mimeType: string;
  extension: string;
  width: number;
  height: number;
  sizeBytes: number;
  originalName: string;
}

export function validateImageFile(file: File): { valid: boolean; error?: string } {
  const mime = (file.type || '').toLowerCase();
  if (mime === 'image/svg+xml' || /\.svgz?$/i.test(file.name)) {
    return { valid: false, error: `Ficheiro SVG não permitido por segurança: ${file.name}` };
  }
  if (mime && !ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
    return { valid: false, error: `Formato de imagem não suportado (${mime}): ${file.name}` };
  }
  if (!mime && !ALLOWED_IMAGE_EXTENSIONS.test(file.name)) {
    return { valid: false, error: `Extensão de ficheiro inválida: ${file.name}` };
  }
  if (file.size <= 0) {
    return { valid: false, error: `Ficheiro vazio: ${file.name}` };
  }
  if (file.size > MAX_IMAGE_FILE_SIZE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return { valid: false, error: `${file.name} excede o limite de 5 MB (${mb} MB).` };
  }
  return { valid: true };
}

export function getExifOrientation(buffer: ArrayBuffer): number {
  try {
    const view = new DataView(buffer);
    if (view.byteLength < 4 || view.getUint16(0, false) !== 0xffd8) return 1;

    const length = view.byteLength;
    let offset = 2;

    while (offset < length) {
      if (view.byteLength <= offset + 4) break;
      const marker = view.getUint16(offset, false);
      offset += 2;

      if (marker === 0xffe1) {
        if (view.getUint32((offset += 2), false) !== 0x45786966) {
          return 1;
        }
        offset += 6;
        const littleEndian = view.getUint16(offset, false) === 0x4949;
        offset += view.getUint32(offset + 4, littleEndian);
        if (offset + 2 > view.byteLength) return 1;
        const tags = view.getUint16(offset, littleEndian);
        offset += 2;

        for (let i = 0; i < tags; i++) {
          if (offset + 12 > view.byteLength) break;
          if (view.getUint16(offset, littleEndian) === 0x0112) {
            return view.getUint16(offset + 8, littleEndian);
          }
          offset += 12;
        }
        return 1;
      } else if ((marker & 0xff00) !== 0xff00) {
        break;
      } else {
        offset += view.getUint16(offset, false);
      }
    }
  } catch (err) {
    console.warn('[Media] Não foi possível ler EXIF:', err);
  }
  return 1;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  preferredMime: string,
  quality: number
): Promise<{ blob: Blob; mimeType: string; extension: string }> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (webpBlob) => {
        if (webpBlob && webpBlob.type === 'image/webp') {
          resolve({ blob: webpBlob, mimeType: 'image/webp', extension: 'webp' });
          return;
        }
        canvas.toBlob(
          (jpegBlob) => {
            if (!jpegBlob) {
              reject(new Error('Falha ao codificar imagem otimizada.'));
              return;
            }
            resolve({ blob: jpegBlob, mimeType: 'image/jpeg', extension: 'jpg' });
          },
          'image/jpeg',
          quality
        );
      },
      preferredMime,
      quality
    );
  });
}

async function renderToCanvas(
  file: File,
  maxWidth: number,
  maxHeight: number
): Promise<HTMLCanvasElement> {
  if (typeof window !== 'undefined' && 'createImageBitmap' in window) {
    try {
      const bitmap = await (createImageBitmap as (
        src: Blob,
        opts: { imageOrientation: 'from-image' }
      ) => Promise<ImageBitmap>)(file, { imageOrientation: 'from-image' });

      let destWidth = bitmap.width;
      let destHeight = bitmap.height;
      if (destWidth > maxWidth || destHeight > maxHeight) {
        const ratio = Math.min(maxWidth / destWidth, maxHeight / destHeight);
        destWidth = Math.round(destWidth * ratio);
        destHeight = Math.round(destHeight * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(destWidth, 1);
      canvas.height = Math.max(destHeight, 1);
      const ctx = canvas.getContext('2d', { alpha: false });
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close?.();
        return canvas;
      }
      bitmap.close?.();
    } catch {
      // Fallback below for Safari/legacy browsers
    }
  }

  const arrayBuffer = await file.arrayBuffer();
  const exifOrientation = getExifOrientation(arrayBuffer);
  const blob = new Blob([arrayBuffer], { type: file.type || 'image/jpeg' });
  const objectUrl = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      const timeout = window.setTimeout(() => {
        reject(new Error(`Tempo limite excedido ao decodificar: ${file.name}`));
      }, 20000);
      element.onload = () => {
        window.clearTimeout(timeout);
        resolve(element);
      };
      element.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error(`Falha ao decodificar imagem: ${file.name}`));
      };
      element.src = objectUrl;
    });

    const rawWidth = img.naturalWidth || img.width;
    const rawHeight = img.naturalHeight || img.height;
    const isSwapped = [5, 6, 7, 8].includes(exifOrientation);
    const origWidth = isSwapped ? rawHeight : rawWidth;
    const origHeight = isSwapped ? rawWidth : rawHeight;

    let targetWidth = origWidth;
    let targetHeight = origHeight;
    if (targetWidth > maxWidth || targetHeight > maxHeight) {
      const ratio = Math.min(maxWidth / targetWidth, maxHeight / targetHeight);
      targetWidth = Math.round(targetWidth * ratio);
      targetHeight = Math.round(targetHeight * ratio);
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(targetWidth, 1);
    canvas.height = Math.max(targetHeight, 1);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Contexto Canvas 2D indisponível.');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    switch (exifOrientation) {
      case 2:
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
        break;
      case 3:
        ctx.translate(canvas.width, canvas.height);
        ctx.rotate(Math.PI);
        break;
      case 4:
        ctx.translate(0, canvas.height);
        ctx.scale(1, -1);
        break;
      case 5:
        ctx.rotate(0.5 * Math.PI);
        ctx.scale(1, -1);
        break;
      case 6:
        ctx.rotate((90 * Math.PI) / 180);
        ctx.translate(0, -canvas.width);
        break;
      case 7:
        ctx.rotate(0.5 * Math.PI);
        ctx.translate(canvas.height, -canvas.width);
        ctx.scale(-1, 1);
        break;
      case 8:
        ctx.rotate((-90 * Math.PI) / 180);
        ctx.translate(-canvas.height, 0);
        break;
      default:
        break;
    }

    const drawWidth = isSwapped ? canvas.height : canvas.width;
    const drawHeight = isSwapped ? canvas.width : canvas.height;
    ctx.drawImage(img, 0, 0, drawWidth, drawHeight);
    ctx.restore();
    return canvas;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Generates an optimized WebP (or JPEG fallback) pair:
 * - main: <=1440px (quality up to 0.88)
 * - thumb: <=480px (quality 0.78)
 */
export async function compressImagePairToWebp(
  file: File,
  options?: {
    mainMaxSize?: number;
    thumbMaxSize?: number;
    mainQuality?: number;
    thumbQuality?: number;
  }
): Promise<CompressedImagePair> {
  const check = validateImageFile(file);
  if (!check.valid) {
    throw new Error(check.error || 'Ficheiro de imagem inválido.');
  }

  const mainMaxSize = options?.mainMaxSize ?? 1440;
  const thumbMaxSize = options?.thumbMaxSize ?? 480;
  const mainQuality = Math.min(0.88, Math.max(0.65, options?.mainQuality ?? 0.84));
  const thumbQuality = Math.min(0.85, Math.max(0.6, options?.thumbQuality ?? 0.78));

  const mainCanvas = await renderToCanvas(file, mainMaxSize, mainMaxSize);
  const mainResult = await canvasToBlob(mainCanvas, 'image/webp', mainQuality);

  const ratio = Math.min(thumbMaxSize / mainCanvas.width, thumbMaxSize / mainCanvas.height, 1);
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = Math.max(Math.round(mainCanvas.width * ratio), 1);
  thumbCanvas.height = Math.max(Math.round(mainCanvas.height * ratio), 1);
  const thumbCtx = thumbCanvas.getContext('2d', { alpha: false });
  if (thumbCtx) {
    thumbCtx.imageSmoothingEnabled = true;
    thumbCtx.imageSmoothingQuality = 'high';
    thumbCtx.fillStyle = '#ffffff';
    thumbCtx.fillRect(0, 0, thumbCanvas.width, thumbCanvas.height);
    thumbCtx.drawImage(mainCanvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  }
  const thumbResult = await canvasToBlob(
    thumbCtx ? thumbCanvas : mainCanvas,
    'image/webp',
    thumbQuality
  );

  return {
    mainBlob: mainResult.blob,
    thumbBlob: thumbResult.blob,
    mimeType: mainResult.mimeType,
    extension: mainResult.extension,
    width: mainCanvas.width,
    height: mainCanvas.height,
    sizeBytes: mainResult.blob.size,
    originalName: file.name,
  };
}

/**
 * Compat helper for small branding previews (NOT for storing Base64 inside Firestore properties!).
 */
export async function compressImageToDataUrl(
  file: File,
  options?: { maxWidth?: number; maxHeight?: number; quality?: number }
): Promise<string> {
  const check = validateImageFile(file);
  if (!check.valid) throw new Error(check.error || 'Imagem inválida.');
  const maxWidth = options?.maxWidth ?? 1440;
  const maxHeight = options?.maxHeight ?? 1440;
  const quality = Math.min(0.88, Math.max(0.65, options?.quality ?? 0.84));
  const canvas = await renderToCanvas(file, maxWidth, maxHeight);
  const encoded = canvas.toDataURL('image/webp', quality);
  return encoded.startsWith('data:image/webp')
    ? encoded
    : canvas.toDataURL('image/jpeg', quality);
}

/**
 * Helper to validate and preview local video files without attempting to write large Base64 blobs into Firestore.
 */
export async function processVideoFile(
  file: File,
  onProgress?: (info: UploadProgressInfo) => void
): Promise<{
  thumbnailUrl: string;
  fileName: string;
  sizeMB: number;
  recommendation: string;
}> {
  const sizeMB = Number((file.size / (1024 * 1024)).toFixed(2));
  onProgress?.({
    current: 1,
    total: 2,
    percent: 40,
    message: 'A analisar metadados do vídeo...',
  });

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;
  video.src = objectUrl;

  const cleanup = () => {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  };

  return new Promise((resolve) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      resolve({
        thumbnailUrl: '',
        fileName: file.name,
        sizeMB,
        recommendation:
          'Para manter o plano Firebase Spark gratuito e carregamento rápido, publique o vídeo no YouTube ou Vimeo e cole o link HTTPS acima.',
      });
    }, 10000);

    video.onerror = () => {
      window.clearTimeout(timeout);
      cleanup();
      resolve({
        thumbnailUrl: '',
        fileName: file.name,
        sizeMB,
        recommendation:
          'Formato de vídeo não suportado diretamente. Utilize um link seguro do YouTube ou Vimeo.',
      });
    };

    video.onloadeddata = () => {
      video.currentTime = Math.min(0.5, (video.duration || 1) / 2);
    };

    video.onseeked = () => {
      window.clearTimeout(timeout);
      let thumbnailUrl = '';
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(640, video.videoWidth || 640);
        canvas.height = Math.min(360, video.videoHeight || 360);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          thumbnailUrl = canvas.toDataURL('image/jpeg', 0.78);
        }
      } catch {
        thumbnailUrl = '';
      } finally {
        cleanup();
      }
      onProgress?.({
        current: 2,
        total: 2,
        percent: 100,
        message: 'Recomendação de vídeo pronta.',
      });
      resolve({
        thumbnailUrl,
        fileName: file.name,
        sizeMB,
        recommendation: `Vídeo detetado (${sizeMB} MB). O armazenamento de vídeo direto no Firestore não é permitido no plano Spark; publique no YouTube ou Vimeo e cole o link HTTPS no campo de vídeo.`,
      });
    };
  });
}
