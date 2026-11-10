/**
 * =========================================================================
 * A.PANZO IMOBILIÁRIA — SERVIÇO DE DADOS & ARMAZENAMENTO DESACOPLADO
 * =========================================================================
 *
 * Arquitetura de Alto Desempenho e Zero Dependências Externas:
 * - Operação instantânea no navegador via LocalStorage e Reatividade Event-Driven.
 * - Zero bloqueios, zero travamentos de rede, latência de 0ms.
 * - Pronto para ser editado no VS Code e rodar com `npm run dev`.
 * - Pronto para receber nova base de dados paga (Postgres, Supabase, etc.)
 *   através do schema `/database_schema.sql` e configuração em `dbConfig.ts`.
 */

import {
  Property,
  Category,
  LocationConfig,
  SiteSettings,
  Conversation,
  Message,
  Favorite,
  PropertyAlert,
  AlertNotification,
  PartnerProfile,
  DealType,
  PropertyCondition,
  PropertyStatus,
} from '../types';
import { DEFAULT_CATEGORIES, ANGOLA_LOCATIONS, DEFAULT_SITE_SETTINGS } from './defaultData';
import { batchUploadPropertyPhotos, UploadProgressInfo } from './mediaUtils';

// Chaves de armazenamento persistente no navegador
const STORAGE_KEYS = {
  PROPERTIES: 'apanzo_clean_properties_v1',
  CATEGORIES: 'apanzo_clean_categories_v1',
  LOCATIONS: 'apanzo_clean_locations_v1',
  SETTINGS: 'apanzo_clean_settings_v1',
  PARTNERS: 'apanzo_clean_partners_v1',
  FAVORITES: 'apanzo_clean_favorites_v1',
  ALERTS: 'apanzo_clean_alerts_v1',
  NOTIFICATIONS: 'apanzo_clean_notifications_v1',
  CONVERSATIONS: 'apanzo_clean_conversations_v1',
  MESSAGES: 'apanzo_clean_messages_v1',
  USERS: 'apanzo_clean_users_v1',
};

// Limpeza de chaves legadas e antigas para garantir reset total dos imóveis
(function cleanLegacyStorage() {
  if (typeof window === 'undefined') return;
  try {
    const legacyKeys = [
      'apanzo_cached_properties_v4',
      'apanzo_cached_properties_v3',
      'apanzo_cached_properties_v2',
      'apanzo_cached_properties_v1',
      'apanzo_properties_cache',
      'apanzo_properties',
    ];
    legacyKeys.forEach((k) => localStorage.removeItem(k));
  } catch {}
})();

// Helpers seguros de LocalStorage
function getStorageItem<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function setStorageItem<T>(key: string, data: T): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (err) {
    console.warn(`[Storage] Erro ao gravar chave ${key}:`, err);
  }
}

// Reatividade em memória e Event Emitters para atualização em tempo real na UI
type Listener<T> = (data: T) => void;
const propertyListeners = new Set<Listener<Property[]>>();
const conversationListeners = new Set<Listener<Conversation[]>>();
const messageListeners = new Map<string, Set<Listener<Message[]>>>();
const favoriteListeners = new Map<string, Set<Listener<{ id: string; propertyId: string }[]>>>();
const alertListeners = new Map<string, Set<Listener<PropertyAlert[]>>>();
const notificationListeners = new Map<string, Set<Listener<AlertNotification[]>>>();

// Estado inicial: Catálogo de imóveis resetado (limpo, 0 imóveis) conforme solicitação do utilizador
let memoryProperties: Property[] = getStorageItem<Property[]>(STORAGE_KEYS.PROPERTIES, []);

function notifyProperties(props: Property[]) {
  memoryProperties = props;
  setStorageItem(STORAGE_KEYS.PROPERTIES, props);
  propertyListeners.forEach((fn) => {
    try {
      fn(props);
    } catch (e) {
      console.warn('Erro em listener de imóveis:', e);
    }
  });
}

function notifyConversations(convs: Conversation[]) {
  setStorageItem(STORAGE_KEYS.CONVERSATIONS, convs);
  conversationListeners.forEach((fn) => {
    try {
      fn(convs);
    } catch (e) {
      console.warn('Erro em listener de conversas:', e);
    }
  });
}

