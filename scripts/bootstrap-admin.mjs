#!/usr/bin/env node
/**
 * Bootstrap seguro para promover o primeiro Super Administrador da A.PANZO.
 *
 * Uso (NUNCA coloque credenciais ou UIDs diretamente neste ficheiro):
 *   FIREBASE_PROJECT_ID=... \
 *   FIREBASE_DATABASE_ID=... \
 *   FIREBASE_CLIENT_EMAIL=... \
 *   FIREBASE_PRIVATE_KEY="..." \
 *   node scripts/bootstrap-admin.mjs --uid <FIREBASE_AUTH_UID> --level super
 */

import crypto from 'node:crypto';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--uid') out.uid = argv[++i];
    if (argv[i] === '--level') out.level = argv[++i];
  }
  return out;
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getAccessToken(clientEmail, privateKey) {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + 3600;
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: clientEmail,
      scope:
        'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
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
    throw new Error(`Falha ao obter token OAuth (${res.status}): ${await res.text()}`);
  }
  return (await res.json()).access_token;
}

async function main() {
  const { uid, level = 'super' } = parseArgs(process.argv.slice(2));
  const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const databaseId = (process.env.FIREBASE_DATABASE_ID || process.env.VITE_FIREBASE_DATABASE_ID || '(default)').trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();

  if (!uid || !/^[a-zA-Z0-9_-]{4,128}$/.test(uid)) {
    console.error('Erro: indique um UID válido com --uid <UID>');
    process.exit(1);
  }
  if (!['super', 'editor'].includes(level)) {
    console.error('Erro: --level deve ser "super" ou "editor"');
    process.exit(1);
  }
  if (!projectId || !clientEmail || !privateKey) {
    console.error(
      'Erro: defina FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL e FIREBASE_PRIVATE_KEY nas variáveis de ambiente.'
    );
    process.exit(1);
  }

  const accessToken = await getAccessToken(clientEmail, privateKey);
  const nowIso = new Date().toISOString();

  // 1. Set Custom Claims
  const claimsRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:update`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        localId: uid,
        customAttributes: JSON.stringify({ admin: true, adminRole: level }),
      }),
    }
  );
  if (!claimsRes.ok) {
    throw new Error(`Falha ao atualizar Custom Claims: ${await claimsRes.text()}`);
  }

  // 2. Write /admins/{uid}
  const fsRes = await fetch(
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/${encodeURIComponent(databaseId)}/documents/admins/${encodeURIComponent(uid)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          uid: { stringValue: uid },
          level: { stringValue: level },
          active: { booleanValue: true },
          createdAt: { stringValue: nowIso },
          updatedAt: { stringValue: nowIso },
          createdBy: { stringValue: 'bootstrap-cli' },
        },
      }),
    }
  );
  if (!fsRes.ok) {
    throw new Error(`Falha ao gravar admins/${uid}: ${await fsRes.text()}`);
  }

  console.log(`Sucesso: ${uid} promovido a admin (${level}) no projeto ${projectId}.`);
  console.log('O utilizador deve terminar sessão e voltar a iniciar sessão para renovar o token.');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
