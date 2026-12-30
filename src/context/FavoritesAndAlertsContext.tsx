import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import { useAuth } from './AuthContext';
import { dbService } from '../lib/dbService';
import type { AlertNotification, Favorite, FilterState, Property, PropertyAlert } from '../types';

const GUEST_FAVORITES_KEY = 'apanzo_guest_favorites';

export type DashboardTab = 'favorites' | 'alerts' | 'notifications' | 'profile';

interface FavoritesAndAlertsContextType {
  // Favorites
  favoriteIds: string[];
  favoriteCount: number;
  favoritesCount: number;
  isFavorite: (propertyId: string) => boolean;
  toggleFavorite: (propertyOrId: string | Property) => Promise<void>;
  // Alerts & notifications
  alerts: PropertyAlert[];
  notifications: AlertNotification[];
  unreadCount: number;
  unreadNotificationsCount: number;
  saveAlert: (alert: Omit<PropertyAlert, 'id' | 'createdAt' | 'userId'>, existingId?: string) => Promise<string>;
  createAlert: (alert: Omit<PropertyAlert, 'id' | 'createdAt' | 'userId'>) => Promise<string>;
  deleteAlert: (alertId: string) => Promise<void>;
  toggleAlertActive: (alertId: string, active?: boolean) => Promise<void>;
  toggleAlert: (alertId: string, active?: boolean) => Promise<void>;
  markNotificationRead: (notificationId: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  deleteNotification: (notificationId: string) => Promise<void>;
  getMatchingPropertiesForAlert: (alert: PropertyAlert, properties: Property[]) => Property[];
  evaluateNewPropertyAgainstAlerts: (property: Property) => Promise<void>;
  // Shared modal UI controls used across Navbar, HeroSearch, PropertyDetailModal, NotificationDropdown
  isUserDashboardOpen: boolean;
  setIsUserDashboardOpen: (open: boolean) => void;
  dashboardTab: DashboardTab;
  setDashboardTab: (tab: DashboardTab) => void;
  openUserDashboard: (tab?: DashboardTab) => void;
  isCreateAlertOpen: boolean;
  setIsCreateAlertOpen: (open: boolean) => void;
  isCreateAlertModalOpen: boolean;
  setIsCreateAlertModalOpen: (open: boolean) => void;
  createAlertInitialFilters: Partial<FilterState> | null;
  prefilledAlertFilters: Partial<FilterState> | null;
  openCreateAlertModal: (initialFilters?: Partial<FilterState>) => void;
  isAuthModalOpen: boolean;
  setIsAuthModalOpen: (open: boolean) => void;
  authModalPrompt: string | undefined;
  authModalMode: 'login' | 'signup';
  authSuccessCallback: (() => void) | null;
  openAuthModal: (options?: {
    prompt?: string;
    mode?: 'login' | 'signup';
    onSuccess?: () => void;
  } | string) => void;
}

const FavoritesAndAlertsContext = createContext<FavoritesAndAlertsContextType | null>(null);

export const useFavoritesAndAlerts = () => {
  const ctx = useContext(FavoritesAndAlertsContext);
  if (!ctx) {
    throw new Error('useFavoritesAndAlerts deve ser usado dentro de FavoritesAndAlertsProvider');
  }
  return ctx;
};

function readGuestFavorites(): string[] {
  try {
    const raw = window.localStorage.getItem(GUEST_FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export const FavoritesAndAlertsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser } = useAuth();
  const isAuthenticatedUser = Boolean(currentUser && !currentUser.isAnonymous);
  const uid = isAuthenticatedUser ? currentUser!.uid : '';

  const [guestFavoriteIds, setGuestFavoriteIds] = useState<string[]>(() =>
    typeof window !== 'undefined' ? readGuestFavorites() : []
  );
  const [dbFavorites, setDbFavorites] = useState<Favorite[]>([]);
  const [alerts, setAlerts] = useState<PropertyAlert[]>([]);
  const [notifications, setNotifications] = useState<AlertNotification[]>([]);

  // Modal UI state
  const [isUserDashboardOpen, setIsUserDashboardOpen] = useState(false);
  const [dashboardTab, setDashboardTab] = useState<DashboardTab>('favorites');
  const [isCreateAlertOpen, setIsCreateAlertOpen] = useState(false);
  const [createAlertInitialFilters, setCreateAlertInitialFilters] =
    useState<Partial<FilterState> | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalPrompt, setAuthModalPrompt] = useState<string | undefined>(undefined);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'signup'>('signup');
  const [authSuccessCallback, setAuthSuccessCallback] = useState<(() => void) | null>(null);

  // Subscribe ONLY to authenticated user's private subcollections; clear completely on logout
  useEffect(() => {
    if (!uid) {
      setDbFavorites([]);
      setAlerts([]);
      setNotifications([]);
      return;
    }

    const unsubFavs = dbService.subscribeFavorites(uid, setDbFavorites);
    const unsubAlerts = dbService.subscribePropertyAlerts(uid, setAlerts);
    const unsubNotifs = dbService.subscribeAlertNotifications(uid, setNotifications);

    return () => {
      unsubFavs();
      unsubAlerts();
      unsubNotifs();
    };
  }, [uid]);

  // Isolated favoriteIds array: NEVER merge another account's local favorites after logout
  const favoriteIds = useMemo(() => {
    if (uid) return dbFavorites.map((f) => f.propertyId);
    return guestFavoriteIds;
  }, [uid, dbFavorites, guestFavoriteIds]);

  const favoriteIdSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const isFavorite = useCallback((propertyId: string) => favoriteIdSet.has(propertyId), [favoriteIdSet]);

  const toggleFavorite = useCallback(
    async (propertyOrId: string | Property) => {
      const propertyId = typeof propertyOrId === 'string' ? propertyOrId : propertyOrId?.id;
      if (!propertyId) return;
      if (uid) {
        if (favoriteIdSet.has(propertyId)) {
          await dbService.removeFavorite(uid, propertyId);
        } else {
          await dbService.addFavorite(uid, propertyId);
        }
        return;
      }

      setGuestFavoriteIds((prev) => {
        const next = prev.includes(propertyId)
          ? prev.filter((id) => id !== propertyId)
          : [...prev, propertyId];
        try {
          window.localStorage.setItem(GUEST_FAVORITES_KEY, JSON.stringify(next));
        } catch {
          // Ignore quota errors
        }
        return next;
      });
    },
    [uid, favoriteIdSet]
  );

  const openAuthModal = useCallback(
    (
      options?:
        | { prompt?: string; mode?: 'login' | 'signup'; onSuccess?: () => void }
        | string
    ) => {
      if (typeof options === 'string') {
        setAuthModalPrompt(options);
        setAuthModalMode('login');
        setAuthSuccessCallback(null);
      } else {
        setAuthModalPrompt(options?.prompt);
        setAuthModalMode(options?.mode || 'signup');
        setAuthSuccessCallback(() => options?.onSuccess || null);
      }
      setIsAuthModalOpen(true);
    },
    []
  );

  const openUserDashboard = useCallback((tab: DashboardTab = 'favorites') => {
    setDashboardTab(tab);
    setIsUserDashboardOpen(true);
  }, []);

  const openCreateAlertModal = useCallback(
    (initialFilters?: Partial<FilterState>) => {
      if (!uid) {
        openAuthModal({
          prompt: 'Crie uma conta ou inicie sessão para guardar alertas personalizados.',
          mode: 'login',
          onSuccess: () => {
            setCreateAlertInitialFilters(initialFilters || null);
            setIsCreateAlertOpen(true);
          },
        });
        return;
      }
      setCreateAlertInitialFilters(initialFilters || null);
      setIsCreateAlertOpen(true);
    },
    [uid, openAuthModal]
  );

  const saveAlert = useCallback(
    async (
      alert: Omit<PropertyAlert, 'id' | 'createdAt' | 'userId'>,
      existingId?: string
    ): Promise<string> => {
      if (!uid) {
        throw new Error('Inicie sessão para criar alertas de imóveis.');
      }
      return dbService.savePropertyAlert({ ...alert, userId: uid }, existingId);
    },
    [uid]
  );

  const deleteAlert = useCallback(
    async (alertId: string) => {
      if (!uid) return;
      await dbService.deletePropertyAlert(alertId, uid);
    },
    [uid]
  );

  const toggleAlertActive = useCallback(
    async (alertId: string, active?: boolean) => {
      if (!uid) return;
      const nextActive =
        typeof active === 'boolean'
          ? active
          : !(alerts.find((a) => a.id === alertId)?.active ?? false);
      await dbService.togglePropertyAlertActive(alertId, nextActive, uid);
    },
    [uid, alerts]
  );

  const markNotificationRead = useCallback(
    async (notificationId: string) => {
      if (!uid) return;
      await dbService.markNotificationRead(notificationId, uid);
    },
    [uid]
  );

  const markAllNotificationsRead = useCallback(async () => {
    if (!uid) return;
    await dbService.markAllNotificationsRead(uid);
  }, [uid]);

  const deleteNotification = useCallback(
    async (notificationId: string) => {
      if (!uid) return;
      await dbService.deleteNotification(notificationId, uid);
    },
    [uid]
  );

  const getMatchingPropertiesForAlert = useCallback(
    (alert: PropertyAlert, properties: Property[]) =>
      properties.filter((p) => dbService.matchesAlert(p, alert)),
    []
  );

  const evaluateNewPropertyAgainstAlerts = useCallback(async (property: Property) => {
    if (!property?.id) return;
    await dbService.triggerAlertNotifications(property.id);
  }, []);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const value: FavoritesAndAlertsContextType = {
    favoriteIds,
    favoriteCount: favoriteIds.length,
    favoritesCount: favoriteIds.length,
    isFavorite,
    toggleFavorite,
    alerts,
    notifications,
    unreadCount,
    unreadNotificationsCount: unreadCount,
    saveAlert,
    createAlert: saveAlert,
    deleteAlert,
    toggleAlertActive,
    toggleAlert: toggleAlertActive,
    markNotificationRead,
    markAllNotificationsRead,
    deleteNotification,
    getMatchingPropertiesForAlert,
    evaluateNewPropertyAgainstAlerts,
    isUserDashboardOpen,
    setIsUserDashboardOpen,
    dashboardTab,
    setDashboardTab,
    openUserDashboard,
    isCreateAlertOpen,
    setIsCreateAlertOpen,
    isCreateAlertModalOpen: isCreateAlertOpen,
    setIsCreateAlertModalOpen: setIsCreateAlertOpen,
    createAlertInitialFilters,
    prefilledAlertFilters: createAlertInitialFilters,
    openCreateAlertModal,
    isAuthModalOpen,
    setIsAuthModalOpen,
    authModalPrompt,
    authModalMode,
    authSuccessCallback,
    openAuthModal,
  };

  return (
    <FavoritesAndAlertsContext.Provider value={value}>
      {children}
    </FavoritesAndAlertsContext.Provider>
  );
};
