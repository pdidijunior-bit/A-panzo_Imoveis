import crypto from 'node:crypto';

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicBaseUrl: string;
}

const ALLOWED_MIME_EXTENSIONS: Record<string, string[]> = {
  'image/webp': ['webp'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/avif': ['avif'],
};

export function getR2Config(): R2Config {
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = (process.env.R2_BUCKET_NAME || '').trim();
  const publicBaseUrl = (
    process.env.R2_PUBLIC_BASE_URL ||
    process.env.VITE_R2_PUBLIC_BASE_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');

  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName || !publicBaseUrl) {
    const err = new Error(
      'Armazenamento Cloudflare R2 não está configurado no servidor (variáveis R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME e VITE_R2_PUBLIC_BASE_URL).'
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  return { accountId, accessKeyId, secretAccessKey, bucketName, publicBaseUrl };
}

export function validateUploadRequest(params: {
  folder: string;
  entityId: string;
  mimeType: string;
  sizeBytes: number;
  extension: string;
  index: number;
}): { safeFolder: 'properties' | 'settings'; safeEntityId: string; safeExt: string } {
  const safeFolder = params.folder === 'settings' ? 'settings' : params.folder === 'properties' ? 'properties' : null;
  if (!safeFolder) {
    throw new Error('Pasta de destino inválida.');
  }

  const mime = (params.mimeType || '').toLowerCase().trim();
  if (mime === 'image/svg+xml' || !ALLOWED_MIME_EXTENSIONS[mime]) {
    throw new Error(`Tipo MIME não permitido: ${mime || 'vazio'}.`);
  }

  const ext = (params.extension || '').toLowerCase().replace(/^\./, '').trim();
  if (!ALLOWED_MIME_EXTENSIONS[mime].includes(ext)) {
    throw new Error(`Extensão .${ext} não corresponde ao MIME ${mime}.`);
  }

  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0 || params.sizeBytes > 5 * 1024 * 1024) {
    throw new Error('Tamanho do ficheiro inválido (máximo 5 MB).');
  }

  if (!Number.isInteger(params.index) || params.index < 0 || params.index >= 20) {
    throw new Error('Limite máximo de 20 imagens por imóvel.');
  }

  const safeEntityId = (params.entityId || '').trim();
  if (!/^[a-zA-Z0-9_-]{3,80}$/.test(safeEntityId)) {
    throw new Error('Identificador de entidade inválido.');
  }

  return { safeFolder, safeEntityId, safeExt: ext === 'jpeg' ? 'jpg' : ext };
}

export function isSafeR2Key(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  const trimmed = key.trim();
  if (!trimmed || trimmed.length > 260) return false;
  if (trimmed.startsWith('/') || trimmed.includes('..') || trimmed.includes('\\') || trimmed.includes('\0')) {
    return false;
  }
  return /^(properties|settings)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed);
}

function sha256Hex(data: string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function getAmzDate(date = new Date()): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function canonicalUri(bucket: string, key: string): string {
  return `/${rfc3986Encode(bucket)}/${key.split('/').map(rfc3986Encode).join('/')}`;
}

export function createPresignedPutUrl(params: {
  config: R2Config;
  key: string;
  contentType: string;
  expiresSeconds?: number;
}): { uploadUrl: string; publicUrl: string } {
  const { config, key, contentType } = params;
  const expires = Math.min(Math.max(params.expiresSeconds ?? 300, 60), 900);
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const region = 'auto';
  const service = 's3';
  const { amzDate, dateStamp } = getAmzDate();
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;

  const queryParams: [string, string][] = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${config.accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expires)],
    ['X-Amz-SignedHeaders', 'content-type;host'],
  ];
  queryParams.sort(([a], [b]) => a.localeCompare(b));
  const canonicalQuery = queryParams
    .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`)
    .join('&');

  const uri = canonicalUri(config.bucketName, key);
  const canonicalHeaders = `content-type:${contentType}\nhost:${host}\n`;
  const canonicalRequest = [
    'PUT',
    uri,
    canonicalQuery,
    canonicalHeaders,
    'content-type;host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const uploadUrl = `https://${host}${uri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  const publicUrl = `${config.publicBaseUrl}/${key}`;
  return { uploadUrl, publicUrl };
}

export async function deleteR2Object(config: R2Config, key: string): Promise<void> {
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const region = 'auto';
  const service = 's3';
  const { amzDate, dateStamp } = getAmzDate();
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const payloadHash = sha256Hex('');
  const uri = canonicalUri(config.bucketName, key);

  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = ['DELETE', uri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const res = await fetch(`https://${host}${uri}`, {
    method: 'DELETE',
    headers: {
      Host: host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: authorization,
    },
  });

  if (!res.ok && res.status !== 404 && res.status !== 204) {
    throw new Error(`Falha ao apagar objeto no Cloudflare R2 (HTTP ${res.status}).`);
  }
}
