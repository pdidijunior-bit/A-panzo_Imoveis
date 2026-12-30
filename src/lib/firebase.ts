import { initializeApp, getApps, getApp, type FirebaseOptions } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getDatabase, type Database } from 'firebase/database';
import appletConfig from '../../firebase-applet-config.json';

const env = typeof import.meta !== 'undefined' ? import.meta.env : undefined;

const rawDbUrl = (env?.VITE_FIREBASE_DATABASE_URL || '').trim();
const firestoreDatabaseId = (
  env?.VITE_FIREBASE_DATABASE_ID ||
  appletConfig.firestoreDatabaseId ||
  ''
).trim();

export const firebaseConfig: FirebaseOptions = {
  apiKey: env?.VITE_FIREBASE_API_KEY || appletConfig.apiKey,
  authDomain: env?.VITE_FIREBASE_AUTH_DOMAIN || appletConfig.authDomain,
  projectId: env?.VITE_FIREBASE_PROJECT_ID || appletConfig.projectId,
  storageBucket: env?.VITE_FIREBASE_STORAGE_BUCKET || appletConfig.storageBucket,
  messagingSenderId: env?.VITE_FIREBASE_MESSAGING_SENDER_ID || appletConfig.messagingSenderId,
  appId: env?.VITE_FIREBASE_APP_ID || appletConfig.appId,
  ...(rawDbUrl ? { databaseURL: rawDbUrl } : {}),
};

export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = firestoreDatabaseId
  ? getFirestore(app, firestoreDatabaseId)
  : getFirestore(app);
export { firestoreDatabaseId };

let rtdbInstance: Database | null = null;
if (rawDbUrl) {
  try {
    rtdbInstance = getDatabase(app, rawDbUrl);
  } catch (err) {
    console.warn('[RTDB] Falha ao inicializar Realtime Database:', err);
    rtdbInstance = null;
  }
}

export const rtdb: Database | null = rtdbInstance;
export const hasRtdbConfig = Boolean(rtdbInstance);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string;
    email?: string | null;
    emailVerified?: boolean;
    isAnonymous?: boolean;
    tenantId?: string | null;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const user = auth.currentUser;
  return {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: user?.uid,
      email: user?.email,
      emailVerified: user?.emailVerified,
      isAnonymous: user?.isAnonymous,
      tenantId: user?.tenantId,
      providerInfo:
        user?.providerData.map((p) => ({
          providerId: p.providerId,
          displayName: p.displayName,
          email: p.email,
          photoUrl: p.photoURL,
        })) || [],
    },
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const info = buildFirestoreErrorInfo(error, operationType, path);
  console.error('[Firestore Error]', info);
  const message =
    error instanceof Error && error.message
      ? error.message
      : 'Erro ao comunicar com a base de dados.';
  throw new Error(message);
}
