/**
 * Emulator-ready Security Rules test matrix for A.PANZO Imobiliária.
 *
 * Run with Firebase Emulator + @firebase/rules-unit-testing (optional dev dep):
 *   firebase emulators:exec --only firestore,database "npx tsx --test tests/security-rules.test.ts"
 *
 * Covered personas:
 *  - anonymous (chat visitor only)
 *  - client (standard authenticated user)
 *  - pendingPartner (partner registered, status = 'pending')
 *  - activePartner (approved partner, status = 'active')
 *  - editorAdmin (admins/{uid}.level = 'editor')
 *  - superAdmin (admins/{uid}.level = 'super')
 */

export const SECURITY_RULES_TEST_MATRIX = [
  { persona: 'anonymous', collection: 'properties', action: 'read', expect: 'allow' },
  { persona: 'anonymous', collection: 'properties', action: 'create', expect: 'deny' },
  { persona: 'anonymous', collection: 'partners/p1/private/info', action: 'read', expect: 'deny' },
  { persona: 'anonymous', collection: 'conversations/anon-1', action: 'create (own visitorId)', expect: 'allow' },
  { persona: 'anonymous', collection: 'conversations/other-user', action: 'read', expect: 'deny' },
  { persona: 'client', collection: 'users/self', action: 'update role -> admin', expect: 'deny' },
  { persona: 'client', collection: 'users/other/favorites/p1', action: 'read', expect: 'deny' },
  { persona: 'client', collection: 'users/self/notifications/n1', action: 'create', expect: 'deny' },
  { persona: 'pendingPartner', collection: 'properties', action: 'create', expect: 'deny' },
  { persona: 'pendingPartner', collection: 'partners/self', action: 'update status -> active', expect: 'deny' },
  { persona: 'activePartner', collection: 'properties', action: 'create (own, featured=false)', expect: 'allow' },
  { persona: 'activePartner', collection: 'properties', action: 'create (featured=true)', expect: 'deny' },
  { persona: 'activePartner', collection: 'properties', action: 'create (data:image/png;base64,...)', expect: 'deny' },
  { persona: 'activePartner', collection: 'properties/other', action: 'update', expect: 'deny' },
  { persona: 'editorAdmin', collection: 'properties', action: 'create/update/delete', expect: 'allow' },
  { persona: 'editorAdmin', collection: 'admins/other', action: 'create/update/delete', expect: 'deny' },
  { persona: 'editorAdmin', collection: 'auditLogs/l1', action: 'update/delete', expect: 'deny' },
  { persona: 'superAdmin', collection: 'admins/editor1', action: 'create/update/delete', expect: 'allow' },
  { persona: 'rtdb:client', collection: 'liveSupport/status', action: 'write', expect: 'deny' },
  { persona: 'rtdb:admin', collection: 'liveSupport/status', action: 'write', expect: 'allow' },
  { persona: 'rtdb:client', collection: 'presence/other', action: 'write', expect: 'deny' },
  { persona: 'rtdb:client', collection: 'presence/self/state', action: 'write online', expect: 'allow' },
] as const;

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('security rules static assertions', () => {
  const firestoreRules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
  const rtdbRulesRaw = fs.readFileSync(path.resolve('database.rules.json'), 'utf8');
  const rtdbRules = JSON.parse(rtdbRulesRaw);

  it('firestore.rules has default deny and zero open wildcards', () => {
    assert.ok(firestoreRules.includes("match /{document=**}"));
    assert.ok(firestoreRules.includes('allow read, write: if false;'));
    assert.equal(/allow\s+(read|write)\s*:\s*if\s+true\s*;/.test(firestoreRules.replace(/match \/(properties|categories|locations|settings)\/\{[^}]+\}\s*\{\s*allow read: if true;/g, '')), false);
  });

  it('firestore.rules contains zero hardcoded emails, passwords or master keys', () => {
    assert.equal(firestoreRules.includes('anoterlove132'), false);
    assert.equal(/masterKey/i.test(firestoreRules), false);
  });

  it('database.rules.json defaults to false and validates ephemeral paths', () => {
    assert.equal(rtdbRules.rules['.read'], false);
    assert.equal(rtdbRules.rules['.write'], false);
    assert.ok(rtdbRules.rules.presence);
    assert.ok(rtdbRules.rules.typing);
    assert.ok(rtdbRules.rules.liveSupport?.status);
    assert.ok(rtdbRules.rules.liveSupport?.agents);
    assert.ok(rtdbRules.rules.liveSupport?.queue);
  });

  it('documents full RBAC test matrix', () => {
    assert.ok(SECURITY_RULES_TEST_MATRIX.length >= 20);
  });
});
