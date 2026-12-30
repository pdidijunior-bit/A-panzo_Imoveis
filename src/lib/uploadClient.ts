import { auth } from './firebase';
import {
  compressImagePairToWebp,
  MAX_IMAGES_PER_PROPERTY,
  validateImageFile,
} from './mediaUtils';
import type { MediaItem } from '../types';

export interface UploadItemProgress {
  index: number;
  total: number;
  fileName: string;
  percent: number;
  status: 'compressing' | 'presigning' | 'uploading' | 'done' | 'error';
  error?: string;
}

interface PresignResponse {
  uploadUrl: string;
  publicUrl: string;
  key: string;
  thumbUploadUrl: string;
  thumbPublicUrl: string;
  thumbKey: string;
}

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sessão expirada. Inicie sessão novamente para enviar imagens.');
  }
  return user.getIdToken();
}

function putBlobWithProgress(
  uploadUrl: string,
  blob: Blob,
  contentType: string,
  onProgress?: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.timeout = 60000;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(`Falha no envio para R2 (HTTP ${xhr.status}).`));
      }
    };

    xhr.onerror = () => reject(new Error('Erro de rede ao enviar imagem para o armazenamento R2.'));
    xhr.ontimeout = () => reject(new Error('Tempo limite excedido ao enviar imagem para o R2.'));
    xhr.send(blob);
  });
}

async function requestPresign(params: {
  folder: 'properties' | 'settings';
  entityId: string;
  mimeType: string;
  sizeBytes: number;
  extension: string;
  index: number;
}): Promise<PresignResponse> {
  const token = await getBearerToken();
  const res = await fetch('/api/r2/presign-upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data?.error ||
        (res.status === 503
          ? 'Armazenamento Cloudflare R2 não está configurado no servidor Vercel. Configure as variáveis R2_* antes de enviar imagens.'
          : `Falha ao autorizar envio de imagem (HTTP ${res.status}).`)
    );
  }
  return data as PresignResponse;
}

export async function uploadSingleImageToR2(params: {
  file: File;
  folder: 'properties' | 'settings';
  entityId: string;
  order: number;
  total: number;
  onProgress?: (progress: UploadItemProgress) => void;
  retries?: number;
}): Promise<MediaItem> {
  const { file, folder, entityId, order, total, onProgress, retries = 2 } = params;

  const check = validateImageFile(file);
  if (!check.valid) {
    throw new Error(check.error || 'Ficheiro inválido.');
  }

  onProgress?.({
    index: order,
    total,
    fileName: file.name,
    percent: 10,
    status: 'compressing',
  });

  const pair = await compressImagePairToWebp(file, {
    mainMaxSize: folder === 'settings' ? 1600 : 1440,
    thumbMaxSize: 480,
    mainQuality: 0.84,
    thumbQuality: 0.78,
  });

  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      onProgress?.({
        index: order,
        total,
        fileName: file.name,
        percent: 25,
        status: 'presigning',
      });

      const presign = await requestPresign({
        folder,
        entityId,
        mimeType: pair.mimeType,
        sizeBytes: pair.sizeBytes,
        extension: pair.extension,
        index: order,
      });

      onProgress?.({
        index: order,
        total,
        fileName: file.name,
        percent: 35,
        status: 'uploading',
      });

      await putBlobWithProgress(presign.uploadUrl, pair.mainBlob, pair.mimeType, (pct) => {
        onProgress?.({
          index: order,
          total,
          fileName: file.name,
          percent: Math.round(35 + pct * 0.45),
          status: 'uploading',
        });
      });

      await putBlobWithProgress(presign.thumbUploadUrl, pair.thumbBlob, pair.mimeType, (pct) => {
        onProgress?.({
          index: order,
          total,
          fileName: file.name,
          percent: Math.round(80 + pct * 0.2),
          status: 'uploading',
        });
      });

      onProgress?.({
        index: order,
        total,
        fileName: file.name,
        percent: 100,
        status: 'done',
      });

      return {
        id: `${Date.now()}-${order}-${Math.random().toString(36).slice(2, 8)}`,
        url: presign.publicUrl,
        thumbUrl: presign.thumbPublicUrl,
        key: presign.key,
        thumbKey: presign.thumbKey,
        mimeType: pair.mimeType,
        width: pair.width,
        height: pair.height,
        sizeBytes: pair.sizeBytes,
        order,
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Erro desconhecido no envio.');
      if (attempt < retries && !lastError.message.includes('não está configurado')) {
        await new Promise((r) => window.setTimeout(r, 600 * (attempt + 1)));
      } else {
        break;
      }
    }
  }

  onProgress?.({
    index: order,
    total,
    fileName: file.name,
    percent: 0,
    status: 'error',
    error: lastError?.message,
  });
  throw lastError || new Error(`Falha ao enviar ${file.name}.`);
}

export async function uploadPropertyImagesToR2(params: {
  files: FileList | File[];
  propertyId: string;
  existingCount: number;
  onProgress?: (progress: UploadItemProgress) => void;
}): Promise<{ uploaded: MediaItem[]; failed: { fileName: string; error: string }[] }> {
  const fileArray = Array.from(params.files);
  const remaining = Math.max(0, MAX_IMAGES_PER_PROPERTY - params.existingCount);
  if (remaining === 0) {
    throw new Error(`Limite máximo de ${MAX_IMAGES_PER_PROPERTY} imagens por imóvel atingido.`);
  }
  const toProcess = fileArray.slice(0, remaining);

  const uploaded: MediaItem[] = [];
  const failed: { fileName: string; error: string }[] = [];

  for (let i = 0; i < toProcess.length; i++) {
    const file = toProcess[i];
    try {
      const item = await uploadSingleImageToR2({
        file,
        folder: 'properties',
        entityId: params.propertyId,
        order: params.existingCount + i,
        total: toProcess.length,
        onProgress: params.onProgress,
      });
      uploaded.push(item);
    } catch (err) {
      failed.push({
        fileName: file.name,
        error: err instanceof Error ? err.message : 'Erro ao enviar imagem.',
      });
      if (err instanceof Error && err.message.includes('não está configurado')) {
        // Stop attempting further files when server R2 env vars are missing
        break;
      }
    }
  }

  return { uploaded, failed };
}

export async function deleteObjectFromR2(key?: string | null, thumbKey?: string | null): Promise<void> {
  if (!key) return;
  const token = await getBearerToken();
  const res = await fetch('/api/r2/delete-object', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ key, thumbKey }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || `Falha ao remover imagem do R2 (HTTP ${res.status}).`);
  }
}
