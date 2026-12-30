import { initializeApp, getApps, getApp, type FirebaseOptions } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getDatabase, type Database } from 'firebase/database';

const env = typeof import.meta !== 'undefined' ? import.meta.env : undefined;

const databaseURL = (
  env?.VITE_FIREBASE_DATABASE_URL || 'https://a-panzoimoveis-default-rtdb.firebaseio.com'
).trim();

export const firebaseConfig: FirebaseOptions = {
  apiKey: env?.VITE_FIREBASE_API_KEY || 'AIzaSyDQdoGmxgC98WGZjQjI8wq5Wd8I4q8YKQ0',
  authDomain: env?.VITE_FIREBASE_AUTH_DOMAIN || 'a-panzoimoveis.firebaseapp.com',
  projectId: env?.VITE_FIREBASE_PROJECT_ID || 'a-panzoimoveis',
  storageBucket: env?.VITE_FIREBASE_STORAGE_BUCKET || 'a-panzoimoveis.firebasestorage.app',
  messagingSenderId: env?.VITE_FIREBASE_MESSAGING_SENDER_ID || '924597826272',
  appId: env?.VITE_FIREBASE_APP_ID || '1:924597826272:web:a41509321e0e069919d685',
  ...(databaseURL ? { databaseURL } : {}),
};

export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

let rtdbInstance: Database | null = null;
if (databaseURL) {
  try {
    rtdbInstance = getDatabase(app, databaseURL);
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
