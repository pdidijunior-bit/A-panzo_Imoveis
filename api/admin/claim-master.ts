import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  applyCorsHeaders,
  encodeFirestoreFields,
  getFirebaseProjectId,
  getFirestoreDatabaseId,
  getGoogleAccessToken,
  hasServiceAccountConfig,
  readJsonBody,
  sendJson,
  verifyFirebaseIdToken,
} from '../_lib/auth';

function safeTimingEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * POST /api/admin/claim-master
 * Secure server-side admin elevation using ADMIN_MASTER_KEY env var (NEVER hardcoded in source).
 * Requires a valid, non-anonymous Firebase ID token.
 */
export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (applyCorsHeaders(req, res)) return;
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  const configuredKey = (process.env.ADMIN_MASTER_KEY || '').trim();
  if (!configuredKey) {
    sendJson(res, 503, {
      error: 'ADMIN_MASTER_KEY não está definida nas variáveis de ambiente do servidor Vercel.',
    });
    return;
  }

  if (!hasServiceAccountConfig()) {
    sendJson(res, 503, {
      error:
        'Credenciais Firebase Admin (FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY) não configuradas no servidor Vercel.',
    });
    return;
  }

  try {
    const caller = await verifyFirebaseIdToken(req);
    if (caller.isAnonymous) {
      sendJson(res, 403, {
        error: 'Autentique-se com Google ou E-mail antes de validar a chave administrativa.',
      });
      return;
    }

    const body = await readJsonBody<{ masterKey?: string }>(req);
    const providedKey = typeof body.masterKey === 'string' ? body.masterKey.trim() : '';
    if (!providedKey || !safeTimingEqual(providedKey, configuredKey)) {
      sendJson(res, 401, { error: 'Chave de administrador inválida.' });
      return;
    }

    const projectId = getFirebaseProjectId();
    const databaseId = getFirestoreDatabaseId();
    const accessToken = await getGoogleAccessToken();

    // 1. Write authoritative /admins/{uid} document (level: 'super', active: true)
    const nowIso = new Date().toISOString();
    const adminDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/${encodeURIComponent(databaseId)}/documents/admins/${encodeURIComponent(
      caller.uid
    )}`;

    const docRes = await fetch(adminDocUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: encodeFirestoreFields({
          uid: caller.uid,
          email: caller.email || '',
          level: 'super',
          active: true,
          updatedAt: nowIso,
          createdBy: 'master-key-endpoint',
        }),
      }),
    });

    if (!docRes.ok) {
      const errText = await docRes.text().catch(() => '');
      throw new Error(`Falha ao gravar registo /admins/${caller.uid} (${docRes.status}): ${errText}`);
    }

    // 2. Sync Custom Claims on Firebase Auth
    const authUrl = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/accounts:update`;

    const claimsRes = await fetch(authUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        localId: caller.uid,
        customAttributes: JSON.stringify({
          admin: true,
          adminRole: 'super',
        }),
      }),
    });

    if (!claimsRes.ok) {
      console.warn('[claim-master] Custom claims sync warning:', claimsRes.status);
    }

    sendJson(res, 200, {
      ok: true,
      uid: caller.uid,
      adminRole: 'super',
    });
  } catch (err) {
    const status = (err as { statusCode?: number })?.statusCode || 500;
    sendJson(res, status, {
      error: err instanceof Error ? err.message : 'Erro interno ao validar chave administrativa.',
    });
  }
}
