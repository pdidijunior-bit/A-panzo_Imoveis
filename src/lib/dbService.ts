import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type {
  AdminRecord,
  AlertNotification,
  AuditLog,
  Category,
  Conversation,
  ConversationStatus,
  Favorite,
  FilterState,
  Lead,
  LocationConfig,
  MediaItem,
  Message,
  MessageSenderRole,
  PartnerProfile,
  PartnerStatus,
  Property,
  PropertyAlert,
  SiteSettings,
  UserProfile,
} from '../types';
import {
  ANGOLA_LOCATIONS,
  DEFAULT_CATEGORIES,
  DEFAULT_SITE_SETTINGS,
} from './defaultData';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  mapDocToAlert,
  mapDocToCategory,
  mapDocToConversation,
  mapDocToLocation,
  mapDocToMessage,
  mapDocToNotification,
  mapDocToPartner,
  mapDocToProperty,
  mapDocToSettings,
  mapPropertyToFirestore,
  normalizeCode,
  timestampToIso,
} from './firestoreMappers';
import { sanitizeEmail, sanitizePhone, sanitizeText } from './sanitizer';
import {
  uploadPropertyImagesToR2,
  type UploadItemProgress,
} from './uploadClient';
import { downloadLocalBackupJson } from './backupExport';

const CACHE_TTL_MS = 5 * 60 * 1000;

let categoriesCache: { data: Category[]; expiresAt: number } | null = null;
let locationsCache: { data: LocationConfig[]; expiresAt: number } | null = null;
let settingsCache: { data: SiteSettings; expiresAt: number } | null = null;

function invalidateMetadataCache(scope?: 'categories' | 'locations' | 'settings'): void {
  if (!scope || scope === 'categories') categoriesCache = null;
  if (!scope || scope === 'locations') locationsCache = null;
  if (!scope || scope === 'settings') settingsCache = null;
}

