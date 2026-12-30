import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  applyCorsHeaders,
  encodeFirestoreFields,
  getFirebaseProjectId,
  getFirestoreDatabaseId,
  getFirestoreDocFields,
  getGoogleAccessToken,
  isAnyAdminUser,
  readJsonBody,
  sendJson,
  verifyFirebaseIdToken,
} from '../_lib/auth';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (applyCorsHeaders(req, res)) return;
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  try {
    const actor = await verifyFirebaseIdToken(req);
    const body = await readJsonBody<{ propertyId?: string }>(req);
    const propertyId = String(body.propertyId || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,120}$/.test(propertyId)) {
      sendJson(res, 400, { error: 'ID de imóvel inválido.' });
      return;
    }

    const projectId = getFirebaseProjectId();
    const databaseId = getFirestoreDatabaseId();
    const accessToken = await getGoogleAccessToken();
    const property = await getFirestoreDocFields(`properties/${encodeURIComponent(propertyId)}`);
    if (!property) {
      sendJson(res, 404, { error: 'Imóvel não encontrado.' });
      return;
    }

    const isAdmin = await isAnyAdminUser(actor);
    if (!isAdmin && property.ownerUid !== actor.uid) {
      sendJson(res, 403, { error: 'Sem permissão para disparar alertas para este imóvel.' });
      return;
    }

    // Collection-group query for active alerts (paginated cap for Spark free tier)
    const queryRes = await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(databaseId)}/documents:runQuery`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'alerts', allDescendants: true }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'active' },
                op: 'EQUAL',
                value: { booleanValue: true },
              },
            },
            limit: 200,
          },
        }),
      }
    );

    if (!queryRes.ok) {
      sendJson(res, 502, { error: 'Falha ao consultar alertas ativos.' });
      return;
    }

    const rows = (await queryRes.json()) as {
      document?: { name: string; fields?: Record<string, Record<string, unknown>> };
    }[];

    let notifiedCount = 0;
    const nowIso = new Date().toISOString();
    const propDeal = String(property.dealType || '');
    const propCat = String(property.category || '');
    const propProv = String(property.province || '').toLowerCase();
    const propMun = String(property.municipality || '').toLowerCase();
    const propPrice = Number(property.price || 0);
    const propCurrency = String(property.currency || 'AOA');
    const propBedrooms = Number(property.bedrooms || 0);
    const propText = `${property.title || ''} ${property.neighborhood || ''} ${property.description || ''}`.toLowerCase();

    for (const row of rows) {
      const doc = row.document;
      if (!doc?.name || !doc.fields) continue;
      const parts = doc.name.split('/');
      const usersIdx = parts.indexOf('users');
      const alertUserId = usersIdx >= 0 ? parts[usersIdx + 1] : '';
      const alertId = parts[parts.length - 1];
      if (!alertUserId || !alertId) continue;

      const f = doc.fields;
      const str = (k: string) => String((f[k] as { stringValue?: string } | undefined)?.stringValue || '');
      const num = (k: string) => {
        const v = f[k] as { integerValue?: string; doubleValue?: number } | undefined;
        if (!v) return null;
        if (v.doubleValue !== undefined) return Number(v.doubleValue);
        if (v.integerValue !== undefined) return Number(v.integerValue);
        return null;
      };

      const dealType = str('dealType') || 'todos';
      const category = str('category') || 'todos';
      const province = str('province') || 'todas';
      const municipality = str('municipality') || 'todos';
      const bedrooms = str('bedrooms') || 'todos';
      const currency = str('currency') || 'AOA';
      const keyword = str('keyword').toLowerCase().trim();
      const minPrice = num('minPrice');
      const maxPrice = num('maxPrice');

      if (dealType !== 'todos' && dealType !== propDeal) continue;
      if (category !== 'todos' && category !== propCat) continue;
      if (province !== 'todas' && province.toLowerCase() !== propProv) continue;
      if (municipality !== 'todos' && municipality.toLowerCase() !== propMun) continue;
      if (bedrooms !== 'todos') {
        if (bedrooms === '5+' ? propBedrooms < 5 : propBedrooms !== Number(bedrooms)) continue;
      }
      if (minPrice !== null || maxPrice !== null) {
        if (currency !== propCurrency) continue;
        if (minPrice !== null && propPrice < minPrice) continue;
        if (maxPrice !== null && propPrice > maxPrice) continue;
      }
      if (keyword && !propText.includes(keyword)) continue;

      const notifId = `${alertId}_${propertyId}`;
      const images = (property.images as string[] | undefined) || [];
      await fetch(
        `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
          projectId
        )}/databases/${encodeURIComponent(databaseId)}/documents/users/${encodeURIComponent(
          alertUserId
        )}/notifications/${encodeURIComponent(notifId)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fields: encodeFirestoreFields({
              id: notifId,
              userId: alertUserId,
              alertId,
              alertName: str('name') || 'Alerta de Imóvel',
              propertyId,
              propertyTitle: String(property.title || ''),
              propertyCode: String(property.code || ''),
              propertyPrice: propPrice,
              currency: propCurrency,
              propertyImage: images[0] || '',
              dealType: propDeal,
              location: `${property.neighborhood || ''}, ${property.municipality || ''}`.replace(/^,\s*/, ''),
              read: false,
              createdAt: nowIso,
            }),
          }),
        }
      );
      notifiedCount++;
    }

    sendJson(res, 200, { ok: true, notifiedCount });
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode || 500;
    sendJson(res, status, {
      error: err instanceof Error ? err.message : 'Erro ao processar notificações de alertas.',
    });
  }
}
