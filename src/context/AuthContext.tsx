import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInAnonymously,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth } from '../lib/firebase';
import { dbService } from '../lib/dbService';
import { stopPresenceTracking } from '../lib/rtdbService';
import { sanitizeEmail, sanitizeText } from '../lib/sanitizer';
import type { AdminLevel, AdminRecord, PartnerProfile, UserProfile } from '../types';

export interface PartnerSignupData {
  companyName: string;
  nif: string;
  technicalResponsible: string;
  email: string;
  password?: string;
  phone: string;
  address: string;
  province?: string;
  municipality?: string;
  validationDocuments: string;
}

interface AuthContextType {
  currentUser: User | null;
  userProfile: UserProfile | null;
  adminRecord: AdminRecord | null;
  adminLevel: AdminLevel | null;
  partnerProfile: PartnerProfile | null;
  loading: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isPartner: boolean; // Active approved partner ONLY
  isPartnerPending: boolean;
  isEmailVerified: boolean;
  authError: string | null;
  clearAuthError: () => void;
  // Compatible method names used across existing UI
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (name: string, email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  registerPartner: (data: PartnerSignupData) => Promise<void>;
  // Canonical aliases
  loginWithEmail: (email: string, password: string) => Promise<void>;
  signupClient: (email: string, password: string, name: string) => Promise<void>;
  signupPartner: (data: PartnerSignupData & { password: string }) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  ensureAnonymousSession: () => Promise<User>;
  sendPasswordReset: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshPartnerProfile: () => Promise<PartnerProfile | null>;
  refreshClaimsAndProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser utilizado dentro de um AuthProvider');
  return ctx;
};

function mapAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'E-mail ou senha incorretos.';
    case 'auth/email-already-in-use':
      return 'Este e-mail já está registado. Tente iniciar sessão.';
    case 'auth/weak-password':
      return 'A senha deve ter pelo menos 6 caracteres.';
    case 'auth/invalid-email':
      return 'Endereço de e-mail inválido.';
    case 'auth/too-many-requests':
      return 'Demasiadas tentativas. Aguarde alguns minutos e tente novamente.';
    case 'auth/network-request-failed':
      return 'Erro de rede. Verifique a sua ligação à internet.';
    default:
      return err instanceof Error ? err.message : 'Erro de autenticação.';
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [adminRecord, setAdminRecord] = useState<AdminRecord | null>(null);
  const [adminLevel, setAdminLevel] = useState<AdminLevel | null>(null);
  const [partnerProfile, setPartnerProfile] = useState<PartnerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const loadRoleState = useCallback(async (user: User) => {
    if (user.isAnonymous) {
      setUserProfile(null);
      setAdminRecord(null);
      setAdminLevel(null);
      setPartnerProfile(null);
      return;
    }

    // 1. Check Custom Claims on Firebase ID Token
    let claimLevel: AdminLevel | null = null;
    try {
      const tokenResult = await user.getIdTokenResult();
      const claims = tokenResult.claims;
      if (claims.adminRole === 'super' || claims.adminRole === 'editor') {
        claimLevel = claims.adminRole;
      } else if (claims.admin === true) {
        claimLevel = 'editor';
      }
    } catch {
      claimLevel = null;
    }

    // 2. Check authoritative Firestore /admins/{uid} and /partners/{uid}
    const [profile, adminDoc, partnerDoc] = await Promise.all([
      dbService.getUserProfile(user.uid),
      dbService.getAdminRecord(user.uid),
      dbService.getPartnerProfile(user.uid),
    ]);

    setUserProfile(profile);
    setAdminRecord(adminDoc);
    setAdminLevel(adminDoc?.active ? adminDoc.level : claimLevel);
    setPartnerProfile(partnerDoc);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      if (user) {
        if (!user.isAnonymous) {
          dbService.recordUserLogin(user).catch(() => undefined);
        }
        await loadRoleState(user);
      } else {
        setUserProfile(null);
        setAdminRecord(null);
        setAdminLevel(null);
        setPartnerProfile(null);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, [loadRoleState]);

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      setAuthError(null);
      try {
        const cred = await signInWithEmailAndPassword(auth, sanitizeEmail(email), password);
        await dbService.recordUserLogin(cred.user);
        await loadRoleState(cred.user);
      } catch (err) {
        const msg = mapAuthError(err);
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    [loadRoleState]
  );

  const signUpWithEmail = useCallback(
    async (name: string, email: string, password: string) => {
      setAuthError(null);
      try {
        const cleanName = sanitizeText(name);
        const cred = await createUserWithEmailAndPassword(auth, sanitizeEmail(email), password);
        if (cleanName) {
          await updateProfile(cred.user, { displayName: cleanName });
        }
        await sendEmailVerification(cred.user).catch(() => undefined);
        await dbService.recordUserLogin(cred.user);
        await loadRoleState(cred.user);
      } catch (err) {
        const msg = mapAuthError(err);
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    [loadRoleState]
  );

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, provider);
      await dbService.recordUserLogin(cred.user);
      await loadRoleState(cred.user);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') {
        throw err;
      }
      const msg = mapAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, [loadRoleState]);

  const registerPartner = useCallback(
    async (data: PartnerSignupData) => {
      setAuthError(null);
      let user = auth.currentUser;
      if (!user || user.isAnonymous) {
        if (!data.password || data.password.length < 6) {
          throw new Error('Inicie sessão ou informe uma senha com pelo menos 6 caracteres.');
        }
        const cred = await createUserWithEmailAndPassword(
          auth,
          sanitizeEmail(data.email),
          data.password
        );
        user = cred.user;
        if (data.companyName) {
          await updateProfile(user, { displayName: sanitizeText(data.companyName) });
        }
        await sendEmailVerification(user).catch(() => undefined);
      }

      // ALWAYS created as pending / unverified — only Super Admin approves!
      await dbService.savePartnerProfile(
        {
          companyName: sanitizeText(data.companyName),
          nif: sanitizeText(data.nif),
          technicalResponsible: sanitizeText(data.technicalResponsible),
          email: sanitizeEmail(data.email || user.email || ''),
          phone: sanitizeText(data.phone),
          address: sanitizeText(data.address),
          province: sanitizeText(data.province || ''),
          municipality: sanitizeText(data.municipality || ''),
          validationDocuments: sanitizeText(data.validationDocuments),
          status: 'pending',
          verified: false,
        },
        user.uid
      );

      await dbService.recordUserLogin(user);
      await loadRoleState(user);
    },
    [loadRoleState]
  );

  const ensureAnonymousSession = useCallback(async (): Promise<User> => {
    if (auth.currentUser) return auth.currentUser;
    const cred = await signInAnonymously(auth);
    return cred.user;
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    const cleanEmail = sanitizeEmail(email);
    if (!cleanEmail) throw new Error('Informe um e-mail válido.');
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
    } catch (err) {
      throw new Error(mapAuthError(err));
    }
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser || auth.currentUser.isAnonymous) return;
    await sendEmailVerification(auth.currentUser);
  }, []);

  const signOut = useCallback(async () => {
    await stopPresenceTracking();
    await firebaseSignOut(auth);
    setCurrentUser(null);
    setUserProfile(null);
    setAdminRecord(null);
    setAdminLevel(null);
    setPartnerProfile(null);
    setAuthError(null);
  }, []);

  const refreshPartnerProfile = useCallback(async (): Promise<PartnerProfile | null> => {
    if (!auth.currentUser || auth.currentUser.isAnonymous) return null;
    const profile = await dbService.getPartnerProfile(auth.currentUser.uid);
    setPartnerProfile(profile);
    return profile;
  }, []);

  const refreshClaimsAndProfile = useCallback(async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.getIdToken(true).catch(() => undefined);
    await loadRoleState(auth.currentUser);
  }, [loadRoleState]);

  const isAdmin = Boolean(adminLevel === 'super' || adminLevel === 'editor');
  const isSuperAdmin = adminLevel === 'super';
  const isPartner = Boolean(partnerProfile && partnerProfile.status === 'active');
  const isPartnerPending = Boolean(partnerProfile && partnerProfile.status === 'pending');
  const isEmailVerified = Boolean(currentUser?.emailVerified);

  const value: AuthContextType = {
    currentUser,
    userProfile,
    adminRecord,
    adminLevel,
    partnerProfile,
    loading,
    isAdmin,
    isSuperAdmin,
    isPartner,
    isPartnerPending,
    isEmailVerified,
    authError,
    clearAuthError,
    signInWithEmail,
    signUpWithEmail,
    signInWithGoogle,
    signOut,
    registerPartner,
    loginWithEmail: signInWithEmail,
    signupClient: (email, password, name) => signUpWithEmail(name, email, password),
    signupPartner: registerPartner,
    loginWithGoogle: signInWithGoogle,
    logout: signOut,
    ensureAnonymousSession,
    sendPasswordReset,
    resendVerificationEmail,
    refreshPartnerProfile,
    refreshClaimsAndProfile,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
