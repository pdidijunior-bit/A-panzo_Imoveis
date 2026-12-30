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
import { deleteR2Object, getR2Config, isSafeR2Key } from '../_lib/r2';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (applyCorsHeaders(req, res)) return;
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  try {
    const user = await verifyFirebaseIdToken(req);
    if (user.isAnonymous) {
      sendJson(res, 403, { error: 'Sem permissão para remover imagens.' });
      return;
    }

    const r2 = getR2Config();
    const body = await readJsonBody<{ key?: string; thumbKey?: string }>(req);
    if (!isSafeR2Key(body.key)) {
      sendJson(res, 400, { error: 'Chave de objeto R2 inválida.' });
      return;
    }

    const isAdmin = await isAnyAdminUser(user);
    const [folder, entityId] = body.key.split('/');

    if (folder === 'settings' && !isAdmin) {
      sendJson(res, 403, { error: 'Apenas administradores podem remover imagens do site.' });
      return;
    }

    if (folder === 'properties' && !isAdmin) {
      const isActivePartner = await isActivePartnerUser(user);
      if (!isActivePartner) {
        sendJson(res, 403, { error: 'Apenas parceiros ativos ou administradores podem remover imagens.' });
        return;
      }
      if (hasServiceAccountConfig()) {
        const existingProp = await getFirestoreDocFields(`properties/${encodeURIComponent(entityId)}`);
        if (!existingProp || existingProp.ownerUid !== user.uid) {
          sendJson(res, 403, { error: 'Sem permissão para remover imagens de outro utilizador.' });
          return;
        }
      }
    }

    await deleteR2Object(r2, body.key);
    if (body.thumbKey && isSafeR2Key(body.thumbKey)) {
      await deleteR2Object(r2, body.thumbKey);
    }

    sendJson(res, 200, { deleted: true });
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode || 400;
    sendJson(res, status, {
      error: err instanceof Error ? err.message : 'Erro ao remover imagem do R2.',
    });
  }
}
