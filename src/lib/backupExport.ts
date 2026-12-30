/**
 * Utilitário completo de backup local antes/durante migração.
 * Exporta TODAS as chaves relevantes (apanzo_* e alianca_*) incluindo mensagens,
 * favoritos, alertas, notificações e utilizadores locais.
 */

const KNOWN_KEY_PREFIXES = ['apanzo_', 'alianca_'];

export interface LocalBackupPayload {
  exportedAt: string;
  sourceOrigin: string;
  keyCount: number;
  base64WarningCount: number;
  data: Record<string, unknown>;
}

function countBase64Occurrences(value: unknown): number {
  if (typeof value === 'string') {
    return value.startsWith('data:image/') || value.startsWith('data:video/') ? 1 : 0;
  }
  if (Array.isArray(value)) {
    return value.reduce((sum, item) => sum + countBase64Occurrences(item), 0);
  }
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).reduce<number>(
      (sum, v) => sum + countBase64Occurrences(v),
      0
    );
  }
  return 0;
}

export function buildFullLocalBackup(): LocalBackupPayload {
  const data: Record<string, unknown> = {};
  if (typeof window === 'undefined' || !window.localStorage) {
    return {
      exportedAt: new Date().toISOString(),
      sourceOrigin: '',
      keyCount: 0,
      base64WarningCount: 0,
      data,
    };
  }

  let base64WarningCount = 0;
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i);
    if (!key) continue;
    if (!KNOWN_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;

    // Never export legacy master keys or auth bypass flags
    if (key.includes('master_key') || key.includes('master_session')) continue;

    const raw = window.localStorage.getItem(key);
    if (raw === null) continue;
    try {
      const parsed = JSON.parse(raw);
      base64WarningCount += countBase64Occurrences(parsed);
      data[key] = parsed;
    } catch {
      base64WarningCount += countBase64Occurrences(raw);
      data[key] = raw;
    }
  }

  return {
    exportedAt: new Date().toISOString(),
    sourceOrigin: window.location.origin,
    keyCount: Object.keys(data).length,
    base64WarningCount,
    data,
  };
}

export function downloadLocalBackupJson(): LocalBackupPayload {
  const payload = buildFullLocalBackup();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `apanzo-backup-completo-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return payload;
}
