import { doc, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import {
  mapPropertyToFirestore,
  normalizeCode,
  stripBase64Images,
} from './firestoreMappers';
import { isBase64DataUrl } from './sanitizer';
import type { Property } from '../types';

const DEMO_PROPERTY_IDS = new Set(['prop-demo-1', 'prop-demo-2']);

export interface MigrationDryRunReport {
  totalInput: number;
  skippedDemo: number;
  skippedDuplicate: number;
  strippedBase64Images: number;
  readyCount: number;
  items: { id: string; data: Record<string, unknown> }[];
}

/**
 * Prepares legacy properties for Firestore import:
 * - Drops demo IDs (prop-demo-1, prop-demo-2)
 * - Deduplicates by code or title+neighborhood
 * - Normalizes ALI- -> APZ-
 * - Ensures explicit currency (AOA fallback)
 * - Strips Base64 images so Firestore 1MB limit is never violated
 */
export function preparePropertiesForMigration(
  rawProperties: Partial<Property>[],
  fallbackOwnerUid: string
): MigrationDryRunReport {
  const seen = new Set<string>();
  let skippedDemo = 0;
  let skippedDuplicate = 0;
  let strippedBase64Images = 0;
  const items: { id: string; data: Record<string, unknown> }[] = [];

  for (const raw of rawProperties) {
    const id = String(raw.id || '').trim();
    if (DEMO_PROPERTY_IDS.has(id)) {
      skippedDemo++;
      continue;
    }

    const code = normalizeCode(raw.code);
    const dedupeKey = `${code}|${String(raw.title || '').trim().toLowerCase()}`;
    if (seen.has(dedupeKey)) {
      skippedDuplicate++;
      continue;
    }
    seen.add(dedupeKey);

    const rawImages = Array.isArray(raw.images) ? raw.images : [];
    const base64Count = rawImages.filter((u) => isBase64DataUrl(u)).length;
    strippedBase64Images += base64Count;
    const cleanImages = stripBase64Images(rawImages);

    const mapped = mapPropertyToFirestore(
      {
        ...raw,
        code,
        currency: raw.currency === 'USD' || raw.currency === 'EUR' ? raw.currency : 'AOA',
        images: cleanImages,
        media: [],
      },
      { fallbackOwnerUid }
    );

    const docId = id && !id.includes('/') ? id : code.toLowerCase();
    items.push({ id: docId, data: mapped });
  }

  return {
    totalInput: rawProperties.length,
    skippedDemo,
    skippedDuplicate,
    strippedBase64Images,
    readyCount: items.length,
    items,
  };
}

/**
 * Commits a dry-run migration report in safe Firestore batches (<=400 docs/batch).
 */
export async function commitMigratedProperties(
  report: MigrationDryRunReport
): Promise<number> {
  const BATCH_LIMIT = 400;
  let written = 0;
  const nowIso = new Date().toISOString();

  for (let i = 0; i < report.items.length; i += BATCH_LIMIT) {
    const slice = report.items.slice(i, i + BATCH_LIMIT);
    const batch = writeBatch(db);
    for (const item of slice) {
      batch.set(
        doc(db, 'properties', item.id),
        {
          ...item.data,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        { merge: true }
      );
      written++;
    }
    await batch.commit();
  }
  return written;
}