function notifyMessages(conversationId: string, msgs: Message[]) {
  const allMessages = getStorageItem<Record<string, Message[]>>(STORAGE_KEYS.MESSAGES, {});
  allMessages[conversationId] = msgs;
  setStorageItem(STORAGE_KEYS.MESSAGES, allMessages);

  const listeners = messageListeners.get(conversationId);
  if (listeners) {
    listeners.forEach((fn) => {
      try {
        fn(msgs);
      } catch (e) {
        console.warn('Erro em listener de mensagens:', e);
      }
    });
  }
}

export const dbService = {
  /**
   * Verifica se o usuário é administrador
   * Admins reconhecidos: email mestre anoterlove132@gmail.com ou utilizador com role 'admin'
   */
  async checkIsAdmin(email: string, _userId?: string): Promise<boolean> {
    if (!email) return false;
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail === 'anoterlove132@gmail.com') return true;

    const users = getStorageItem<any[]>(STORAGE_KEYS.USERS, []);
    const found = users.find((u) => u.email && u.email.toLowerCase() === cleanEmail);
    return Boolean(found && (found.role === 'admin' || found.isAdmin));
  },

  /**
   * Categorias de Imóveis
   */
  async getCategories(): Promise<Category[]> {
    const list = getStorageItem<Category[]>(STORAGE_KEYS.CATEGORIES, []);
    if (!list || list.length === 0) {
      setStorageItem(STORAGE_KEYS.CATEGORIES, DEFAULT_CATEGORIES);
      return DEFAULT_CATEGORIES;
    }
    return list.filter((c) => c.isActive !== false).sort((a, b) => (a.order || 0) - (b.order || 0));
  },

  async saveCategory(category: Category): Promise<void> {
    const list = getStorageItem<Category[]>(STORAGE_KEYS.CATEGORIES, DEFAULT_CATEGORIES);
    const index = list.findIndex((c) => c.id === category.id);
    if (index >= 0) {
      list[index] = { ...list[index], ...category };
    } else {
      list.push(category);
    }
    setStorageItem(STORAGE_KEYS.CATEGORIES, list);
  },

  async deleteCategory(id: string): Promise<void> {
    const list = getStorageItem<Category[]>(STORAGE_KEYS.CATEGORIES, DEFAULT_CATEGORIES);
    const filtered = list.filter((c) => c.id !== id);
    setStorageItem(STORAGE_KEYS.CATEGORIES, filtered);
  },

  /**
   * Localizações (Províncias e Municípios de Angola)
   */
  async getLocations(): Promise<LocationConfig[]> {
    const list = getStorageItem<LocationConfig[]>(STORAGE_KEYS.LOCATIONS, []);
    if (!list || list.length === 0) {
      setStorageItem(STORAGE_KEYS.LOCATIONS, ANGOLA_LOCATIONS);
      return ANGOLA_LOCATIONS;
    }
    return list.sort((a, b) => (a.order || 0) - (b.order || 0));
  },

  async saveLocation(location: LocationConfig): Promise<void> {
    const list = getStorageItem<LocationConfig[]>(STORAGE_KEYS.LOCATIONS, ANGOLA_LOCATIONS);
    const index = list.findIndex((l) => l.id === location.id);
    if (index >= 0) {
      list[index] = { ...list[index], ...location };
    } else {
      list.push(location);
    }
    setStorageItem(STORAGE_KEYS.LOCATIONS, list);
  },

  async deleteLocation(id: string): Promise<void> {
    const list = getStorageItem<LocationConfig[]>(STORAGE_KEYS.LOCATIONS, ANGOLA_LOCATIONS);
    const filtered = list.filter((l) => l.id !== id);
    setStorageItem(STORAGE_KEYS.LOCATIONS, filtered);
  },

  /**
   * Configurações Gerais do Site (Letreiros, Contactos, Missão/Visão)
   */
  async getSiteSettings(): Promise<SiteSettings> {
    const settings = getStorageItem<SiteSettings | null>(STORAGE_KEYS.SETTINGS, null);
    if (!settings) {
      setStorageItem(STORAGE_KEYS.SETTINGS, DEFAULT_SITE_SETTINGS);
      return DEFAULT_SITE_SETTINGS;
    }
    return { ...DEFAULT_SITE_SETTINGS, ...settings };
  },

  async updateSiteSettings(partial: Partial<SiteSettings>): Promise<void> {
    const current = await this.getSiteSettings();
    const merged: SiteSettings = {
      ...current,
      ...partial,
      updatedAt: new Date().toISOString(),
    };
    setStorageItem(STORAGE_KEYS.SETTINGS, merged);
  },

  /**
   * Catálogo de Imóveis (Operação Instantânea, 0ms de Latência)
   */
  async getProperties(): Promise<Property[]> {
    return memoryProperties;
  },

  /**
   * Subscrição Reativa em Tempo Real para Catálogo de Imóveis
   */
  subscribeProperties(
    onUpdate: (properties: Property[]) => void,
    _onError?: (error: Error) => void
  ): () => void {
    propertyListeners.add(onUpdate);
    // Notifica imediatamente com os dados em memória
    onUpdate(memoryProperties);

    // Sincronização entre abas do mesmo navegador
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === STORAGE_KEYS.PROPERTIES && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) {
            memoryProperties = parsed;
            onUpdate(memoryProperties);
          }
        } catch {}
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', handleStorageChange);
    }

    return () => {
      propertyListeners.delete(onUpdate);
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', handleStorageChange);
      }
    };
  },

  async getPropertyById(id: string): Promise<Property | null> {
    return memoryProperties.find((p) => p.id === id) || null;
  },

  async addProperty(
    propertyData: Omit<Property, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ): Promise<string> {
    const id = propertyData.id || `prop-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const fullProp: Property = {
      ...propertyData,
      id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    return this.saveProperty(fullProp);
  },

  async updateProperty(id: string, propertyData: Partial<Property>): Promise<void> {
    const existing = await this.getPropertyById(id);
    const merged: Property = existing
      ? {
          ...existing,
          ...propertyData,
          id,
          updatedAt: new Date().toISOString(),
        }
      : {
          id,
          title: propertyData.title || '',
          code: propertyData.code || `AP-${Math.floor(1000 + Math.random() * 9000)}`,
          dealType: propertyData.dealType || 'venda',
          category: propertyData.category || '',
          categoryName: propertyData.categoryName || '',
          price: Number(propertyData.price || 0),
          currency: propertyData.currency || 'AOA',
          isNegotiable: Boolean(propertyData.isNegotiable),
          province: propertyData.province || 'Luanda',
          municipality: propertyData.municipality || 'Luanda',
          neighborhood: propertyData.neighborhood || '',
          addressReference: propertyData.addressReference,
          area: Number(propertyData.area || 0),
          bedrooms: Number(propertyData.bedrooms || 0),
          bathrooms: Number(propertyData.bathrooms || 0),
          parkingSpaces: Number(propertyData.parkingSpaces || 0),
          condition: propertyData.condition || 'usado',
          status: propertyData.status || 'disponivel',
          isFeatured: Boolean(propertyData.isFeatured),
          features: propertyData.features || [],
          description: propertyData.description || '',
          images: propertyData.images || [],
          videoUrl: propertyData.videoUrl || null,
          hasVideo: Boolean(propertyData.hasVideo),
          viewsCount: Number(propertyData.viewsCount || 0),
          publishedBy: propertyData.publishedBy || 'A.PANZO Imobiliária',
          partnerCompanyName: propertyData.partnerCompanyName,
          partnerId: propertyData.partnerId,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

    await this.saveProperty(merged);
  },

  async deleteProperty(id: string): Promise<void> {
    const nextList = memoryProperties.filter((p) => p.id !== id);
    notifyProperties(nextList);
  },

  async incrementPropertyViews(id: string): Promise<void> {
    const nextList = memoryProperties.map((p) => {
      if (p.id === id) {
        return { ...p, viewsCount: (p.viewsCount || 0) + 1 };
      }
      return p;
    });
    notifyProperties(nextList);
  },

  async saveProperty(property: Property): Promise<string> {
    const id = property.id || `prop-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const code = property.code?.trim() || `AP-${Math.floor(1000 + Math.random() * 9000)}`;
    const nowIso = new Date().toISOString();

    const finalized: Property = {
      ...property,
      id,
      code,
      createdAt: property.createdAt || nowIso,
      updatedAt: nowIso,
      publishedBy: property.publishedBy || 'A.PANZO Imobiliária',
    };

    const nextList = [...memoryProperties];
    const index = nextList.findIndex((p) => p.id === id);
    if (index >= 0) {
      nextList[index] = finalized;
    } else {
      nextList.unshift(finalized);
    }

    notifyProperties(nextList);
    return id;
  },

  /**
   * Reseta e limpa todos os imóveis cadastrados (Solicitação explícita do utilizador)
   */
  async resetAllProperties(): Promise<void> {
    notifyProperties([]);
  },

  /**
   * Processamento e Upload de Imagens em Lote (Executado de forma segura no navegador)
   */
  async uploadBatchPropertyImages(
    files: File[] | FileList,
    onProgress?: (info: UploadProgressInfo) => void
  ): Promise<string[]> {
    const fileArray = Array.isArray(files) ? files : Array.from(files);
    return batchUploadPropertyPhotos(fileArray, onProgress);
  },

  /**
   * Portal do Parceiro / Corretores Credenciados (Área B12)
   */
  async getPartnerProfile(userId: string): Promise<PartnerProfile | null> {
    const list = getStorageItem<PartnerProfile[]>(STORAGE_KEYS.PARTNERS, []);
    return list.find((p) => p.userId === userId) || null;
  },

  async savePartnerProfile(profile: PartnerProfile): Promise<void> {
    const list = getStorageItem<PartnerProfile[]>(STORAGE_KEYS.PARTNERS, []);
    const index = list.findIndex((p) => p.id === profile.id || p.userId === profile.userId);
    const nowIso = new Date().toISOString();

    const record: PartnerProfile = {
      ...profile,
      updatedAt: nowIso,
      createdAt: profile.createdAt || nowIso,
      status: profile.status || 'pending',
    };

    if (index >= 0) {
      list[index] = { ...list[index], ...record };
    } else {
      list.unshift(record);
    }
    setStorageItem(STORAGE_KEYS.PARTNERS, list);
  },

  async getPartnerProfiles(): Promise<PartnerProfile[]> {
    return getStorageItem<PartnerProfile[]>(STORAGE_KEYS.PARTNERS, []);
  },

  async updatePartnerStatus(id: string, status: 'active' | 'pending' | 'suspended'): Promise<void> {
    const list = getStorageItem<PartnerProfile[]>(STORAGE_KEYS.PARTNERS, []);
    const index = list.findIndex((p) => p.id === id);
    if (index >= 0) {
      list[index].status = status;
      list[index].updatedAt = new Date().toISOString();
      setStorageItem(STORAGE_KEYS.PARTNERS, list);
    }
  },

  /**
   * Favoritos dos Clientes
   */
  async getUserFavorites(userId: string): Promise<Favorite[]> {
    const all = getStorageItem<Record<string, Favorite[]>>(STORAGE_KEYS.FAVORITES, {});
    return all[userId] || [];
  },

  async addFavorite(userId: string, propertyId: string): Promise<void> {
    const all = getStorageItem<Record<string, Favorite[]>>(STORAGE_KEYS.FAVORITES, {});
    const userFavs = all[userId] || [];
    if (!userFavs.some((f) => f.propertyId === propertyId)) {
      userFavs.push({
        id: `${userId}_${propertyId}`,
        userId,
        propertyId,
        createdAt: new Date().toISOString(),
      });
      all[userId] = userFavs;
      setStorageItem(STORAGE_KEYS.FAVORITES, all);

      // Notifica listeners
      const listeners = favoriteListeners.get(userId);
      if (listeners) {
        listeners.forEach((fn) => fn(userFavs.map((f) => ({ id: f.id, propertyId: f.propertyId }))));
      }
    }
  },

  async removeFavorite(userId: string, propertyId: string): Promise<void> {
    const all = getStorageItem<Record<string, Favorite[]>>(STORAGE_KEYS.FAVORITES, {});
    const userFavs = all[userId] || [];
    all[userId] = userFavs.filter((f) => f.propertyId !== propertyId);
    setStorageItem(STORAGE_KEYS.FAVORITES, all);

    const listeners = favoriteListeners.get(userId);
    if (listeners) {
      listeners.forEach((fn) => fn(all[userId].map((f) => ({ id: f.id, propertyId: f.propertyId }))));
    }
  },

  async syncLocalFavoritesToUser(userId: string, propertyIds: string[]): Promise<void> {
    for (const propId of propertyIds) {
      await this.addFavorite(userId, propId);
    }
  },

  subscribeFavorites(
    userId: string,
    onUpdate: (favs: { id: string; propertyId: string }[]) => void
  ): () => void {
    if (!favoriteListeners.has(userId)) {
      favoriteListeners.set(userId, new Set());
    }
    const set = favoriteListeners.get(userId)!;
    set.add(onUpdate);

    this.getUserFavorites(userId).then((list) => {
      onUpdate(list.map((f) => ({ id: f.id, propertyId: f.propertyId })));
    });

    return () => {
      set.delete(onUpdate);
    };
  },

  /**
   * Alertas de Imóveis (Radar Imobiliário)
   */
  async getUserAlerts(userId: string): Promise<PropertyAlert[]> {
    const all = getStorageItem<Record<string, PropertyAlert[]>>(STORAGE_KEYS.ALERTS, {});
    return all[userId] || [];
  },

  async savePropertyAlert(alert: PropertyAlert): Promise<void> {
    const all = getStorageItem<Record<string, PropertyAlert[]>>(STORAGE_KEYS.ALERTS, {});
    const list = all[alert.userId] || [];
    const index = list.findIndex((a) => a.id === alert.id);
    if (index >= 0) {
      list[index] = alert;
    } else {
      list.unshift(alert);
    }
    all[alert.userId] = list;
    setStorageItem(STORAGE_KEYS.ALERTS, all);

    const listeners = alertListeners.get(alert.userId);
    if (listeners) {
      listeners.forEach((fn) => fn(list));
    }
  },

  async deletePropertyAlert(alertId: string): Promise<void> {
    const all = getStorageItem<Record<string, PropertyAlert[]>>(STORAGE_KEYS.ALERTS, {});
    for (const userId of Object.keys(all)) {
      all[userId] = all[userId].filter((a) => a.id !== alertId);
      const listeners = alertListeners.get(userId);
      if (listeners) {
        listeners.forEach((fn) => fn(all[userId]));
      }
    }
    setStorageItem(STORAGE_KEYS.ALERTS, all);
  },

  async togglePropertyAlertActive(alertId: string, currentActive: boolean): Promise<void> {
    const all = getStorageItem<Record<string, PropertyAlert[]>>(STORAGE_KEYS.ALERTS, {});
    for (const userId of Object.keys(all)) {
      const target = all[userId].find((a) => a.id === alertId);
      if (target) {
        target.active = !currentActive;
        const listeners = alertListeners.get(userId);
        if (listeners) {
          listeners.forEach((fn) => fn(all[userId]));
        }
      }
    }
    setStorageItem(STORAGE_KEYS.ALERTS, all);
  },

  subscribePropertyAlerts(
    userId: string,
    onUpdate: (alerts: PropertyAlert[]) => void
  ): () => void {
    if (!alertListeners.has(userId)) {
      alertListeners.set(userId, new Set());
    }
    const set = alertListeners.get(userId)!;
    set.add(onUpdate);

    this.getUserAlerts(userId).then((list) => onUpdate(list));

    return () => {
      set.delete(onUpdate);
    };
  },

  matchesAlert(property: Property, alert: PropertyAlert): boolean {
    if (!alert.active) return false;
    if (alert.dealType !== 'todos' && property.dealType !== alert.dealType) return false;
    if (alert.category && property.category !== alert.category) return false;
    if (alert.province && property.province.toLowerCase() !== alert.province.toLowerCase()) return false;
    if (alert.municipality && property.municipality.toLowerCase() !== alert.municipality.toLowerCase()) return false;
    if (alert.bedrooms && alert.bedrooms !== 'todos') {
      const bCount = Number(alert.bedrooms.replace('+', ''));
      if (alert.bedrooms.includes('+')) {
        if (property.bedrooms < bCount) return false;
      } else {
        if (property.bedrooms !== bCount) return false;
      }
    }
    if (alert.minPrice !== '' && property.price < Number(alert.minPrice)) return false;
    if (alert.maxPrice !== '' && property.price > Number(alert.maxPrice)) return false;
    if (alert.keyword) {
      const kw = alert.keyword.toLowerCase();
      const inTitle = property.title.toLowerCase().includes(kw);
      const inDesc = property.description.toLowerCase().includes(kw);
      const inNeigh = (property.neighborhood || '').toLowerCase().includes(kw);
      if (!inTitle && !inDesc && !inNeigh) return false;
    }
    return true;
  },

  /**
   * Notificações de Alertas de Imóveis
   */
  async createAlertNotification(notif: AlertNotification): Promise<void> {
    const all = getStorageItem<Record<string, AlertNotification[]>>(STORAGE_KEYS.NOTIFICATIONS, {});
    const list = all[notif.userId] || [];
    if (!list.some((n) => n.id === notif.id)) {
      list.unshift(notif);
      all[notif.userId] = list;
      setStorageItem(STORAGE_KEYS.NOTIFICATIONS, all);

      const listeners = notificationListeners.get(notif.userId);
      if (listeners) {
        listeners.forEach((fn) => fn(list));
      }
    }
  },

  async markNotificationRead(notificationId: string): Promise<void> {
    const all = getStorageItem<Record<string, AlertNotification[]>>(STORAGE_KEYS.NOTIFICATIONS, {});
    for (const userId of Object.keys(all)) {
      const target = all[userId].find((n) => n.id === notificationId);
      if (target) {
        target.read = true;
        const listeners = notificationListeners.get(userId);
        if (listeners) {
          listeners.forEach((fn) => fn(all[userId]));
        }
      }
    }
    setStorageItem(STORAGE_KEYS.NOTIFICATIONS, all);
  },

  async markAllNotificationsRead(userId: string, unreadIds: string[]): Promise<void> {
    const all = getStorageItem<Record<string, AlertNotification[]>>(STORAGE_KEYS.NOTIFICATIONS, {});
    const list = all[userId] || [];
    list.forEach((n) => {
      if (unreadIds.includes(n.id)) {
        n.read = true;
      }
    });
    setStorageItem(STORAGE_KEYS.NOTIFICATIONS, all);

    const listeners = notificationListeners.get(userId);
    if (listeners) {
      listeners.forEach((fn) => fn(list));
    }
  },

  async deleteNotification(notificationId: string): Promise<void> {
    const all = getStorageItem<Record<string, AlertNotification[]>>(STORAGE_KEYS.NOTIFICATIONS, {});
    for (const userId of Object.keys(all)) {
      all[userId] = all[userId].filter((n) => n.id !== notificationId);
      const listeners = notificationListeners.get(userId);
      if (listeners) {
        listeners.forEach((fn) => fn(all[userId]));
      }
    }
    setStorageItem(STORAGE_KEYS.NOTIFICATIONS, all);
  },

  subscribeAlertNotifications(
    userId: string,
    onUpdate: (notifs: AlertNotification[]) => void
  ): () => void {
    if (!notificationListeners.has(userId)) {
      notificationListeners.set(userId, new Set());
    }
    const set = notificationListeners.get(userId)!;
    set.add(onUpdate);

    const all = getStorageItem<Record<string, AlertNotification[]>>(STORAGE_KEYS.NOTIFICATIONS, {});
    onUpdate(all[userId] || []);

    return () => {
      set.delete(onUpdate);
    };
  },

  /**
   * Chat Online e Mensagens de Atendimento
   */
  async saveConversation(conv: Conversation): Promise<void> {
    const list = getStorageItem<Conversation[]>(STORAGE_KEYS.CONVERSATIONS, []);
    const index = list.findIndex((c) => c.id === conv.id);
    if (index >= 0) {
      list[index] = { ...list[index], ...conv, lastMessageAt: new Date().toISOString() };
    } else {
      list.unshift({ ...conv, lastMessageAt: new Date().toISOString() });
    }
    notifyConversations(list);
  },

  async saveMessage(msg: Message): Promise<void> {
    const allMessages = getStorageItem<Record<string, Message[]>>(STORAGE_KEYS.MESSAGES, {});
    const list = allMessages[msg.conversationId] || [];
    list.push(msg);
    notifyMessages(msg.conversationId, list);
  },

  subscribeConversations(
    onUpdate: (conversations: Conversation[]) => void,
    _onError?: (err: Error) => void
  ): () => void {
    conversationListeners.add(onUpdate);
    const list = getStorageItem<Conversation[]>(STORAGE_KEYS.CONVERSATIONS, []);
    onUpdate(list);

    return () => {
      conversationListeners.delete(onUpdate);
    };
  },

  subscribeMessages(
    conversationId: string,
    onUpdate: (messages: Message[]) => void,
    _onError?: (err: Error) => void
  ): () => void {
    if (!messageListeners.has(conversationId)) {
      messageListeners.set(conversationId, new Set());
    }
    const set = messageListeners.get(conversationId)!;
    set.add(onUpdate);

    const all = getStorageItem<Record<string, Message[]>>(STORAGE_KEYS.MESSAGES, {});
    onUpdate(all[conversationId] || []);

    return () => {
      set.delete(onUpdate);
    };
  },

  async markConversationRead(conversationId: string, isAdminRole: boolean): Promise<void> {
    const list = getStorageItem<Conversation[]>(STORAGE_KEYS.CONVERSATIONS, []);
    const target = list.find((c) => c.id === conversationId);
    if (target) {
      if (isAdminRole) {
        target.unreadByAdmin = 0;
      } else {
        target.unreadByUser = 0;
      }
      notifyConversations(list);
    }
  },

  async sendAdminReply(
    conversationId: string,
    adminNameOrText: string,
    possibleReplyText?: string
  ): Promise<void> {
    const senderName = possibleReplyText ? adminNameOrText : 'Equipa A.PANZO';
    const replyText = possibleReplyText ? possibleReplyText : adminNameOrText;

    const msgId = `msg-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    await this.saveMessage({
      id: msgId,
      conversationId,
      sender: 'admin',
      senderName,
      text: replyText,
      timestamp: new Date().toISOString(),
      read: true,
    });

    const list = getStorageItem<Conversation[]>(STORAGE_KEYS.CONVERSATIONS, []);
    const target = list.find((c) => c.id === conversationId);
    if (target) {
      target.lastMessage = replyText;
      target.lastMessageAt = new Date().toISOString();
      target.unreadByUser = (target.unreadByUser || 0) + 1;
      notifyConversations(list);
    }
  },

  async sendClientMessage(
    conversationId: string,
    visitorId: string,
    clientName: string,
    clientPhone: string,
    text: string,
    propertyPayload?: { id: string; title: string }
  ): Promise<void> {
    await this.saveConversation({
      id: conversationId,
      visitorId,
      clientName,
      clientPhone,
      lastMessage: text,
      lastMessageAt: new Date().toISOString(),
      unreadByAdmin: 1,
      unreadByUser: 0,
      propertyInterestId: propertyPayload?.id,
      propertyTitle: propertyPayload?.title,
      createdAt: new Date().toISOString(),
    });

    await this.saveMessage({
      id: `msg-${Date.now()}`,
      conversationId,
      sender: 'user',
      senderName: clientName,
      text,
      timestamp: new Date().toISOString(),
      read: false,
    });
  },

  /**
   * Registra e sincroniza login de usuário no sistema
   */
  async recordUserLogin(
    uid: string,
    email: string,
    displayName: string,
    photoUrl: string
  ): Promise<void> {
    const users = getStorageItem<any[]>(STORAGE_KEYS.USERS, []);
    const index = users.findIndex((u) => u.uid === uid);
    const nowIso = new Date().toISOString();
    const role = email && email.toLowerCase() === 'anoterlove132@gmail.com' ? 'admin' : 'user';

    const record = {
      uid,
      email,
      displayName,
      photoUrl,
      role,
      lastLoginAt: nowIso,
      updatedAt: nowIso,
    };

    if (index >= 0) {
      users[index] = { ...users[index], ...record };
    } else {
      users.push({ ...record, createdAt: nowIso });
    }
    setStorageItem(STORAGE_KEYS.USERS, users);
  },

  /**
   * Exportação completa de backup da base de dados em arquivo JSON
   */
  exportDatabaseBackup(): void {
    if (typeof window === 'undefined') return;
    try {
      const backupData = {
        exportedAt: new Date().toISOString(),
        site: 'A.PANZO Imobiliária',
        properties: memoryProperties,
        categories: getStorageItem(STORAGE_KEYS.CATEGORIES, DEFAULT_CATEGORIES),
        locations: getStorageItem(STORAGE_KEYS.LOCATIONS, ANGOLA_LOCATIONS),
        settings: getStorageItem(STORAGE_KEYS.SETTINGS, DEFAULT_SITE_SETTINGS),
        partners: getStorageItem(STORAGE_KEYS.PARTNERS, []),
        conversations: getStorageItem(STORAGE_KEYS.CONVERSATIONS, []),
      };

      const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `backup_apanzo_imobiliaria_${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error('Erro ao exportar backup:', e);
    }
  },

  /**
   * Carrega imóveis de demonstração (opcional para o administrador testar o catálogo)
   */
  loadDemoProperties(): void {
    const demo: Property[] = [
      {
        id: 'prop-demo-1',
        code: 'AP-1001',
        title: 'Vivenda V4 Moderna com Piscina no Talatona',
        dealType: 'venda',
        category: 'casas-t4',
        categoryName: 'Casas T4',
        price: 250000000,
        currency: 'AOA',
        isNegotiable: true,
        province: 'Luanda',
        municipality: 'Talatona',
        neighborhood: 'Condomínio Palmeiras',
        addressReference: 'Próximo ao Belas Shopping',
        area: 450,
        bedrooms: 4,
        bathrooms: 5,
        parkingSpaces: 3,
        condition: 'novo',
        status: 'disponivel',
        isFeatured: true,
        features: ['Piscina Privada', 'Gerador Elétrico / PT Próprio', 'Segurança 24h / Guarita', 'Cozinha Equipada', 'Ar Condicionado'],
        description: 'Magnífica vivenda V4 em condomínio fechado de alto padrão no Talatona. Acabamentos modernos, suíte master com closet, área de lazer privativa com churrasqueira e piscina.',
        images: [
          'https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=1200&q=80',
          'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1200&q=80',
          'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=1200&q=80',
        ],
        videoUrl: null,
        hasVideo: false,
        viewsCount: 142,
        publishedBy: 'A.PANZO Imobiliária',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'prop-demo-2',
        code: 'AP-1002',
        title: 'Apartamento T3 com Vista Mar na Marginal de Luanda',
        dealType: 'arrendamento',
        category: 'apartamentos',
        categoryName: 'Apartamentos',
        price: 1800000,
        currency: 'AOA',
        isNegotiable: false,
        province: 'Luanda',
        municipality: 'Luanda (Ingombota)',
        neighborhood: 'Marginal',
        addressReference: 'Edifício Panorâmico Baía',
        area: 185,
        bedrooms: 3,
        bathrooms: 3,
        parkingSpaces: 2,
        condition: 'novo',
        status: 'disponivel',
        isFeatured: true,
        features: ['Varanda com Vista', 'Segurança 24h / Guarita', 'Ar Condicionado', 'Mobilado', 'Garagem Coberta'],
        description: 'Excelente apartamento T3 totalmente mobilado e equipado na Marginal de Luanda. Varanda panorâmica com vista deslumbrante sobre a Baía de Luanda.',
        images: [
          'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=1200&q=80',
          'https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fit=crop&w=1200&q=80',
        ],
        videoUrl: null,
        hasVideo: false,
        viewsCount: 98,
        publishedBy: 'A.PANZO Imobiliária',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
    notifyProperties(demo);
  },
};

export default dbService;