export interface PropertiesPageResult {
  items: Property[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export const dbService = {
  // ==========================================
  // 1. PROPERTIES (Firestore + Pagination)
  // ==========================================
  subscribeProperties(
    callback: (properties: Property[]) => void,
    onError?: (err: Error) => void,
    maxItems = 60
  ): () => void {
    const q = query(
      collection(db, 'properties'),
      orderBy('createdAt', 'desc'),
      limit(Math.min(Math.max(maxItems, 1), 100))
    );

    return onSnapshot(
      q,
      (snapshot) => {
        const items = snapshot.docs.map((d) =>
          mapDocToProperty(d.id, d.data() as Record<string, unknown>)
        );
        callback(items);
      },
      (error) => {
        console.warn('[Firestore] Erro ao subscrever imóveis:', error);
        callback([]);
        onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    );
  },

  async getPropertiesPage(
    filters?: Partial<FilterState>,
    cursorDoc?: QueryDocumentSnapshot<DocumentData> | null,
    pageSize = 12
  ): Promise<PropertiesPageResult> {
    try {
      const constraints: QueryConstraint[] = [];
      if (filters?.dealType && filters.dealType !== 'todos') {
        constraints.push(where('dealType', '==', filters.dealType));
      }
      if (filters?.category && filters.category !== 'todas' && filters.category !== 'todos') {
        constraints.push(where('category', '==', filters.category));
      }
      if (filters?.province && filters.province !== 'todas') {
        constraints.push(where('province', '==', filters.province));
      }
      constraints.push(orderBy('createdAt', 'desc'));
      if (cursorDoc) {
        constraints.push(startAfter(cursorDoc));
      }
      constraints.push(limit(pageSize + 1));

      const snap = await getDocs(query(collection(db, 'properties'), ...constraints));
      const hasMore = snap.docs.length > pageSize;
      const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
      const items = docs.map((d) =>
        mapDocToProperty(d.id, d.data() as Record<string, unknown>)
      );
      return {
        items,
        lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
        hasMore,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'properties');
    }
  },

  async getPropertyById(id: string): Promise<Property | null> {
    if (!id) return null;
    try {
      const snap = await getDoc(doc(db, 'properties', id));
      if (!snap.exists()) return null;
      return mapDocToProperty(snap.id, snap.data() as Record<string, unknown>);
    } catch (error) {
      console.warn('[Firestore] Falha ao ler imóvel:', id, error);
      return null;
    }
  },

  async saveProperty(
    data: Partial<Property>,
    id?: string
  ): Promise<string> {
    const user = auth.currentUser;
    if (!user || user.isAnonymous) {
      throw new Error('Sessão autenticada necessária para gravar imóveis.');
    }

    const docId = id?.trim() || doc(collection(db, 'properties')).id;
    const ref = doc(db, 'properties', docId);
    let preserveOwnerUid: string | undefined;
    let existingPartnerId: string | undefined;
    let existingPartnerCompany: string | undefined;
    let existingPublishedBy: string | undefined;
    let existingPublishedByName: string | undefined;
    let isUpdate = false;

    if (id) {
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists()) {
        isUpdate = true;
        const existing = existingSnap.data() as Record<string, unknown>;
        preserveOwnerUid = typeof existing.ownerUid === 'string' ? existing.ownerUid : undefined;
        existingPartnerId = typeof existing.partnerId === 'string' ? existing.partnerId : undefined;
        existingPartnerCompany =
          typeof existing.partnerCompanyName === 'string' ? existing.partnerCompanyName : undefined;
        existingPublishedBy =
          typeof existing.publishedBy === 'string' ? existing.publishedBy : undefined;
        existingPublishedByName =
          typeof existing.publishedByName === 'string' ? existing.publishedByName : undefined;
      }
    }

    const payload = mapPropertyToFirestore(
      {
        ...data,
        code: normalizeCode(data.code),
        partnerId: data.partnerId !== undefined ? data.partnerId : existingPartnerId,
        partnerCompanyName:
          data.partnerCompanyName !== undefined
            ? data.partnerCompanyName
            : existingPartnerCompany,
        publishedBy: data.publishedBy !== undefined ? data.publishedBy : existingPublishedBy || user.uid,
        publishedByName:
          data.publishedByName !== undefined
            ? data.publishedByName
            : existingPublishedByName || user.displayName || user.email || '',
      },
      {
        preserveOwnerUid,
        fallbackOwnerUid: user.uid,
      }
    );

    try {
      if (isUpdate) {
        await setDoc(
          ref,
          {
            ...payload,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } else {
        await setDoc(ref, {
          ...payload,
          viewsCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      return docId;
    } catch (error) {
      handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, `properties/${docId}`);
    }
  },

  async deleteProperty(id: string): Promise<void> {
    if (!id) return;
    try {
      await deleteDoc(doc(db, 'properties', id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `properties/${id}`);
    }
  },

  async incrementPropertyViews(id: string): Promise<void> {
    if (!id || !auth.currentUser) return;
    try {
      await updateDoc(doc(db, 'properties', id), {
        viewsCount: increment(1),
      });
    } catch {
      // View counter is best-effort and never blocks UX
    }
  },

  async resetAllProperties(): Promise<void> {
    const snap = await getDocs(query(collection(db, 'properties'), limit(400)));
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  },

  async loadDemoProperties(): Promise<void> {
    throw new Error(
      'Dados de demonstração desativados em produção. Publique imóveis reais com imagens no Cloudflare R2.'
    );
  },

  async triggerAlertNotifications(propertyId: string): Promise<number> {
    const user = auth.currentUser;
    if (!user || user.isAnonymous) return 0;
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/properties/notify-alerts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ propertyId }),
      });
      if (!res.ok) return 0;
      const data = (await res.json()) as { notifiedCount?: number };
      return Number(data.notifiedCount || 0);
    } catch {
      return 0;
    }
  },

  async uploadBatchPropertyImages(
    files: FileList | File[],
    propertyId: string,
    existingCount = 0,
    onProgress?: (progress: UploadItemProgress) => void
  ): Promise<{ uploaded: MediaItem[]; failed: { fileName: string; error: string }[] }> {
    return uploadPropertyImagesToR2({ files, propertyId, existingCount, onProgress });
  },

  async hasPropertyReferences(params: {
    categorySlug?: string;
    province?: string;
  }): Promise<boolean> {
    const constraints: QueryConstraint[] = [];
    if (params.categorySlug) {
      constraints.push(where('category', '==', params.categorySlug));
    }
    if (params.province) {
      constraints.push(where('province', '==', params.province));
    }
    if (constraints.length === 0) return false;
    constraints.push(limit(1));
    const snap = await getDocs(query(collection(db, 'properties'), ...constraints));
    return !snap.empty;
  },

  // ==========================================
  // 2. CATEGORIES & LOCATIONS (TTL cached)
  // ==========================================
  async getCategories(forceRefresh = false): Promise<Category[]> {
    const now = Date.now();
    if (!forceRefresh && categoriesCache && categoriesCache.expiresAt > now) {
      return categoriesCache.data;
    }
    try {
      const snap = await getDocs(query(collection(db, 'categories'), orderBy('order', 'asc')));
      const data = snap.empty
        ? DEFAULT_CATEGORIES
        : snap.docs.map((d) => mapDocToCategory(d.id, d.data() as Record<string, unknown>));
      categoriesCache = { data, expiresAt: now + CACHE_TTL_MS };
      return data;
    } catch (error) {
      console.warn('[Firestore] Usando categorias padrão devido a erro de leitura:', error);
      return DEFAULT_CATEGORIES;
    }
  },

  async saveCategory(category: Partial<Category>, id?: string): Promise<string> {
    const slug = sanitizeText(category.slug || '')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const docId = id?.trim() || slug || `cat-${Date.now()}`;
    try {
      await setDoc(
        doc(db, 'categories', docId),
        {
          name: sanitizeText(category.name || ''),
          slug: slug || docId,
          type: category.type || 'residential',
          icon: sanitizeText(category.icon || 'Home'),
          order: Number(category.order ?? 99),
          isActive: category.isActive !== false,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      invalidateMetadataCache('categories');
      return docId;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `categories/${docId}`);
    }
  },

  async deleteCategory(id: string): Promise<void> {
    try {
      await deleteDoc(doc(db, 'categories', id));
      invalidateMetadataCache('categories');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `categories/${id}`);
    }
  },

  async getLocations(forceRefresh = false): Promise<LocationConfig[]> {
    const now = Date.now();
    if (!forceRefresh && locationsCache && locationsCache.expiresAt > now) {
      return locationsCache.data;
    }
    try {
      const snap = await getDocs(query(collection(db, 'locations'), orderBy('order', 'asc')));
      const data = snap.empty
        ? ANGOLA_LOCATIONS
        : snap.docs.map((d) => mapDocToLocation(d.id, d.data() as Record<string, unknown>));
      locationsCache = { data, expiresAt: now + CACHE_TTL_MS };
      return data;
    } catch (error) {
      console.warn('[Firestore] Usando localizações padrão devido a erro de leitura:', error);
      return ANGOLA_LOCATIONS;
    }
  },

  async saveLocation(location: Partial<LocationConfig>, id?: string): Promise<string> {
    const docId =
      id?.trim() ||
      `loc-${sanitizeText(location.province || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')}`;
    try {
      await setDoc(
        doc(db, 'locations', docId),
        {
          province: sanitizeText(location.province || ''),
          municipalities: Array.isArray(location.municipalities)
            ? location.municipalities.map((m) => sanitizeText(m)).filter(Boolean)
            : [],
          order: Number(location.order ?? 99),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      invalidateMetadataCache('locations');
      return docId;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `locations/${docId}`);
    }
  },

  async deleteLocation(id: string): Promise<void> {
    try {
      await deleteDoc(doc(db, 'locations', id));
      invalidateMetadataCache('locations');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `locations/${id}`);
    }
  },

  // ==========================================
  // 3. SITE SETTINGS (settings/public)
  // ==========================================
  async getSiteSettings(forceRefresh = false): Promise<SiteSettings> {
    const now = Date.now();
    if (!forceRefresh && settingsCache && settingsCache.expiresAt > now) {
      return settingsCache.data;
    }
    try {
      const snap = await getDoc(doc(db, 'settings', 'public'));
      const data = snap.exists()
        ? mapDocToSettings(snap.id, snap.data() as Record<string, unknown>)
        : DEFAULT_SITE_SETTINGS;
      settingsCache = { data, expiresAt: now + CACHE_TTL_MS };
      return data;
    } catch (error) {
      console.warn('[Firestore] Usando configurações padrão devido a erro de leitura:', error);
      return DEFAULT_SITE_SETTINGS;
    }
  },

  async updateSiteSettings(settings: Partial<SiteSettings>): Promise<void> {
    try {
      await setDoc(
        doc(db, 'settings', 'public'),
        {
          ...settings,
          id: 'public',
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      invalidateMetadataCache('settings');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'settings/public');
    }
  },

  // ==========================================
  // 4. USERS & ADMINS (RBAC without hardcode)
  // ==========================================
  async recordUserLogin(user: {
    uid: string;
    email?: string | null;
    displayName?: string | null;
    photoURL?: string | null;
    emailVerified?: boolean;
    providerData?: { providerId: string }[];
  }): Promise<void> {
    if (!user?.uid) return;
    try {
      const userRef = doc(db, 'users', user.uid);
      const existing = await getDoc(userRef);
      const baseData: Record<string, unknown> = {
        uid: user.uid,
        email: sanitizeEmail(user.email || ''),
        displayName: sanitizeText(user.displayName || 'Cliente'),
        photoURL: user.photoURL || '',
        emailVerified: Boolean(user.emailVerified),
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (!existing.exists()) {
        baseData.role = 'client';
        baseData.createdAt = serverTimestamp();
      }
      await setDoc(userRef, baseData, { merge: true });
    } catch (error) {
      console.warn('[Firestore] Falha ao atualizar perfil de utilizador:', error);
    }
  },

  async getUserProfile(uid: string): Promise<UserProfile | null> {
    if (!uid) return null;
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      if (!snap.exists()) return null;
      const d = snap.data() as Record<string, unknown>;
      return {
        uid: snap.id,
        displayName: String(d.displayName || ''),
        email: String(d.email || ''),
        phone: typeof d.phone === 'string' ? d.phone : undefined,
        photoURL: typeof d.photoURL === 'string' ? d.photoURL : undefined,
        role: d.role === 'admin' || d.role === 'partner' ? d.role : 'client',
        emailVerified: Boolean(d.emailVerified),
        createdAt: timestampToIso(d.createdAt),
        updatedAt: timestampToIso(d.updatedAt),
        lastLoginAt: d.lastLoginAt ? timestampToIso(d.lastLoginAt) : undefined,
      };
    } catch {
      return null;
    }
  },

  async getAdminRecord(uid: string): Promise<AdminRecord | null> {
    if (!uid) return null;
    try {
      const snap = await getDoc(doc(db, 'admins', uid));
      if (!snap.exists()) return null;
      const d = snap.data() as Record<string, unknown>;
      if (d.active === false) return null;
      return {
        uid: snap.id,
        level: d.level === 'super' ? 'super' : 'editor',
        displayName: typeof d.displayName === 'string' ? d.displayName : undefined,
        email: typeof d.email === 'string' ? d.email : undefined,
        active: d.active !== false,
        createdAt: timestampToIso(d.createdAt),
        updatedAt: timestampToIso(d.updatedAt),
        createdBy: typeof d.createdBy === 'string' ? d.createdBy : undefined,
      };
    } catch {
      return null;
    }
  },

  async checkIsAdmin(uid?: string): Promise<boolean> {
    const targetUid = uid || auth.currentUser?.uid;
    if (!targetUid) return false;
    const record = await this.getAdminRecord(targetUid);
    return Boolean(record && record.active);
  },

  async getAdmins(): Promise<AdminRecord[]> {
    try {
      const snap = await getDocs(collection(db, 'admins'));
      return snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          uid: d.id,
          level: data.level === 'super' ? 'super' : 'editor',
          displayName: typeof data.displayName === 'string' ? data.displayName : undefined,
          email: typeof data.email === 'string' ? data.email : undefined,
          active: data.active !== false,
          createdAt: timestampToIso(data.createdAt),
          updatedAt: timestampToIso(data.updatedAt),
          createdBy: typeof data.createdBy === 'string' ? data.createdBy : undefined,
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'admins');
    }
  },

  // ==========================================
  // 5. PARTNERS (Public + Private subdoc)
  // ==========================================
  async getPartnerProfile(userId: string): Promise<PartnerProfile | null> {
    if (!userId) return null;
    try {
      const snap = await getDoc(doc(db, 'partners', userId));
      if (!snap.exists()) return null;
      const base = mapDocToPartner(snap.id, snap.data() as Record<string, unknown>);
      try {
        const privSnap = await getDoc(doc(db, 'partners', userId, 'private', 'info'));
        if (privSnap.exists()) {
          const p = privSnap.data() as Record<string, unknown>;
          return {
            ...base,
            nif: String(p.nif || base.nif),
            email: String(p.email || base.email),
            phone: String(p.phone || base.phone),
            address: String(p.address || base.address),
            validationDocuments: String(p.validationDocuments || base.validationDocuments),
            technicalResponsible: String(p.technicalResponsible || base.technicalResponsible),
          };
        }
      } catch {
        // Private subdoc not readable by non-owner / non-admin
      }
      return base;
    } catch {
      return null;
    }
  },

  async getPartnerProfiles(): Promise<PartnerProfile[]> {
    try {
      const snap = await getDocs(
        query(collection(db, 'partners'), orderBy('createdAt', 'desc'), limit(100))
      );
      const profiles = await Promise.all(
        snap.docs.map(async (d) => {
          const base = mapDocToPartner(d.id, d.data() as Record<string, unknown>);
          try {
            const privSnap = await getDoc(doc(db, 'partners', d.id, 'private', 'info'));
            if (privSnap.exists()) {
              const p = privSnap.data() as Record<string, unknown>;
              return {
                ...base,
                nif: String(p.nif || base.nif),
                email: String(p.email || base.email),
                phone: String(p.phone || base.phone),
                address: String(p.address || base.address),
                validationDocuments: String(p.validationDocuments || base.validationDocuments),
                technicalResponsible: String(p.technicalResponsible || base.technicalResponsible),
              };
            }
          } catch {
            // Non-admin caller
          }
          return base;
        })
      );
      return profiles;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'partners');
    }
  },

  async savePartnerProfile(
    profile: Partial<PartnerProfile>,
    userId: string
  ): Promise<void> {
    if (!userId) throw new Error('Utilizador inválido.');
    const partnerRef = doc(db, 'partners', userId);
    const privateRef = doc(db, 'partners', userId, 'private', 'info');

    try {
      const existingSnap = await getDoc(partnerRef);
      const isNew = !existingSnap.exists();
      const currentStatus: PartnerStatus = isNew
        ? 'pending'
        : ((existingSnap.data()?.status as PartnerStatus) || 'pending');

      // Public-safe partner summary (no NIF / raw docs exposed publicly)
      const publicPayload: Record<string, unknown> = {
        userId,
        companyName: sanitizeText(profile.companyName || ''),
        province: sanitizeText(profile.province || ''),
        municipality: sanitizeText(profile.municipality || ''),
        technicalResponsible: sanitizeText(profile.technicalResponsible || ''),
        updatedAt: serverTimestamp(),
      };
      if (isNew) {
        publicPayload.status = 'pending';
        publicPayload.verified = false;
        publicPayload.createdAt = serverTimestamp();
      } else {
        publicPayload.status = currentStatus;
        publicPayload.verified = currentStatus === 'active';
      }

      const privatePayload: Record<string, unknown> = {
        partnerId: userId,
        nif: sanitizeText(profile.nif || ''),
        email: sanitizeEmail(profile.email || ''),
        phone: sanitizePhone(profile.phone || ''),
        address: sanitizeText(profile.address || ''),
        validationDocuments: sanitizeText(profile.validationDocuments || ''),
        technicalResponsible: sanitizeText(profile.technicalResponsible || ''),
        updatedAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      batch.set(partnerRef, publicPayload, { merge: true });
      batch.set(privateRef, privatePayload, { merge: true });
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `partners/${userId}`);
    }
  },

  async updatePartnerStatus(
    userId: string,
    status: PartnerStatus,
    reason?: string
  ): Promise<{ claimsSynced: boolean; warning?: string }> {
    const user = auth.currentUser;
    if (!user) throw new Error('Sessão expirada.');

    let claimsSynced = false;
    let warning: string | undefined;

    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/set-role', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'set_partner_status',
          targetUid: userId,
          status,
          reason,
        }),
      });
      if (res.ok) {
        claimsSynced = true;
        return { claimsSynced };
      }
      if (res.status !== 503) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || `Erro HTTP ${res.status} ao atualizar parceiro.`);
      }
      warning =
        'Estado atualizado no Firestore. Configure FIREBASE_CLIENT_EMAIL e FIREBASE_PRIVATE_KEY na Vercel para sincronizar Custom Claims automaticamente.';
    } catch (err) {
      if (err instanceof Error && !err.message.includes('Failed to fetch')) {
        warning = err.message;
      }
    }

    try {
      await setDoc(
        doc(db, 'partners', userId),
        {
          status,
          verified: status === 'active',
          rejectionReason: sanitizeText(reason || ''),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      return { claimsSynced, warning };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `partners/${userId}`);
    }
  },

  // ==========================================
  // 6. REAL-TIME CHAT (conversations + messages)
  // ==========================================
  subscribeConversations(
    callback: (conversations: Conversation[]) => void,
    limitCount = 25
  ): () => void {
    const q = query(
      collection(db, 'conversations'),
      orderBy('lastMessageAt', 'desc'),
      limit(Math.min(limitCount, 50))
    );
    return onSnapshot(
      q,
      (snap) => {
        callback(
          snap.docs.map((d) =>
            mapDocToConversation(d.id, d.data() as Record<string, unknown>)
          )
        );
      },
      (err) => {
        console.warn('[Firestore] Erro ao subscrever conversas:', err);
        callback([]);
      }
    );
  },

  subscribeMessages(
    conversationId: string,
    callback: (messages: Message[]) => void,
    limitCount = 50
  ): () => void {
    if (!conversationId) {
      callback([]);
      return () => undefined;
    }
    const q = query(
      collection(db, 'conversations', conversationId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(limitCount)
    );
    return onSnapshot(
      q,
      (snap) => {
        callback(
          snap.docs.map((d) =>
            mapDocToMessage(d.id, conversationId, d.data() as Record<string, unknown>)
          )
        );
      },
      (err) => {
        console.warn('[Firestore] Erro ao subscrever mensagens:', err);
        callback([]);
      }
    );
  },

  async findOrCreateConversation(params: {
    visitorId: string;
    clientName: string;
    clientPhone?: string;
    clientEmail?: string;
    propertyId?: string;
    propertyCode?: string;
    propertyTitle?: string;
  }): Promise<string> {
    const q = query(
      collection(db, 'conversations'),
      where('visitorId', '==', params.visitorId),
      orderBy('lastMessageAt', 'desc'),
      limit(1)
    );
    try {
      const snap = await getDocs(q);
      const openDoc = snap.docs.find((d) => d.data().status !== 'closed');
      if (openDoc) {
        return openDoc.id;
      }
    } catch {
      // Proceed to create a new conversation document
    }

    const ref = doc(collection(db, 'conversations'));
    await setDoc(ref, {
      visitorId: params.visitorId,
      displayName: sanitizeText(params.clientName || 'Cliente'),
      clientName: sanitizeText(params.clientName || 'Cliente'),
      clientPhone: sanitizePhone(params.clientPhone || ''),
      clientEmail: sanitizeEmail(params.clientEmail || ''),
      status: 'open' as ConversationStatus,
      lastMessage: '',
      lastMessageAt: serverTimestamp(),
      unreadByAdmin: 0,
      unreadByClient: 0,
      unreadByUser: 0,
      propertyId: params.propertyId || '',
      propertyInterestId: params.propertyId || '',
      propertyCode: sanitizeText(params.propertyCode || ''),
      propertyTitle: sanitizeText(params.propertyTitle || ''),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  },

  async sendClientMessage(params: {
    conversationId: string;
    visitorId: string;
    clientName: string;
    clientPhone?: string;
    text: string;
    propertyId?: string;
    propertyTitle?: string;
    propertyCode?: string;
    botReplyText?: string;
  }): Promise<string> {
    const cleanText = sanitizeText(params.text);
    if (!cleanText) throw new Error('A mensagem não pode estar vazia.');

    let convId = params.conversationId;
    if (!convId) {
      convId = await this.findOrCreateConversation({
        visitorId: params.visitorId,
        clientName: params.clientName,
        clientPhone: params.clientPhone,
        propertyId: params.propertyId,
        propertyCode: params.propertyCode,
        propertyTitle: params.propertyTitle,
      });
    }

    const convRef = doc(db, 'conversations', convId);
    const msgRef = doc(collection(db, 'conversations', convId, 'messages'));
    const batch = writeBatch(db);

    batch.set(msgRef, {
      conversationId: convId,
      sender: 'user',
      senderRole: 'client' as MessageSenderRole,
      senderUid: params.visitorId,
      senderName: sanitizeText(params.clientName || 'Cliente'),
      text: cleanText,
      read: false,
      createdAt: serverTimestamp(),
      timestamp: serverTimestamp(),
    });

    batch.set(
      convRef,
      {
        visitorId: params.visitorId,
        displayName: sanitizeText(params.clientName || 'Cliente'),
        clientName: sanitizeText(params.clientName || 'Cliente'),
        clientPhone: sanitizePhone(params.clientPhone || ''),
        lastMessage: cleanText,
        lastMessageAt: serverTimestamp(),
        unreadByAdmin: increment(1),
        propertyId: params.propertyId || '',
        propertyInterestId: params.propertyId || '',
        propertyCode: sanitizeText(params.propertyCode || ''),
        propertyTitle: sanitizeText(params.propertyTitle || ''),
        status: 'open' as ConversationStatus,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    if (params.botReplyText) {
      const botMsgRef = doc(collection(db, 'conversations', convId, 'messages'));
      batch.set(botMsgRef, {
        conversationId: convId,
        sender: 'admin',
        senderRole: 'bot' as MessageSenderRole,
        senderUid: 'assistant-v1',
        senderName: 'Assistente A.PANZO',
        text: sanitizeText(params.botReplyText),
        read: false,
        createdAt: serverTimestamp(),
        timestamp: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
      return convId;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `conversations/${convId}`);
    }
  },

  async sendAdminReply(
    conversationId: string,
    text: string,
    adminName = 'Consultor A.PANZO'
  ): Promise<void> {
    const cleanText = sanitizeText(text);
    if (!cleanText || !conversationId) return;
    const convRef = doc(db, 'conversations', conversationId);
    const msgRef = doc(collection(db, 'conversations', conversationId, 'messages'));
    const batch = writeBatch(db);
    batch.set(msgRef, {
      conversationId,
      sender: 'admin',
      senderRole: 'admin' as MessageSenderRole,
      senderUid: auth.currentUser?.uid || '',
      senderName: sanitizeText(adminName),
      text: cleanText,
      read: false,
      createdAt: serverTimestamp(),
      timestamp: serverTimestamp(),
    });
    batch.set(
      convRef,
      {
        lastMessage: cleanText,
        lastMessageAt: serverTimestamp(),
        unreadByAdmin: 0,
        unreadByClient: increment(1),
        unreadByUser: increment(1),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `conversations/${conversationId}/messages`);
    }
  },

  async markConversationRead(
    conversationId: string,
    reader: 'admin' | 'client' | 'user'
  ): Promise<void> {
    if (!conversationId) return;
    try {
      await updateDoc(doc(db, 'conversations', conversationId), {
        ...(reader === 'admin'
          ? { unreadByAdmin: 0 }
          : { unreadByClient: 0, unreadByUser: 0 }),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-critical
    }
  },

  async updateConversationStatus(
    conversationId: string,
    status: ConversationStatus
  ): Promise<void> {
    if (!conversationId) return;
    await updateDoc(doc(db, 'conversations', conversationId), {
      status,
      updatedAt: serverTimestamp(),
    });
  },

  // ==========================================
  // 7. LEADS
  // ==========================================
  async saveLead(lead: Omit<Lead, 'id' | 'createdAt' | 'status'>): Promise<string> {
    try {
      const ref = await addDoc(collection(db, 'leads'), {
        name: sanitizeText(lead.name),
        phone: sanitizePhone(lead.phone),
        email: sanitizeEmail(lead.email || ''),
        message: sanitizeText(lead.message || ''),
        source: lead.source,
        propertyId: lead.propertyId || '',
        propertyCode: sanitizeText(lead.propertyCode || ''),
        propertyTitle: sanitizeText(lead.propertyTitle || ''),
        partnerId: lead.partnerId || '',
        ownerUid: lead.ownerUid || '',
        userUid: auth.currentUser?.uid || lead.userUid || '',
        status: 'new',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return ref.id;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'leads');
    }
  },

  async getLeads(limitCount = 50): Promise<Lead[]> {
    try {
      const snap = await getDocs(
        query(collection(db, 'leads'), orderBy('createdAt', 'desc'), limit(limitCount))
      );
      return snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          name: String(data.name || ''),
          phone: String(data.phone || ''),
          email: typeof data.email === 'string' ? data.email : undefined,
          message: typeof data.message === 'string' ? data.message : undefined,
          source:
            data.source === 'chat' || data.source === 'whatsapp' || data.source === 'contact_form'
              ? data.source
              : 'property_modal',
          propertyId: typeof data.propertyId === 'string' ? data.propertyId : undefined,
          propertyCode: typeof data.propertyCode === 'string' ? data.propertyCode : undefined,
          propertyTitle: typeof data.propertyTitle === 'string' ? data.propertyTitle : undefined,
          partnerId: typeof data.partnerId === 'string' ? data.partnerId : undefined,
          ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : undefined,
          userUid: typeof data.userUid === 'string' ? data.userUid : undefined,
          status:
            data.status === 'contacted' || data.status === 'qualified' || data.status === 'closed'
              ? data.status
              : 'new',
          createdAt: timestampToIso(data.createdAt),
          updatedAt: data.updatedAt ? timestampToIso(data.updatedAt) : undefined,
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'leads');
    }
  },

  async updateLeadStatus(leadId: string, status: Lead['status']): Promise<void> {
    await updateDoc(doc(db, 'leads', leadId), {
      status,
      updatedAt: serverTimestamp(),
    });
  },

  // ==========================================
  // 8. FAVORITES (users/{uid}/favorites)
  // ==========================================
  subscribeFavorites(
    userId: string,
    callback: (favorites: Favorite[]) => void
  ): () => void {
    if (!userId) {
      callback([]);
      return () => undefined;
    }
    const q = query(collection(db, 'users', userId, 'favorites'), limit(200));
    return onSnapshot(
      q,
      (snap) => {
        callback(
          snap.docs.map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              userId,
              propertyId: String(data.propertyId || d.id),
              createdAt: timestampToIso(data.createdAt),
            };
          })
        );
      },
      () => callback([])
    );
  },

  async addFavorite(userId: string, propertyId: string): Promise<void> {
    if (!userId || !propertyId) return;
    try {
      await setDoc(doc(db, 'users', userId, 'favorites', propertyId), {
        userId,
        propertyId,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${userId}/favorites/${propertyId}`);
    }
  },

  async removeFavorite(userId: string, propertyId: string): Promise<void> {
    if (!userId || !propertyId) return;
    try {
      await deleteDoc(doc(db, 'users', userId, 'favorites', propertyId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${userId}/favorites/${propertyId}`);
    }
  },

  async syncLocalFavoritesToUser(userId: string, propertyIds: string[]): Promise<void> {
    if (!userId || propertyIds.length === 0) return;
    const batch = writeBatch(db);
    propertyIds.slice(0, 100).forEach((propertyId) => {
      batch.set(
        doc(db, 'users', userId, 'favorites', propertyId),
        { userId, propertyId, createdAt: serverTimestamp() },
        { merge: true }
      );
    });
    await batch.commit();
  },

  // ==========================================
  // 9. ALERTS & NOTIFICATIONS (users/{uid}/*)
  // ==========================================
  subscribePropertyAlerts(
    userId: string,
    callback: (alerts: PropertyAlert[]) => void
  ): () => void {
    if (!userId) {
      callback([]);
      return () => undefined;
    }
    const q = query(
      collection(db, 'users', userId, 'alerts'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    return onSnapshot(
      q,
      (snap) => {
        callback(
          snap.docs.map((d) =>
            mapDocToAlert(d.id, userId, d.data() as Record<string, unknown>)
          )
        );
      },
      () => callback([])
    );
  },

  async savePropertyAlert(
    alertData: Omit<PropertyAlert, 'id' | 'createdAt'>,
    existingId?: string
  ): Promise<string> {
    const userId = alertData.userId || auth.currentUser?.uid;
    if (!userId) throw new Error('Inicie sessão para guardar alertas.');
    const docId = existingId || doc(collection(db, 'users', userId, 'alerts')).id;
    try {
      await setDoc(
        doc(db, 'users', userId, 'alerts', docId),
        {
          userId,
          name: sanitizeText(alertData.name),
          dealType: alertData.dealType || 'todos',
          category: sanitizeText(alertData.category || 'todos'),
          categoryName: sanitizeText(alertData.categoryName || ''),
          province: sanitizeText(alertData.province || 'todas'),
          municipality: sanitizeText(alertData.municipality || 'todos'),
          bedrooms: sanitizeText(alertData.bedrooms || 'todos'),
          currency: alertData.currency || 'AOA',
          minPrice: alertData.minPrice === '' ? null : Number(alertData.minPrice),
          maxPrice: alertData.maxPrice === '' ? null : Number(alertData.maxPrice),
          keyword: sanitizeText(alertData.keyword || ''),
          notifyChannel: alertData.notifyChannel || 'app',
          active: alertData.active !== false,
          ...(existingId ? {} : { createdAt: serverTimestamp() }),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      return docId;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${userId}/alerts/${docId}`);
    }
  },

  async deletePropertyAlert(alertId: string, userId?: string): Promise<void> {
    const uid = userId || auth.currentUser?.uid;
    if (!uid || !alertId) return;
    await deleteDoc(doc(db, 'users', uid, 'alerts', alertId));
  },

  async togglePropertyAlertActive(
    alertId: string,
    active: boolean,
    userId?: string
  ): Promise<void> {
    const uid = userId || auth.currentUser?.uid;
    if (!uid || !alertId) return;
    await updateDoc(doc(db, 'users', uid, 'alerts', alertId), {
      active,
      updatedAt: serverTimestamp(),
    });
  },

  subscribeAlertNotifications(
    userId: string,
    callback: (notifications: AlertNotification[]) => void
  ): () => void {
    if (!userId) {
      callback([]);
      return () => undefined;
    }
    const q = query(
      collection(db, 'users', userId, 'notifications'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    return onSnapshot(
      q,
      (snap) => {
        callback(
          snap.docs.map((d) =>
            mapDocToNotification(d.id, userId, d.data() as Record<string, unknown>)
          )
        );
      },
      () => callback([])
    );
  },

  async createAlertNotification(
    userId: string,
    notif: Omit<AlertNotification, 'id' | 'userId' | 'createdAt'>
  ): Promise<void> {
    // Client-side notifications are only allowed to be read/marked/deleted by owner;
    // server endpoint /api/properties/notify-alerts writes real cross-user notifications.
    void userId;
    void notif;
  },

  async markNotificationRead(notificationId: string, userId?: string): Promise<void> {
    const uid = userId || auth.currentUser?.uid;
    if (!uid || !notificationId) return;
    await updateDoc(doc(db, 'users', uid, 'notifications', notificationId), { read: true });
  },

  async markAllNotificationsRead(userId: string): Promise<void> {
    if (!userId) return;
    const snap = await getDocs(
      query(
        collection(db, 'users', userId, 'notifications'),
        where('read', '==', false),
        limit(100)
      )
    );
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.update(d.ref, { read: true }));
    await batch.commit();
  },

  async deleteNotification(notificationId: string, userId?: string): Promise<void> {
    const uid = userId || auth.currentUser?.uid;
    if (!uid || !notificationId) return;
    await deleteDoc(doc(db, 'users', uid, 'notifications', notificationId));
  },

  /**
   * Single authoritative alert matcher — currency-aware!
   */
  matchesAlert(property: Property, alert: PropertyAlert): boolean {
    if (!alert.active) return false;
    if (alert.dealType !== 'todos' && property.dealType !== alert.dealType) return false;
    if (alert.category && alert.category !== 'todos' && alert.category !== 'todas') {
      if (property.category !== alert.category && property.categorySlug !== alert.category) {
        return false;
      }
    }
    if (
      alert.province &&
      alert.province !== 'todas' &&
      property.province.toLowerCase() !== alert.province.toLowerCase()
    ) {
      return false;
    }
    if (
      alert.municipality &&
      alert.municipality !== 'todos' &&
      property.municipality.toLowerCase() !== alert.municipality.toLowerCase()
    ) {
      return false;
    }
    if (alert.bedrooms && alert.bedrooms !== 'todos') {
      if (alert.bedrooms === '5+') {
        if (property.bedrooms < 5) return false;
      } else if (property.bedrooms !== Number(alert.bedrooms)) {
        return false;
      }
    }
    const hasMin = alert.minPrice !== '' && alert.minPrice !== undefined && alert.minPrice !== null;
    const hasMax = alert.maxPrice !== '' && alert.maxPrice !== undefined && alert.maxPrice !== null;
    if (hasMin || hasMax) {
      const alertCurr = alert.currency || 'AOA';
      if (property.currency !== alertCurr) return false;
      if (hasMin && property.price < Number(alert.minPrice)) return false;
      if (hasMax && property.price > Number(alert.maxPrice)) return false;
    }
    if (alert.keyword && alert.keyword.trim()) {
      const kw = alert.keyword.toLowerCase().trim();
      const hay = `${property.title} ${property.neighborhood} ${property.municipality} ${property.description} ${property.code}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  },

  // ==========================================
  // 10. AUDIT LOGS (Immutable append-only)
  // ==========================================
  async logAuditAction(params: {
    action: string;
    targetType: AuditLog['targetType'];
    targetId: string;
    summary: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const user = auth.currentUser;
    if (!user || user.isAnonymous) return;
    try {
      await addDoc(collection(db, 'auditLogs'), {
        actorUid: user.uid,
        actorRole: 'admin',
        action: sanitizeText(params.action),
        targetType: params.targetType,
        targetId: sanitizeText(params.targetId),
        summary: sanitizeText(params.summary),
        metadata: params.metadata || {},
        createdAt: serverTimestamp(),
      });
    } catch {
      // Never break primary flow if audit write fails
    }
  },

  async getAuditLogs(limitCount = 50): Promise<AuditLog[]> {
    try {
      const snap = await getDocs(
        query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(limitCount))
      );
      return snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          actorUid: String(data.actorUid || ''),
          actorRole: String(data.actorRole || ''),
          action: String(data.action || ''),
          targetType: (data.targetType as AuditLog['targetType']) || 'property',
          targetId: String(data.targetId || ''),
          summary: String(data.summary || ''),
          metadata: (data.metadata as Record<string, unknown>) || undefined,
          createdAt: timestampToIso(data.createdAt),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'auditLogs');
    }
  },

  // ==========================================
  // 11. BACKUP EXPORT (Complete local keys)
  // ==========================================
  exportDatabaseBackup(): void {
    downloadLocalBackupJson();
  },
};
