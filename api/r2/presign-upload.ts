import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  applyCorsHeaders,
  getFirestoreDocFields,
  hasServiceAccountConfig,
  isActivePartnerUser,
  isAnyAdminUser,
  readJsonBody,
  sendJson,
  verifyFirebaseIdToken,
} from '../_lib/auth';
import { createPresignedPutUrl, getR2Config, validateUploadRequest } from '../_lib/r2';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (applyCorsHeaders(req, res)) return;
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  try {
    const user = await verifyFirebaseIdToken(req);
    if (user.isAnonymous) {
      sendJson(res, 403, { error: 'Visitantes anónimos não podem enviar ficheiros.' });
      return;
    }

    const r2 = getR2Config();
    const body = await readJsonBody<{
      folder?: string;
      entityId?: string;
      mimeType?: string;
      sizeBytes?: number;
      extension?: string;
      index?: number;
    }>(req);

    const { safeFolder, safeEntityId, safeExt } = validateUploadRequest({
      folder: String(body.folder || 'properties'),
      entityId: String(body.entityId || ''),
      mimeType: String(body.mimeType || ''),
      sizeBytes: Number(body.sizeBytes || 0),
      extension: String(body.extension || ''),
      index: Number(body.index ?? 0),
    });

    const isAdmin = await isAnyAdminUser(user);
    if (safeFolder === 'settings') {
      if (!isAdmin) {
        sendJson(res, 403, { error: 'Apenas administradores podem alterar imagens do site.' });
        return;
      }
    } else {
      const isActivePartner = await isActivePartnerUser(user);
      if (!isAdmin && !isActivePartner) {
        sendJson(res, 403, {
          error: 'Apenas administradores ou parceiros aprovados podem enviar imagens de imóveis.',
        });
        return;
      }

      // Verify ownership when editing an existing property
      if (!isAdmin && hasServiceAccountConfig()) {
        const existingProp = await getFirestoreDocFields(`properties/${encodeURIComponent(safeEntityId)}`);
        if (existingProp && existingProp.ownerUid && existingProp.ownerUid !== user.uid) {
          sendJson(res, 403, { error: 'Sem permissão para enviar imagens para este imóvel.' });
          return;
        }
      }
    }

    const stamp = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    const mimeType = String(body.mimeType).toLowerCase();
    const key = `${safeFolder}/${safeEntityId}/${stamp}.${safeExt}`;
    const thumbKey = `${safeFolder}/${safeEntityId}/${stamp}-thumb.${safeExt}`;

    const main = createPresignedPutUrl({ config: r2, key, contentType: mimeType });
    const thumb = createPresignedPutUrl({ config: r2, key: thumbKey, contentType: mimeType });

    sendJson(res, 200, {
      uploadUrl: main.uploadUrl,
      publicUrl: main.publicUrl,
      key,
      thumbUploadUrl: thumb.uploadUrl,
      thumbPublicUrl: thumb.publicUrl,
      thumbKey,
    });
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode || 400;
    sendJson(res, status, {
      error: err instanceof Error ? err.message : 'Erro ao gerar URL de envio.',
    });
  }
}
