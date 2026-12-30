import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  applyCorsHeaders,
  encodeFirestoreFields,
  getFirebaseProjectId,
  getFirestoreDatabaseId,
  getGoogleAccessToken,
  isSuperAdminUser,
  readJsonBody,
  sendJson,
  verifyFirebaseIdToken,
} from '../_lib/auth';

type ActionBody =
  | { action: 'set_partner_status'; targetUid: string; status: 'pending' | 'active' | 'suspended'; reason?: string }
  | { action: 'set_admin_role'; targetUid: string; level: 'super' | 'editor' | 'none'; displayName?: string; email?: string };

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (applyCorsHeaders(req, res)) return;
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  try {
    const actor = await verifyFirebaseIdToken(req);
    const superAdmin = await isSuperAdminUser(actor);
    if (!superAdmin) {
      sendJson(res, 403, { error: 'Apenas Super Administradores podem alterar permissões ou parceiros.' });
      return;
    }

    const body = await readJsonBody<ActionBody>(req);
    if (!body?.targetUid || typeof body.targetUid !== 'string' || !/^[a-zA-Z0-9_-]{4,128}$/.test(body.targetUid)) {
      sendJson(res, 400, { error: 'UID de destino inválido.' });
      return;
    }

    const projectId = getFirebaseProjectId();
    const databaseId = getFirestoreDatabaseId();
    const accessToken = await getGoogleAccessToken();
    const nowIso = new Date().toISOString();

    // 1. Lookup current user claims via Identity Toolkit
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:lookup`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ localId: [body.targetUid] }),
      }
    );
    if (!lookupRes.ok) {
      throw new Error('Falha ao consultar utilizador no Firebase Auth.');
    }
    const lookupData = (await lookupRes.json()) as {
      users?: { customAttributes?: string; email?: string; displayName?: string }[];
    };
    const targetUser = lookupData.users?.[0];
    if (!targetUser) {
      sendJson(res, 404, { error: 'Utilizador não encontrado no Firebase Auth.' });
      return;
    }

    let currentClaims: Record<string, unknown> = {};
    if (targetUser.customAttributes) {
      try {
        currentClaims = JSON.parse(targetUser.customAttributes) as Record<string, unknown>;
      } catch {
        currentClaims = {};
      }
    }

    const nextClaims: Record<string, unknown> = { ...currentClaims };
    let auditAction = '';
    let auditTargetType = 'admin';
    let auditSummary = '';

    if (body.action === 'set_partner_status') {
      if (!['pending', 'active', 'suspended'].includes(body.status)) {
        sendJson(res, 400, { error: 'Estado de parceiro inválido.' });
        return;
      }
      if (body.status === 'active') {
        nextClaims.partnerId = body.targetUid;
        nextClaims.partnerStatus = 'active';
      } else {
        delete nextClaims.partnerId;
        nextClaims.partnerStatus = body.status;
      }

      // Patch partner Firestore document
      await fetch(
        `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
          projectId
        )}/databases/${encodeURIComponent(databaseId)}/documents/partners/${encodeURIComponent(
          body.targetUid
        )}?updateMask.fieldPaths=status&updateMask.fieldPaths=verified&updateMask.fieldPaths=updatedAt&updateMask.fieldPaths=rejectionReason`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fields: encodeFirestoreFields({
              status: body.status,
              verified: body.status === 'active',
              rejectionReason: body.reason || '',
              updatedAt: nowIso,
            }),
          }),
        }
      );

      auditAction = `partner.${body.status}`;
      auditTargetType = 'partner';
      auditSummary = `Parceiro ${body.targetUid} atualizado para ${body.status}.`;
    } else if (body.action === 'set_admin_role') {
      if (!['super', 'editor', 'none'].includes(body.level)) {
        sendJson(res, 400, { error: 'Nível de administrador inválido.' });
        return;
      }
      if (body.level === 'none') {
        delete nextClaims.admin;
        delete nextClaims.adminRole;
        await fetch(
          `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
            projectId
          )}/databases/${encodeURIComponent(databaseId)}/documents/admins/${encodeURIComponent(body.targetUid)}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${accessToken}` },
          }
        );
      } else {
        nextClaims.admin = true;
        nextClaims.adminRole = body.level;
        await fetch(
          `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
            projectId
          )}/databases/${encodeURIComponent(databaseId)}/documents/admins/${encodeURIComponent(body.targetUid)}`,
          {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              fields: encodeFirestoreFields({
                uid: body.targetUid,
                level: body.level,
                active: true,
                displayName: body.displayName || targetUser.displayName || '',
                email: body.email || targetUser.email || '',
                updatedAt: nowIso,
                createdAt: nowIso,
                createdBy: actor.uid,
              }),
            }),
          }
        );
      }

      auditAction = `admin.role_${body.level}`;
      auditTargetType = 'admin';
      auditSummary = `Permissão administrativa de ${body.targetUid} definida como ${body.level}.`;
    } else {
      sendJson(res, 400, { error: 'Ação inválida.' });
      return;
    }

    // 2. Update Firebase Auth Custom Claims
    const updateClaimsRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:update`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          localId: body.targetUid,
          customAttributes: JSON.stringify(nextClaims),
        }),
      }
    );
    if (!updateClaimsRes.ok) {
      throw new Error('Falha ao atualizar Custom Claims no Firebase Auth.');
    }

    // 3. Write immutable audit log
    await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(databaseId)}/documents/auditLogs`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fields: encodeFirestoreFields({
            actorUid: actor.uid,
            actorRole: actor.adminRole || 'super',
            action: auditAction,
            targetType: auditTargetType,
            targetId: body.targetUid,
            summary: auditSummary,
            createdAt: nowIso,
          }),
        }),
      }
    );

    sendJson(res, 200, { ok: true, claimsUpdated: true });
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode || 500;
    sendJson(res, status, {
      error: err instanceof Error ? err.message : 'Erro ao atualizar permissões.',
    });
  }
}
