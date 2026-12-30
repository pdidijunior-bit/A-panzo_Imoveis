import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}

let certCache: CertCache | null = null;
let serviceTokenCache: { token: string; expiresAt: number } | null = null;

export interface VerifiedFirebaseToken {
  uid: string;
  email?: string;
  emailVerified: boolean;
  isAnonymous: boolean;
  admin: boolean;
  adminRole?: 'super' | 'editor';
  partnerId?: string;
  raw: Record<string, unknown>;
}

export function getFirebaseProjectId(): string {
  return (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
}

export function getFirestoreDatabaseId(): string {
  return (
    process.env.FIREBASE_DATABASE_ID ||
    process.env.VITE_FIREBASE_DATABASE_ID ||
    '(default)'
  ).trim();
}

export function applyCorsHeaders(req: IncomingMessage, res: ServerResponse): boolean {
  const allowedRaw = (process.env.R2_ALLOWED_ORIGINS || '').trim();
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  const allowedList = allowedRaw
    ? allowedRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  if (origin && (allowedList.length === 0 || allowedList.includes(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return true;
  }
  return false;
}

export function sendJson(res: ServerResponse, statusCode: number, body: Record<string, unknown>): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export async function readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  const maybeReq = req as IncomingMessage & { body?: unknown };
  if (maybeReq.body && typeof maybeReq.body === 'object') {
    return maybeReq.body as T;
  }
  if (typeof maybeReq.body === 'string' && maybeReq.body.trim()) {
    return JSON.parse(maybeReq.body) as T;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 1024 * 1024) {
      throw new Error('Payload excede o limite de 1 MB.');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? (JSON.parse(raw) as T) : ({} as T);
}

function base64UrlDecode(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getGoogleCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error('Não foi possível obter certificados públicos do Firebase Auth.');
  }
  const certs = (await res.json()) as Record<string, string>;
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  certCache = { certs, expiresAt: now + Math.max(ttlMs, 60_000) };
  return certs;
}

export async function verifyFirebaseIdToken(req: IncomingMessage): Promise<VerifiedFirebaseToken> {
  const projectId = getFirebaseProjectId();
  if (!projectId) {
    const err = new Error('FIREBASE_PROJECT_ID não configurado no servidor.') as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    const err = new Error('Token de autenticação ausente.') as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }

  const token = match[1].trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    const err = new Error('Formato de token inválido.') as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    const err = new Error('Algoritmo de token não permitido.') as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }

  const certs = await getGoogleCerts();
  const pem = certs[header.kid];
  if (!pem) {
    const err = new Error('Chave de assinatura do token inválida.') as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const valid = verifier.verify(pem, base64UrlDecode(signatureB64));
  if (!valid) {
    const err = new Error('Assinatura do token inválida.') as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }

  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as Record<string, unknown>;
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    const err = new Error('Token expirado. Inicie sessão novamente.') as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }
  if (payload.aud !== projectId || payload.iss !== `https://securetoken.google.com/${projectId}`) {
    const err = new Error('Token emitido para outro projeto.') as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }
  if (typeof payload.sub !== 'string' || !payload.sub) {
    const err = new Error('Identificador de utilizador inválido no token.') as Error & { statusCode?: number };
    err.statusCode = 401;
    throw err;
  }

  const firebaseClaim = (payload.firebase || {}) as { sign_in_provider?: string };
  const adminRole =
    payload.adminRole === 'super' || payload.adminRole === 'editor'
      ? payload.adminRole
      : undefined;

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: payload.email_verified === true,
    isAnonymous: firebaseClaim.sign_in_provider === 'anonymous',
    admin: payload.admin === true || Boolean(adminRole),
    adminRole,
    partnerId: typeof payload.partnerId === 'string' ? payload.partnerId : undefined,
    raw: payload,
  };
}

export function hasServiceAccountConfig(): boolean {
  return Boolean(
    getFirebaseProjectId() &&
      process.env.FIREBASE_CLIENT_EMAIL?.trim() &&
      process.env.FIREBASE_PRIVATE_KEY?.trim()
  );
}

export async function getGoogleAccessToken(): Promise<string> {
  const now = Date.now();
  if (serviceTokenCache && serviceTokenCache.expiresAt > now) {
    return serviceTokenCache.token;
  }

  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  if (!clientEmail || !privateKey) {
    const err = new Error(
      'FIREBASE_CLIENT_EMAIL e FIREBASE_PRIVATE_KEY não configurados no servidor Vercel.'
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  const iat = Math.floor(now / 1000);
  const exp = iat + 3600;
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: clientEmail,
      scope:
        'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/cloud-platform',
      aud: 'https://oauth2.googleapis.com/token',
      exp,
      iat,
    })
  );

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  signer.end();
  const signature = base64UrlEncode(signer.sign(privateKey));

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claim}.${signature}`,
    }),
  });

  if (!res.ok) {
    throw new Error('Falha ao autenticar service account do Firebase no servidor.');
  }
  const data = (await res.json()) as { access_token: string; expires_in: number };
  serviceTokenCache = {
    token: data.access_token,
    expiresAt: now + Math.max((data.expires_in - 60) * 1000, 60_000),
  };
  return data.access_token;
}

export async function getFirestoreDocFields(docPath: string): Promise<Record<string, unknown> | null> {
  if (!hasServiceAccountConfig()) return null;
  const projectId = getFirebaseProjectId();
  const token = await getGoogleAccessToken();
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(getFirestoreDatabaseId())}/documents/${docPath}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Falha ao ler documento Firestore (${res.status}).`);
  }
  const data = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
  if (!data.fields) return {};
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(data.fields)) {
    out[key] = decodeFirestoreValue(val);
  }
  return out;
}

function decodeFirestoreValue(val: Record<string, unknown>): unknown {
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    const arr = (val.arrayValue as { values?: Record<string, unknown>[] }).values || [];
    return arr.map(decodeFirestoreValue);
  }
  if ('mapValue' in val) {
    const fields = (val.mapValue as { fields?: Record<string, Record<string, unknown>> }).fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

export function encodeFirestoreFields(obj: Record<string, unknown>): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    fields[k] = encodeFirestoreValue(v);
  }
  return fields;
}

function encodeFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(encodeFirestoreValue) } };
  if (typeof val === 'object') {
    return { mapValue: { fields: encodeFirestoreFields(val as Record<string, unknown>) } };
  }
  return { stringValue: String(val) };
}

export async function isSuperAdminUser(user: VerifiedFirebaseToken): Promise<boolean> {
  if (user.adminRole === 'super') return true;
  if (!hasServiceAccountConfig()) return false;
  const adminDoc = await getFirestoreDocFields(`admins/${encodeURIComponent(user.uid)}`);
  return Boolean(adminDoc && adminDoc.active !== false && adminDoc.level === 'super');
}

export async function isAnyAdminUser(user: VerifiedFirebaseToken): Promise<boolean> {
  if (user.admin || user.adminRole === 'super' || user.adminRole === 'editor') return true;
  if (!hasServiceAccountConfig()) return false;
  const adminDoc = await getFirestoreDocFields(`admins/${encodeURIComponent(user.uid)}`);
  return Boolean(adminDoc && adminDoc.active !== false && (adminDoc.level === 'super' || adminDoc.level === 'editor'));
}

export async function isActivePartnerUser(user: VerifiedFirebaseToken): Promise<boolean> {
  if (user.partnerId === user.uid) return true;
  if (!hasServiceAccountConfig()) return false;
  const partnerDoc = await getFirestoreDocFields(`partners/${encodeURIComponent(user.uid)}`);
  return Boolean(partnerDoc && partnerDoc.status === 'active');
}
