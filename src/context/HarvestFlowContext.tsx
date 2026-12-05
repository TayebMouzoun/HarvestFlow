import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  canPerform,
  isNotificationVisibleToUser,
  type DepartmentKey,
  type NavTabId,
  type Permission,
} from '../auth/permissions';
import { createInitialSeedState, INITIAL_USERS, PRODUCT_SUGGESTIONS } from '../data/seed';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  fetchOwnProfile,
  fetchWorkspaceSnapshot,
  invokeAdminManageUsers,
  rpcAddPurchaseOrder,
  rpcAddOrderComment,
  rpcAdminAddFarm,
  rpcAdminSetMaintenanceMode,
  rpcAdminToggleFarmActive,
  rpcAdminUpdateFarm,
  rpcAdminUpdateHarvestSettings,
  rpcAdminUpdateProductSuggestions,
  rpcConfirmPickupDone,
  rpcConfirmPurchaseReceived,
  rpcConfirmWarehouseReceived,
  rpcCorrectFarmProgress,
  rpcCreateOrder,
  rpcDeletePurchaseOrder,
  rpcDispatchPurchaseToStation,
  rpcFlagPurchaseShortfall,
  rpcMarkAllNotificationsRead,
  rpcMarkNotificationRead,
  rpcProducerSaveAllocations,
  rpcProducerStartHarvesting,
  rpcSaveOrderAllocations,
  rpcStartHarvesting,
  rpcTriggerActiveReminders,
  rpcUpdateFarmProgress,
  updateOwnLanguageInDb,
} from '../services/supabaseApi';
import type {
  AppNotification,
  DemoUser,
  Farm,
  FarmAllocation,
  FarmType,
  HarvestFlowState,
  HarvestSettings,
  HistoryEvent,
  Language,
  Order,
  OrderComment,
  OrderPriority,
  PurchaseOrder,
  UserRole,
} from '../types/domain';
import { makeId } from '../utils/format';

const STORAGE_KEY = 'harvestflow_v1_prototype_state';
const SESSION_STORAGE_KEY = 'harvestflow_v1_demo_session';
const LANG_PREFS_STORAGE_KEY = 'harvestflow_v1_user_languages';

interface CreateOrderInput {
  product: string;
  quantityKg: number;
  priority: OrderPriority;
  notes?: string;
}

interface AllocationDraftItem {
  farmId: string;
  allocatedQtyKg: number;
}

export interface CreateUserInput {
  name: string;
  email: string;
  role: UserRole;
  defaultLanguage: Language;
  password: string;
}

export interface UpdateUserInput {
  name: string;
  email: string;
  role: UserRole;
  defaultLanguage: Language;
  newPassword?: string;
}

export interface ActionResult {
  ok: boolean;
  errorKey?: string;
  errorMessage?: string;
}

interface ToastMessage {
  id: string;
  text: string;
  tone: 'success' | 'info' | 'warning' | 'urgent';
}

interface DemoSession {
  userId: string;
}

const EMPTY_SUPABASE_STATE: HarvestFlowState = {
  users: [],
  farms: [],
  settings: {
    progressSteps: [30, 50, 70, 100],
    reminderIntervalMinutes: 60,
    transportPrepThresholdPct: 70,
    productSuggestions: [...PRODUCT_SUGGESTIONS],
    maintenanceMode: false,
  },
  orders: [],
  notifications: [],
  history: [],
  nextOrderNumber: 101,
};

interface HarvestFlowContextValue {
  backendMode: 'supabase' | 'demo';
  authLoading: boolean;
  state: HarvestFlowState;
  isAuthenticated: boolean;
  currentRole: UserRole;
  currentUser: DemoUser;
  language: Language;
  activeTab: NavTabId;
  setActiveTab: (tab: NavTabId) => void;
  adminDepartment: DepartmentKey;
  setAdminDepartment: (dept: DepartmentKey) => void;
  adminMgmtTab: 'farms' | 'settings' | 'users';
  setAdminMgmtTab: (tab: 'farms' | 'settings' | 'users') => void;
  refreshWorkspace: () => Promise<void>;
  setMaintenanceMode: (enabled: boolean) => Promise<boolean>;
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
  reminderPopupNotifications: AppNotification[];
  dismissReminderPopup: (notificationId?: string) => void;
  signInWithPassword: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  signInAsUser: (userId: string, showToast?: boolean) => void;
  signOut: () => void;
  switchDemoRole: (role: UserRole) => void;
  setLanguage: (lang: Language) => void;
  getUserSavedLanguage: (user: DemoUser) => Language;
  hasPermission: (permission: Permission) => boolean;
  createOrder: (input: CreateOrderInput) => void;
  saveOrderAllocations: (
    orderId: string,
    items: AllocationDraftItem[],
    forwardRemainder?: boolean,
  ) => void;
  startHarvesting: (orderId: string) => void;
  saveProducerAllocations: (
    orderId: string,
    items: AllocationDraftItem[],
    forwardRemainder?: boolean,
  ) => void;
  startProducerHarvesting: (orderId: string) => void;
  updateFarmProgress: (orderId: string, allocationId: string, newPct: number) => void;
  correctFarmProgress: (
    orderId: string,
    allocationId: string,
    correctedPct: number,
    reason?: string,
  ) => void;
  triggerActiveReminders: () => void;
  addPurchaseOrder: (input: {
    orderId: string;
    supplierName: string;
    quantityKg: number;
    notes?: string;
    dispatchNow?: boolean;
  }) => Promise<ActionResult>;
  dispatchPurchaseToStation: (purchaseId: string) => void;
  deletePurchaseOrder: (purchaseId: string) => void;
  flagPurchaseShortfall: (orderId: string, note: string) => Promise<ActionResult>;
  addOrderComment: (orderId: string, body: string) => Promise<ActionResult>;
  confirmPickupDone: (orderId: string, allocationId: string) => void;
  confirmWarehouseReceived: (orderId: string, allocationId: string) => void;
  confirmPurchaseReceived: (orderId: string, purchaseId: string) => void;
  addFarm: (name: string, code?: string, farmType?: FarmType) => Promise<ActionResult>;
  updateFarm: (
    farmId: string,
    name: string,
    code?: string,
    farmType?: FarmType,
  ) => Promise<ActionResult>;
  toggleFarmActive: (farmId: string) => void;
  updateHarvestSettings: (settings: HarvestSettings) => void;
  addUser: (input: CreateUserInput) => Promise<ActionResult>;
  updateUser: (userId: string, input: UpdateUserInput) => Promise<ActionResult>;
  toggleUserActive: (userId: string) => Promise<ActionResult>;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: (role: UserRole | 'all') => void;
  getFarmName: (farmId: string, fallbackSnapshot: string) => string;
  getFarmUsageCount: (farmId: string) => number;
  resetDemoData: () => void;
}

const HarvestFlowContext = createContext<HarvestFlowContextValue | null>(null);

function computeInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function loadDemoState(): HarvestFlowState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<HarvestFlowState>;
      if (parsed && Array.isArray(parsed.orders) && Array.isArray(parsed.farms) && parsed.settings) {
        const seed = createInitialSeedState();
        const rawUsers =
          Array.isArray(parsed.users) && parsed.users.length > 0 ? parsed.users : INITIAL_USERS;
        const knownIds = new Set(rawUsers.map((u) => u.id));
        const mergedUsers = [
          ...rawUsers,
          ...INITIAL_USERS.filter((u) => !knownIds.has(u.id)),
        ];
        const farms = parsed.farms.map((f) => ({
          ...f,
          farmType: f.farmType === 'producer' ? ('producer' as const) : ('own' as const),
        }));
        const orders = parsed.orders.map((o) => ({
          ...o,
          forwardedToProducerKg: Number(o.forwardedToProducerKg ?? 0),
          forwardedToPurchaseKg: Number(o.forwardedToPurchaseKg ?? 0),
          purchases: Array.isArray(o.purchases) ? o.purchases : [],
          comments: Array.isArray(o.comments) ? o.comments : [],
          allocations: Array.isArray(o.allocations)
            ? o.allocations.map((a) => ({
                ...a,
                allocationTier:
                  a.allocationTier === 'producer' ? ('producer' as const) : ('own' as const),
              }))
            : [],
        }));
        return {
          ...seed,
          ...parsed,
          farms,
          orders,
          settings: {
            ...seed.settings,
            ...parsed.settings,
            productSuggestions: Array.isArray(parsed.settings.productSuggestions)
              ? parsed.settings.productSuggestions
              : [...PRODUCT_SUGGESTIONS],
            maintenanceMode: Boolean(parsed.settings.maintenanceMode),
          },
          users: mergedUsers,
        };
      }
    }
  } catch {
    // Fallback to seed
  }
  return createInitialSeedState();
}

function loadDemoSession(users: DemoUser[]): DemoSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (raw === 'logged_out') return null;
    if (raw) {
      const parsed = JSON.parse(raw) as { userId?: string; role?: UserRole };
      if (parsed.userId && users.some((u) => u.id === parsed.userId && u.isActive)) {
        return { userId: parsed.userId };
      }
      if (parsed.role) {
        const byRole = users.find((u) => u.role === parsed.role && u.isActive);
        if (byRole) return { userId: byRole.id };
      }
    }
  } catch {
    // Fallback
  }
  const fallback = users.find((u) => u.isActive) ?? INITIAL_USERS[0];
  return { userId: fallback.id };
}

function loadUserLanguages(): Record<string, Language> {
  try {
    const raw = localStorage.getItem(LANG_PREFS_STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw) as Record<string, Language>;
    }
  } catch {
    // Fallback
  }
  return {};
}

function extractErrorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

export function HarvestFlowProvider({ children }: { children: React.ReactNode }) {
  const { i18n, t } = useTranslation();
  const backendMode: 'supabase' | 'demo' = isSupabaseConfigured ? 'supabase' : 'demo';

  const [state, setState] = useState<HarvestFlowState>(() =>
    backendMode === 'supabase' ? EMPTY_SUPABASE_STATE : loadDemoState(),
  );
  const [authLoading, setAuthLoading] = useState<boolean>(backendMode === 'supabase');
  const [supabaseUser, setSupabaseUser] = useState<DemoUser | null>(null);
  const [demoSession, setDemoSession] = useState<DemoSession | null>(() =>
    backendMode === 'demo' ? loadDemoSession(loadDemoState().users) : null,
  );
  const [userLanguages, setUserLanguages] = useState<Record<string, Language>>(() =>
    loadUserLanguages(),
  );
  const [activeTab, setActiveTabState] = useState<NavTabId>('dashboard');
  const [adminDepartment, setAdminDepartmentState] = useState<DepartmentKey>('commercial');
  const [adminMgmtTab, setAdminMgmtTab] = useState<'farms' | 'settings' | 'users'>('farms');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [reminderPopupNotifications, setReminderPopupNotifications] = useState<AppNotification[]>(
    [],
  );

  const supabaseUserRef = useRef<DemoUser | null>(null);
  supabaseUserRef.current = supabaseUser;
  const seenNotificationIdsRef = useRef<Set<string> | null>(null);
  const lastTrackedUserIdRef = useRef<string | null>(null);
  const prevMaintenanceRef = useRef<boolean>(false);

  const resolvedUser =
    backendMode === 'supabase'
      ? supabaseUser
      : (demoSession && state.users.find((u) => u.id === demoSession.userId && u.isActive)) || null;

  const isAuthenticated = resolvedUser !== null;
  const currentUser: DemoUser = resolvedUser ?? state.users[0] ?? INITIAL_USERS[0];
  const currentRole: UserRole = currentUser.role;

  const getUserSavedLanguage = (user: DemoUser): Language => {
    if (backendMode === 'supabase') {
      return userLanguages[user.id] ?? user.defaultLanguage;
    }
    return userLanguages[user.id] ?? user.defaultLanguage;
  };

  const language: Language = isAuthenticated
    ? getUserSavedLanguage(currentUser)
    : (userLanguages.__guest ?? 'fr');

  const pushToast = useCallback(
    (text: string, tone: ToastMessage['tone'] = 'success', durationMs = 4500) => {
      const id = makeId('toast');
      setToasts((prev) => [...prev, { id, text, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, durationMs);
    },
    [],
  );

  const dismissToast = (id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  };

  const dismissReminderPopup = (notificationId?: string) => {
    if (!notificationId) {
      setReminderPopupNotifications([]);
      return;
    }
    setReminderPopupNotifications((prev) => prev.filter((item) => item.id !== notificationId));
  };

  // Detect newly arrived notifications (from Realtime, pg_cron, or timer) and surface live popups
  useEffect(() => {
    if (!isAuthenticated || authLoading) {
      seenNotificationIdsRef.current = null;
      lastTrackedUserIdRef.current = null;
      setReminderPopupNotifications([]);
      return;
    }

    // Reset baseline when switching signed-in user so old unread alerts don't spam on login
    if (lastTrackedUserIdRef.current !== currentUser.id) {
      lastTrackedUserIdRef.current = currentUser.id;
      seenNotificationIdsRef.current = new Set(state.notifications.map((n) => n.id));
      setReminderPopupNotifications([]);
      return;
    }

    const seen = seenNotificationIdsRef.current;
    if (!seen) {
      seenNotificationIdsRef.current = new Set(state.notifications.map((n) => n.id));
      return;
    }

    const incoming = state.notifications.filter((n) => !seen.has(n.id));
    if (incoming.length === 0) return;

    for (const n of incoming) {
      seen.add(n.id);
    }

    if (currentRole === 'viewer') return;
    // Suppress popups/toasts for non-admins while maintenance screen is displayed
    if (state.settings.maintenanceMode && currentRole !== 'admin') {
      setReminderPopupNotifications([]);
      return;
    }

    const relevant = incoming.filter(
      (n) => !n.isRead && isNotificationVisibleToUser(n, currentRole, currentUser.id),
    );
    if (relevant.length === 0) return;

    const reminders = relevant.filter((n) => n.type === 'harvest_reminder');
    const others = relevant.filter((n) => n.type !== 'harvest_reminder');

    if (
      reminders.length > 0 &&
      (currentRole === 'farm_coordinator' || currentRole === 'producer_manager')
    ) {
      setReminderPopupNotifications((prev) => {
        const existingIds = new Set(prev.map((x) => x.id));
        const merged = [...reminders.filter((r) => !existingIds.has(r.id)), ...prev];
        return merged.slice(0, 6);
      });
    }

    for (const notif of others.slice(0, 3)) {
      const title = t(notif.titleKey, notif.params);
      const body = t(notif.messageKey, notif.params);
      const tone: ToastMessage['tone'] =
        notif.severity === 'urgent'
          ? 'urgent'
          : notif.severity === 'warning'
            ? 'warning'
            : notif.severity === 'success'
              ? 'success'
              : 'info';
      pushToast(`${title} - ${body}`, tone, 6500);
    }
  }, [
    isAuthenticated,
    authLoading,
    currentUser.id,
    currentRole,
    state.notifications,
    state.settings.maintenanceMode,
    pushToast,
    t,
  ]);

  // Sync i18next & <html lang>
  useEffect(() => {
    if (i18n.language !== language) {
      void i18n.changeLanguage(language);
    }
    document.documentElement.lang = language;
  }, [i18n, language]);

  // Refresh live Supabase workspace snapshot
  const refreshSupabaseData = useCallback(async (profileOverride?: DemoUser) => {
    const activeProfile = profileOverride ?? supabaseUserRef.current;
    if (!activeProfile) return;
    try {
      const snapshot = await fetchWorkspaceSnapshot(activeProfile);
      setState(snapshot);
      // Keep current profile synced if admin edited it
      const freshSelf = snapshot.users.find((u) => u.id === activeProfile.id);
      if (freshSelf) {
        if (!freshSelf.isActive && supabase) {
          await supabase.auth.signOut();
          setSupabaseUser(null);
          return;
        }
        setSupabaseUser(freshSelf);
      }
    } catch (err) {
      pushToast(t('auth.serverError', { message: extractErrorMessage(err) }), 'warning');
    }
  }, [pushToast, t]);

  // Initialize Supabase Auth listener & Realtime subscription when configured
  useEffect(() => {
    const client = supabase;
    if (backendMode !== 'supabase' || !client) return;

    let mounted = true;
    const loadSessionProfile = async (userId: string | null) => {
      if (!userId) {
        if (mounted) {
          setSupabaseUser(null);
          setState(EMPTY_SUPABASE_STATE);
          setAuthLoading(false);
        }
        return;
      }

      try {
        const profile = await fetchOwnProfile(userId);
        if (!mounted) return;
        if (!profile || !profile.isActive) {
          await client.auth.signOut();
          setSupabaseUser(null);
          setState(EMPTY_SUPABASE_STATE);
          setAuthLoading(false);
          return;
        }
        setSupabaseUser(profile);
        setUserLanguages((prev) => ({ ...prev, [profile.id]: profile.defaultLanguage }));
        await refreshSupabaseData(profile);
      } catch (err) {
        if (mounted) {
          pushToast(t('auth.serverError', { message: extractErrorMessage(err) }), 'warning');
        }
      } finally {
        if (mounted) setAuthLoading(false);
      }
    };

    void client.auth.getSession().then(({ data }) => {
      void loadSessionProfile(data.session?.user.id ?? null);
    });

    const { data: authSub } = client.auth.onAuthStateChange((_event, nextSession) => {
      void loadSessionProfile(nextSession?.user.id ?? null);
    });

    return () => {
      mounted = false;
      authSub.subscription.unsubscribe();
    };
  }, [backendMode, pushToast, refreshSupabaseData, t]);

  // Supabase Realtime sync across devices + immediate maintenance propagation
  useEffect(() => {
    const client = supabase;
    if (backendMode !== 'supabase' || !client || !supabaseUser) return;

    let debounceTimer: number | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        void refreshSupabaseData();
      }, 250);
    };

    const channel = client
      .channel('harvestflow-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'farm_allocations' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_orders' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'farms' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'harvest_progress_steps' }, scheduleRefresh)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'app_settings' },
        (payload) => {
          const nextRow = payload.new as
            | { maintenance_mode?: boolean; maintenance_enabled_at?: string | null }
            | undefined;
          if (nextRow && typeof nextRow.maintenance_mode === 'boolean') {
            setState((prev) => ({
              ...prev,
              settings: {
                ...prev.settings,
                maintenanceMode: Boolean(nextRow.maintenance_mode),
                maintenanceEnabledAt: nextRow.maintenance_enabled_at ?? undefined,
              },
            }));
          }
          scheduleRefresh();
        },
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notification_reads' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_events' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_comments' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, scheduleRefresh)
      .subscribe();

    const handleResumeSync = () => {
      if (document.visibilityState === 'visible') {
        void refreshSupabaseData();
      }
    };
    window.addEventListener('focus', handleResumeSync);
    window.addEventListener('online', handleResumeSync);
    document.addEventListener('visibilitychange', handleResumeSync);

    return () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      window.removeEventListener('focus', handleResumeSync);
      window.removeEventListener('online', handleResumeSync);
      document.removeEventListener('visibilitychange', handleResumeSync);
      void client.removeChannel(channel);
    };
  }, [backendMode, supabaseUser?.id, refreshSupabaseData]);

  // Resilient fallback poll while on the Maintenance Screen (handles paused mobile WebSockets)
  useEffect(() => {
    if (
      backendMode !== 'supabase' ||
      !isAuthenticated ||
      !state.settings.maintenanceMode ||
      currentRole === 'admin'
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      void refreshSupabaseData();
    }, 12_000);

    return () => window.clearInterval(timer);
  }, [
    backendMode,
    isAuthenticated,
    state.settings.maintenanceMode,
    currentRole,
    refreshSupabaseData,
  ]);

  // Welcome-back toast & popup cleanup when maintenance transitions
  useEffect(() => {
    const active = state.settings.maintenanceMode;
    const wasActive = prevMaintenanceRef.current;
    prevMaintenanceRef.current = active;

    if (active && currentRole !== 'admin') {
      setReminderPopupNotifications([]);
    }

    if (isAuthenticated && !authLoading && currentRole !== 'admin' && wasActive && !active) {
      pushToast(t('maintenance.backOnlineToast'), 'success', 5500);
    }
  }, [state.settings.maintenanceMode, isAuthenticated, authLoading, currentRole, pushToast, t]);

  // Demo mode localStorage persistence
  useEffect(() => {
    if (backendMode !== 'demo') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore
    }
  }, [backendMode, state]);

  useEffect(() => {
    if (backendMode !== 'demo') return;
    try {
      if (demoSession) {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(demoSession));
      } else {
        localStorage.setItem(SESSION_STORAGE_KEY, 'logged_out');
      }
    } catch {
      // Ignore
    }
  }, [backendMode, demoSession]);

  useEffect(() => {
    try {
      localStorage.setItem(LANG_PREFS_STORAGE_KEY, JSON.stringify(userLanguages));
    } catch {
      // Ignore
    }
  }, [userLanguages]);

  // Demo mode periodic reminder timer
  useEffect(() => {
    if (backendMode !== 'demo') return;
    const timer = window.setInterval(() => {
      const nowMs = Date.now();
      const intervalMs = state.settings.reminderIntervalMinutes * 60_000;
      const dueItems: Array<{ order: Order; alloc: FarmAllocation }> = [];

      for (const order of state.orders) {
        if (order.status !== 'in_progress') continue;
        for (const alloc of order.allocations) {
          if (alloc.harvestStatus !== 'in_progress' || alloc.currentProgressPct >= 100) continue;
          const refTime = alloc.lastReminderAt ?? alloc.harvestStartedAt;
          if (!refTime) continue;
          if (nowMs - new Date(refTime).getTime() >= intervalMs) {
            dueItems.push({ order, alloc });
          }
        }
      }

      if (dueItems.length === 0) return;

      const nowIso = new Date(nowMs).toISOString();
      const dueIds = new Set(dueItems.map((d) => d.alloc.id));

      setState((prev) => {
        const farmsById = new Map(prev.farms.map((f) => [f.id, f.name]));
        const newNotifs: AppNotification[] = dueItems.map(({ order, alloc }) => ({
          id: makeId('notif'),
          targetRole: alloc.allocationTier === 'producer' ? 'producer_manager' : 'farm_coordinator',
          type: 'harvest_reminder',
          severity: order.priority === 'urgent' ? 'urgent' : 'warning',
          titleKey: 'notifications.types.harvest_reminder_title',
          messageKey: 'notifications.types.harvest_reminder_body',
          params: {
            ref: order.reference,
            farm: farmsById.get(alloc.farmId) ?? alloc.farmNameSnapshot,
            pct: alloc.currentProgressPct,
          },
          orderId: order.id,
          allocationId: alloc.id,
          isRead: false,
          createdAt: nowIso,
        }));

        return {
          ...prev,
          orders: prev.orders.map((o) =>
            o.status !== 'in_progress'
              ? o
              : {
                  ...o,
                  allocations: o.allocations.map((a) =>
                    dueIds.has(a.id) ? { ...a, lastReminderAt: nowIso } : a,
                  ),
                },
          ),
          notifications: [...newNotifs, ...prev.notifications],
        };
      });
    }, 30_000);

    return () => window.clearInterval(timer);
  }, [backendMode, state.orders, state.settings.reminderIntervalMinutes]);

  const setLanguage = (lang: Language) => {
    const key = isAuthenticated ? currentUser.id : '__guest';
    setUserLanguages((prev) => ({ ...prev, [key]: lang }));

    if (backendMode === 'supabase' && isAuthenticated) {
      void updateOwnLanguageInDb(currentUser.id, lang).catch(() => {
        // Keep local language active even if offline
      });
    }
  };

  const hasPermission = (permission: Permission): boolean => {
    if (!isAuthenticated) return false;
    return canPerform(currentRole, permission);
  };

  const guardPermission = (permission: Permission): boolean => {
    if (state.settings.maintenanceMode && currentRole !== 'admin') {
      pushToast(t('maintenance.blockedActionToast'), 'warning');
      return false;
    }
    if (hasPermission(permission)) return true;
    pushToast(t('app.unauthorizedAction'), 'warning');
    return false;
  };

  const handleSupabaseMutationError = useCallback(
    (err: unknown) => {
      const msg = extractErrorMessage(err);
      if (msg.includes('MAINTENANCE_MODE_ACTIVE')) {
        pushToast(t('maintenance.blockedActionToast'), 'warning');
        void refreshSupabaseData();
        return;
      }
      pushToast(t('auth.serverError', { message: msg }), 'warning');
    },
    [pushToast, refreshSupabaseData, t],
  );

  const refreshWorkspace = useCallback(async () => {
    if (backendMode === 'supabase') {
      await refreshSupabaseData();
    }
  }, [backendMode, refreshSupabaseData]);

  const setActiveTab = (tab: NavTabId) => {
    if ((tab === 'departments' || tab === 'management') && currentRole !== 'admin') {
      setActiveTabState('dashboard');
      return;
    }
    if (tab === 'notifications' && currentRole === 'viewer') {
      setActiveTabState('dashboard');
      return;
    }
    setActiveTabState(tab);
  };

  const setAdminDepartment = (dept: DepartmentKey) => {
    if (!guardPermission('admin.switch_departments')) return;
    setAdminDepartmentState(dept);
  };

  const signInWithPassword = async (
    email: string,
    password: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!supabase) return { ok: false, error: 'Supabase not configured' };
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error || !data.user) {
      return { ok: false, error: t('auth.invalidCredentials') };
    }
    try {
      const profile = await fetchOwnProfile(data.user.id);
      if (!profile || !profile.isActive) {
        await supabase.auth.signOut();
        return { ok: false, error: t('auth.accountInactive') };
      }
      setActiveTabState('dashboard');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: extractErrorMessage(err) };
    }
  };

  const signInAsUser = (userId: string, showToast = true) => {
    if (backendMode !== 'demo') return;
    const user = state.users.find((u) => u.id === userId && u.isActive);
    if (!user) return;
    setDemoSession({ userId: user.id });
    setActiveTabState('dashboard');
    if (showToast) {
      pushToast(t('auth.signedInToast', { name: user.name, role: t(`roles.${user.role}`) }), 'info');
    }
  };

  const switchDemoRole = (role: UserRole) => {
    if (backendMode !== 'demo') return;
    const match = state.users.find((u) => u.role === role && u.isActive);
    if (!match) return;
    setDemoSession({ userId: match.id });
    setActiveTabState('dashboard');
  };

  const signOut = () => {
    setActiveTabState('dashboard');
    if (backendMode === 'supabase' && supabase) {
      void supabase.auth.signOut().then(() => {
        setSupabaseUser(null);
        setState(EMPTY_SUPABASE_STATE);
        pushToast(t('auth.signedOutToast'), 'info');
      });
      return;
    }
    setDemoSession(null);
    pushToast(t('auth.signedOutToast'), 'info');
  };

  const getFarmName = (farmId: string, fallbackSnapshot: string): string => {
    return state.farms.find((f) => f.id === farmId)?.name ?? fallbackSnapshot;
  };

  const getFarmUsageCount = (farmId: string): number => {
    return state.orders.filter((order) => order.allocations.some((a) => a.farmId === farmId)).length;
  };

  // ---- Operational Mutations ----

  const createOrder = (input: CreateOrderInput) => {
    if (!guardPermission('order.create')) return;

    if (backendMode === 'supabase') {
      void rpcCreateOrder(input)
        .then(({ reference }) => {
          pushToast(t('commercial.createdSuccess', { ref: reference }), 'success');
          return refreshSupabaseData();
        })
        .catch(handleSupabaseMutationError);
      return;
    }

    const now = new Date().toISOString();
    const reference = `CMD-${state.nextOrderNumber}`;
    const newOrder: Order = {
      id: makeId('ord'),
      reference,
      product: input.product.trim(),
      quantityKg: input.quantityKg,
      priority: input.priority,
      notes: input.notes?.trim() || undefined,
      status: 'pending_allocation',
      createdBy: currentUser.name,
      createdAt: now,
      forwardedToProducerKg: 0,
      forwardedToPurchaseKg: 0,
      allocations: [],
      purchases: [],
    };

    const notif: AppNotification = {
      id: makeId('notif'),
      targetRole: 'farm_coordinator',
      type: 'new_order',
      severity: input.priority === 'urgent' ? 'urgent' : 'info',
      titleKey: 'notifications.types.new_order_title',
      messageKey: 'notifications.types.new_order_body',
      params: {
        ref: reference,
        qty: input.quantityKg,
        product: newOrder.product,
        priority: input.priority === 'urgent' ? 'Urgent' : 'Normal',
      },
      orderId: newOrder.id,
      actorId: currentUser.id,
      isRead: false,
      createdAt: now,
    };

    const hist: HistoryEvent = {
      id: makeId('hist'),
      orderId: newOrder.id,
      orderRef: reference,
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: 'history.actions.order_created',
      params: {
        qty: input.quantityKg,
        product: newOrder.product,
        priority: input.priority === 'urgent' ? 'Urgent' : 'Normal',
      },
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      nextOrderNumber: prev.nextOrderNumber + 1,
      orders: [newOrder, ...prev.orders],
      notifications: [notif, ...prev.notifications],
      history: [hist, ...prev.history],
    }));

    pushToast(t('commercial.createdSuccess', { ref: reference }), 'success');
  };

  const saveOrderAllocations = (
    orderId: string,
    items: AllocationDraftItem[],
    forwardRemainder = false,
  ) => {
    if (!guardPermission('harvest.allocate')) return;

    if (backendMode === 'supabase') {
      void rpcSaveOrderAllocations(orderId, items, forwardRemainder)
        .then(() => {
          const target = state.orders.find((o) => o.id === orderId);
          const total = items.reduce((s, i) => s + i.allocatedQtyKg, 0);
          if (forwardRemainder && target && target.quantityKg - total > 0) {
            pushToast(
              t('sourcing.forwardedToProducerBadge', {
                qty: `${target.quantityKg - total} kg`,
              }),
              'info',
            );
          }
          return refreshSupabaseData();
        })
        .catch(handleSupabaseMutationError);
      return;
    }

    const now = new Date().toISOString();
    const targetOrder = state.orders.find((o) => o.id === orderId);
    if (!targetOrder || targetOrder.status === 'completed' || targetOrder.harvestStartedAt) return;

    const hasDownstream =
      targetOrder.allocations.some((a) => a.allocationTier === 'producer') ||
      targetOrder.purchases.length > 0 ||
      targetOrder.forwardedToPurchaseKg > 0;
    if (hasDownstream) return;

    const activeOwnFarms = new Map(
      state.farms.filter((f) => f.isActive && f.farmType === 'own').map((f) => [f.id, f]),
    );
    const newOwnAllocations: FarmAllocation[] = items
      .filter((item) => item.allocatedQtyKg > 0 && activeOwnFarms.has(item.farmId))
      .map((item) => {
        const farm = activeOwnFarms.get(item.farmId)!;
        return {
          id: makeId('alloc'),
          orderId,
          farmId: farm.id,
          farmNameSnapshot: farm.name,
          allocatedQtyKg: item.allocatedQtyKg,
          allocationTier: 'own',
          harvestStatus: 'pending',
          currentProgressPct: 0,
          prepAlertSent: false,
          pickupDone: false,
          receivedDone: false,
          progressHistory: [],
        };
      });

    const totalAllocated = newOwnAllocations.reduce((s, a) => s + a.allocatedQtyKg, 0);
    if (totalAllocated > targetOrder.quantityKg) return;
    if (!forwardRemainder && (newOwnAllocations.length === 0 || totalAllocated !== targetOrder.quantityKg)) {
      return;
    }
    const rem = targetOrder.quantityKg - totalAllocated;
    if (forwardRemainder && rem <= 0) return;

    const newHistory: HistoryEvent[] = [];
    const newNotifs: AppNotification[] = [];

    if (totalAllocated > 0) {
      const summary = newOwnAllocations
        .map((a) => `${a.farmNameSnapshot} (${a.allocatedQtyKg} kg)`)
        .join(', ');
      newHistory.unshift({
        id: makeId('hist'),
        orderId,
        orderRef: targetOrder.reference,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        actionKey: 'history.actions.farms_allocated',
        params: { summary },
        occurredAt: now,
      });
    }

    if (rem > 0) {
      newHistory.unshift({
        id: makeId('hist'),
        orderId,
        orderRef: targetOrder.reference,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        actionKey: 'history.actions.forwarded_to_producer',
        params: { qty: rem, ownQty: totalAllocated },
        occurredAt: now,
      });

      newNotifs.push({
        id: makeId('notif'),
        targetRole: 'producer_manager',
        type: 'forwarded_to_producer',
        severity: targetOrder.priority === 'urgent' ? 'urgent' : 'info',
        titleKey: 'notifications.types.forwarded_to_producer_title',
        messageKey: 'notifications.types.forwarded_to_producer_body',
        params: {
          ref: targetOrder.reference,
          qty: rem,
          product: targetOrder.product,
          totalQty: targetOrder.quantityKg,
        },
        orderId,
        actorId: currentUser.id,
        isRead: false,
        createdAt: now,
      });
    }

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: o.status === 'pending_allocation' ? 'allocated' : o.status,
              allocatedAt: o.allocatedAt ?? now,
              forwardedToProducerKg: rem,
              producerForwardedAt: rem > 0 ? now : undefined,
              producerForwardedBy: rem > 0 ? currentUser.name : undefined,
              allocations: [
                ...newOwnAllocations,
                ...o.allocations.filter((a) => a.allocationTier !== 'own'),
              ],
            }
          : o,
      ),
      notifications: [...newNotifs, ...prev.notifications],
      history: [...newHistory, ...prev.history],
    }));

    if (rem > 0) {
      pushToast(t('sourcing.forwardedToProducerBadge', { qty: `${rem} kg` }), 'info');
    }
  };

  const startHarvesting = (orderId: string) => {
    if (!guardPermission('harvest.start')) return;
    const targetOrder = state.orders.find((o) => o.id === orderId);
    if (!targetOrder) return;

    if (backendMode === 'supabase') {
      void rpcStartHarvesting(orderId)
        .then(() => {
          pushToast(t('harvest.harvestStartedToast', { ref: targetOrder.reference }), 'success');
          return refreshSupabaseData();
        })
        .catch(handleSupabaseMutationError);
      return;
    }

    const now = new Date().toISOString();
    const ownAllocs = targetOrder.allocations.filter((a) => a.allocationTier === 'own');
    if (targetOrder.harvestStartedAt || ownAllocs.length === 0) return;

    const notif: AppNotification = {
      id: makeId('notif'),
      targetRole: 'transport',
      type: 'harvest_started',
      severity: targetOrder.priority === 'urgent' ? 'urgent' : 'info',
      titleKey: 'notifications.types.harvest_started_title',
      messageKey: 'notifications.types.harvest_started_body',
      params: {
        ref: targetOrder.reference,
        farmsCount: ownAllocs.length,
        qty: targetOrder.quantityKg,
        product: targetOrder.product,
      },
      orderId,
      actorId: currentUser.id,
      isRead: false,
      createdAt: now,
    };

    const hist: HistoryEvent = {
      id: makeId('hist'),
      orderId,
      orderRef: targetOrder.reference,
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: 'history.actions.harvest_started',
      params: { interval: state.settings.reminderIntervalMinutes },
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: 'in_progress',
              harvestStartedAt: now,
              allocations: o.allocations.map((a) =>
                a.allocationTier === 'own'
                  ? {
                      ...a,
                      harvestStatus: 'in_progress',
                      harvestStartedAt: now,
                      lastReminderAt: now,
                    }
                  : a,
              ),
            }
          : o,
      ),
      notifications: [notif, ...prev.notifications],
      history: [hist, ...prev.history],
    }));

    pushToast(t('harvest.harvestStartedToast', { ref: targetOrder.reference }), 'success');
  };

  const saveProducerAllocations = (
    orderId: string,
    items: AllocationDraftItem[],
    forwardRemainder = false,
  ) => {
    if (!guardPermission('producer.allocate')) return;

    if (backendMode === 'supabase') {
      void rpcProducerSaveAllocations(orderId, items, forwardRemainder)
        .then(() => {
          const target = state.orders.find((o) => o.id === orderId);
          const total = items.reduce((s, i) => s + i.allocatedQtyKg, 0);
          const budget = target?.forwardedToProducerKg ?? 0;
          if (forwardRemainder && target && budget - total > 0) {
            pushToast(
              t('producer.forwardedToPurchaseToast', {
                qty: budget - total,
                ref: target.reference,
              }),
              'info',
            );
          }
          return refreshSupabaseData();
        })
        .catch(handleSupabaseMutationError);
      return;
    }

    const now = new Date().toISOString();
    const targetOrder = state.orders.find((o) => o.id === orderId);
    if (
      !targetOrder ||
      targetOrder.forwardedToProducerKg <= 0 ||
      targetOrder.status === 'completed' ||
      targetOrder.producerHarvestStartedAt ||
      targetOrder.purchases.length > 0
    ) {
      return;
    }

    const activeProducerFarms = new Map(
      state.farms.filter((f) => f.isActive && f.farmType === 'producer').map((f) => [f.id, f]),
    );
    const newProducerAllocations: FarmAllocation[] = items
      .filter((item) => item.allocatedQtyKg > 0 && activeProducerFarms.has(item.farmId))
      .map((item) => {
        const farm = activeProducerFarms.get(item.farmId)!;
        return {
          id: makeId('alloc'),
          orderId,
          farmId: farm.id,
          farmNameSnapshot: farm.name,
          allocatedQtyKg: item.allocatedQtyKg,
          allocationTier: 'producer',
          harvestStatus: 'pending',
          currentProgressPct: 0,
          prepAlertSent: false,
          pickupDone: false,
          receivedDone: false,
          progressHistory: [],
        };
      });

    const budget = targetOrder.forwardedToProducerKg;
    const totalAllocated = newProducerAllocations.reduce((s, a) => s + a.allocatedQtyKg, 0);
    if (totalAllocated > budget) return;
    if (!forwardRemainder && (newProducerAllocations.length === 0 || totalAllocated !== budget)) {
      return;
    }
    const rem = budget - totalAllocated;
    if (forwardRemainder && rem <= 0) return;

    const newHistory: HistoryEvent[] = [];
    const newNotifs: AppNotification[] = [];

    if (totalAllocated > 0) {
      const summary = newProducerAllocations
        .map((a) => `${a.farmNameSnapshot} (${a.allocatedQtyKg} kg)`)
        .join(', ');
      newHistory.unshift({
        id: makeId('hist'),
        orderId,
        orderRef: targetOrder.reference,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        actionKey: 'history.actions.producer_farms_allocated',
        params: { summary },
        occurredAt: now,
      });
    }

    if (rem > 0) {
      newHistory.unshift({
        id: makeId('hist'),
        orderId,
        orderRef: targetOrder.reference,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        actionKey: 'history.actions.forwarded_to_purchase',
        params: { qty: rem, producerQty: totalAllocated },
        occurredAt: now,
      });

      newNotifs.push({
        id: makeId('notif'),
        targetRole: 'purchase_agent',
        type: 'forwarded_to_purchase',
        severity: targetOrder.priority === 'urgent' ? 'urgent' : 'info',
        titleKey: 'notifications.types.forwarded_to_purchase_title',
        messageKey: 'notifications.types.forwarded_to_purchase_body',
        params: {
          ref: targetOrder.reference,
          qty: rem,
          product: targetOrder.product,
          totalQty: targetOrder.quantityKg,
        },
        orderId,
        actorId: currentUser.id,
        isRead: false,
        createdAt: now,
      });
    }

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              forwardedToPurchaseKg: rem,
              purchaseForwardedAt: rem > 0 ? now : undefined,
              purchaseForwardedBy: rem > 0 ? currentUser.name : undefined,
              allocations: [
                ...o.allocations.filter((a) => a.allocationTier !== 'producer'),
                ...newProducerAllocations,
              ],
            }
          : o,
      ),
      notifications: [...newNotifs, ...prev.notifications],
      history: [...newHistory, ...prev.history],
    }));

    if (rem > 0) {
      pushToast(
        t('producer.forwardedToPurchaseToast', { qty: rem, ref: targetOrder.reference }),
        'info',
      );
    }
  };

  const startProducerHarvesting = (orderId: string) => {
    if (!guardPermission('producer.start')) return;
    const targetOrder = state.orders.find((o) => o.id === orderId);
    if (!targetOrder) return;

    if (backendMode === 'supabase') {
      void rpcProducerStartHarvesting(orderId)
        .then(() => {
          pushToast(t('producer.harvestStartedToast', { ref: targetOrder.reference }), 'success');
          return refreshSupabaseData();
        })
        .catch(handleSupabaseMutationError);
      return;
    }

    const now = new Date().toISOString();
    const producerAllocs = targetOrder.allocations.filter((a) => a.allocationTier === 'producer');
    if (targetOrder.producerHarvestStartedAt || producerAllocs.length === 0) return;

    const notif: AppNotification = {
      id: makeId('notif'),
      targetRole: 'transport',
      type: 'harvest_started',
      severity: targetOrder.priority === 'urgent' ? 'urgent' : 'info',
      titleKey: 'notifications.types.harvest_started_title',
      messageKey: 'notifications.types.harvest_started_body',
      params: {
        ref: targetOrder.reference,
        farmsCount: producerAllocs.length,
        qty: targetOrder.quantityKg,
        product: targetOrder.product,
      },
      orderId,
      actorId: currentUser.id,
      isRead: false,
      createdAt: now,
    };

    const hist: HistoryEvent = {
      id: makeId('hist'),
      orderId,
      orderRef: targetOrder.reference,
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: 'history.actions.producer_harvest_started',
      params: { interval: state.settings.reminderIntervalMinutes },
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: 'in_progress',
              producerHarvestStartedAt: now,
              allocations: o.allocations.map((a) =>
                a.allocationTier === 'producer'
                  ? {
                      ...a,
                      harvestStatus: 'in_progress',
                      harvestStartedAt: now,
                      lastReminderAt: now,
                    }
                  : a,
              ),
            }
          : o,
      ),
      notifications: [notif, ...prev.notifications],
      history: [hist, ...prev.history],
    }));

    pushToast(t('producer.harvestStartedToast', { ref: targetOrder.reference }), 'success');
  };

  const updateFarmProgress = (orderId: string, allocationId: string, newPct: number) => {
    const order = state.orders.find((o) => o.id === orderId);
    const alloc = order?.allocations.find((a) => a.id === allocationId);
    if (!order || !alloc || alloc.harvestStatus !== 'in_progress') return;
    if (
      !guardPermission(
        alloc.allocationTier === 'producer' ? 'producer.update_progress' : 'harvest.update_progress',
      )
    ) {
      return;
    }
    if (newPct <= alloc.currentProgressPct) return;
    const farmName = getFarmName(alloc.farmId, alloc.farmNameSnapshot);

    if (backendMode === 'supabase') {
      void rpcUpdateFarmProgress(orderId, allocationId, newPct)
        .then(() => {
          pushToast(t('harvest.progressUpdatedToast', { farm: farmName, pct: newPct }), 'success');
          return refreshSupabaseData();
        })
        .catch(handleSupabaseMutationError);
      return;
    }

    const now = new Date().toISOString();
    const prevPct = alloc.currentProgressPct;
    const isNowComplete = newPct >= 100;
    const crossedPrepThreshold =
      !isNowComplete &&
      !alloc.prepAlertSent &&
      newPct >= state.settings.transportPrepThresholdPct;

    const newNotifications: AppNotification[] = [];
    const newHistory: HistoryEvent[] = [
      {
        id: makeId('hist'),
        orderId: order.id,
        orderRef: order.reference,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        actionKey: 'history.actions.progress_updated',
        params: { farm: farmName, prev: prevPct, next: newPct },
        occurredAt: now,
      },
    ];

    if (crossedPrepThreshold) {
      newNotifications.push({
        id: makeId('notif'),
        targetRole: 'transport',
        type: 'transport_prep',
        severity: order.priority === 'urgent' ? 'urgent' : 'warning',
        titleKey: 'notifications.types.transport_prep_title',
        messageKey: 'notifications.types.transport_prep_body',
        params: {
          ref: order.reference,
          farm: farmName,
          pct: newPct,
          qty: alloc.allocatedQtyKg,
          product: order.product,
        },
        orderId: order.id,
        allocationId: alloc.id,
        actorId: currentUser.id,
        isRead: false,
        createdAt: now,
      });
    }

    if (isNowComplete) {
      newNotifications.push({
        id: makeId('notif'),
        targetRole: 'transport',
        type: 'harvest_ready',
        severity: order.priority === 'urgent' ? 'urgent' : 'success',
        titleKey: 'notifications.types.harvest_ready_title',
        messageKey: 'notifications.types.harvest_ready_body',
        params: {
          ref: order.reference,
          farm: farmName,
          qty: alloc.allocatedQtyKg,
          product: order.product,
        },
        orderId: order.id,
        allocationId: alloc.id,
        actorId: currentUser.id,
        isRead: false,
        createdAt: now,
      });

      newHistory.unshift({
        id: makeId('hist'),
        orderId: order.id,
        orderRef: order.reference,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        actionKey: 'history.actions.harvest_completed',
        params: { farm: farmName },
        occurredAt: now,
      });
    }

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              allocations: o.allocations.map((a) =>
                a.id === allocationId
                  ? {
                      ...a,
                      currentProgressPct: newPct,
                      harvestStatus: isNowComplete ? 'completed' : 'in_progress',
                      harvestCompletedAt: isNowComplete ? now : a.harvestCompletedAt,
                      lastProgressAt: now,
                      prepAlertSent: a.prepAlertSent || crossedPrepThreshold || isNowComplete,
                      progressHistory: [
                        ...a.progressHistory,
                        {
                          id: makeId('pr'),
                          previousPct: prevPct,
                          newPct,
                          recordedBy: currentUser.name,
                          recordedAt: now,
                        },
                      ],
                    }
                  : a,
              ),
            }
          : o,
      ),
      notifications: [...newNotifications, ...prev.notifications],
      history: [...newHistory, ...prev.history],
    }));

    pushToast(t('harvest.progressUpdatedToast', { farm: farmName, pct: newPct }), 'success');
  };

  const correctFarmProgress = (
    orderId: string,
    allocationId: string,
    correctedPct: number,
    reason?: string,
  ) => {
    const order = state.orders.find((o) => o.id === orderId);
    const alloc = order?.allocations.find((a) => a.id === allocationId);
    if (!order || !alloc) return;
    if (
      !guardPermission(
        alloc.allocationTier === 'producer' ? 'producer.update_progress' : 'harvest.update_progress',
      )
    ) {
      return;
    }
    if (
      !order ||
      !alloc ||
      alloc.harvestStatus !== 'in_progress' ||
      alloc.currentProgressPct >= 100 ||
      alloc.pickupDone ||
      alloc.receivedDone ||
      correctedPct >= alloc.currentProgressPct
    ) {
      return;
    }

    const farmName = getFarmName(alloc.farmId, alloc.farmNameSnapshot);
    const prevPct = alloc.currentProgressPct;
    const cleanReason = reason?.trim() || undefined;

    if (backendMode === 'supabase') {
      void rpcCorrectFarmProgress(orderId, allocationId, correctedPct, cleanReason)
        .then(() => {
          pushToast(
            t('harvest.progressCorrectedToast', { farm: farmName, prev: prevPct, pct: correctedPct }),
            'info',
          );
          return refreshSupabaseData();
        })
        .catch(handleSupabaseMutationError);
      return;
    }

    const now = new Date().toISOString();
    const threshold = state.settings.transportPrepThresholdPct;
    const affectsTransportPrep = alloc.prepAlertSent || prevPct >= threshold;
    const dropsBelowThreshold = correctedPct < threshold;

    const newNotifications: AppNotification[] = affectsTransportPrep
      ? [
          {
            id: makeId('notif'),
            targetRole: 'transport',
            type: 'transport_prep_corrected',
            severity: order.priority === 'urgent' ? 'urgent' : 'warning',
            titleKey: 'notifications.types.transport_prep_corrected_title',
            messageKey: 'notifications.types.transport_prep_corrected_body',
            params: {
              ref: order.reference,
              farm: farmName,
              prev: prevPct,
              pct: correctedPct,
              qty: alloc.allocatedQtyKg,
              product: order.product,
            },
            orderId: order.id,
            allocationId: alloc.id,
            actorId: currentUser.id,
            isRead: false,
            createdAt: now,
          },
        ]
      : [];

    const hist: HistoryEvent = {
      id: makeId('hist'),
      orderId: order.id,
      orderRef: order.reference,
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: cleanReason
        ? 'history.actions.progress_corrected_with_reason'
        : 'history.actions.progress_corrected',
      params: {
        farm: farmName,
        prev: prevPct,
        next: correctedPct,
        reason: cleanReason ?? '',
      },
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              allocations: o.allocations.map((a) =>
                a.id === allocationId
                  ? {
                      ...a,
                      currentProgressPct: correctedPct,
                      lastProgressAt: now,
                      prepAlertSent: dropsBelowThreshold ? false : a.prepAlertSent,
                      progressHistory: [
                        ...a.progressHistory,
                        {
                          id: makeId('pr'),
                          previousPct: prevPct,
                          newPct: correctedPct,
                          isCorrection: true,
                          reason: cleanReason,
                          recordedBy: currentUser.name,
                          recordedAt: now,
                        },
                      ],
                    }
                  : a,
              ),
            }
          : o,
      ),
      notifications: [...newNotifications, ...prev.notifications],
      history: [hist, ...prev.history],
    }));

    pushToast(
      t('harvest.progressCorrectedToast', { farm: farmName, prev: prevPct, pct: correctedPct }),
      'info',
    );
  };

  const triggerActiveReminders = () => {
    if (!guardPermission('harvest.trigger_reminders')) return;

    if (backendMode === 'supabase') {
      void rpcTriggerActiveReminders(true)
        .then((count) => {
          if (count === 0) {
            pushToast(t('harvest.noActiveForReminder'), 'info');
          } else {
            pushToast(t('harvest.reminderSentToast', { count }), 'warning');
          }
          return refreshSupabaseData();
        })
        .catch(handleSupabaseMutationError);
      return;
    }

    const now = new Date().toISOString();
    const activeItems: Array<{ order: Order; alloc: FarmAllocation }> = [];

    for (const order of state.orders) {
      if (order.status !== 'in_progress') continue;
      for (const alloc of order.allocations) {
        if (alloc.harvestStatus !== 'in_progress' || alloc.currentProgressPct >= 100) continue;
        if (currentRole === 'producer_manager' && alloc.allocationTier !== 'producer') continue;
        activeItems.push({ order, alloc });
      }
    }

    if (activeItems.length === 0) {
      pushToast(t('harvest.noActiveForReminder'), 'info');
      return;
    }

    const newNotifs: AppNotification[] = activeItems.map(({ order, alloc }) => ({
      id: makeId('notif'),
      targetRole: alloc.allocationTier === 'producer' ? 'producer_manager' : 'farm_coordinator',
      type: 'harvest_reminder',
      severity: order.priority === 'urgent' ? 'urgent' : 'warning',
      titleKey: 'notifications.types.harvest_reminder_title',
      messageKey: 'notifications.types.harvest_reminder_body',
      params: {
        ref: order.reference,
        farm: getFarmName(alloc.farmId, alloc.farmNameSnapshot),
        pct: alloc.currentProgressPct,
      },
      orderId: order.id,
      allocationId: alloc.id,
      isRead: false,
      createdAt: now,
    }));

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.status !== 'in_progress'
          ? o
          : {
              ...o,
              allocations: o.allocations.map((a) =>
                a.harvestStatus === 'in_progress' && a.currentProgressPct < 100
                  ? { ...a, lastReminderAt: now }
                  : a,
              ),
            },
      ),
      notifications: [...newNotifs, ...prev.notifications],
    }));

    pushToast(t('harvest.reminderSentToast', { count: activeItems.length }), 'warning');
  };

  const isOrderFullyCompleted = (order: Order): boolean => {
    const ownKg = order.allocations
      .filter((a) => a.allocationTier === 'own')
      .reduce((s, a) => s + a.allocatedQtyKg, 0);
    const producerKg = order.allocations
      .filter((a) => a.allocationTier === 'producer')
      .reduce((s, a) => s + a.allocatedQtyKg, 0);
    const purchaseKg = order.purchases.reduce((s, p) => s + p.quantityKg, 0);
    if (ownKg + producerKg + purchaseKg !== order.quantityKg) return false;
    const allocsOk = order.allocations.every(
      (a) => a.harvestStatus === 'completed' && a.pickupDone && a.receivedDone,
    );
    const purchasesOk = order.purchases.every((p) => p.receivedDone);
    return allocsOk && purchasesOk;
  };

  const addPurchaseOrder = async (input: {
    orderId: string;
    supplierName: string;
    quantityKg: number;
    notes?: string;
    dispatchNow?: boolean;
  }): Promise<ActionResult> => {
    if (!guardPermission('purchase.manage')) return { ok: false };
    const cleanSupplier = input.supplierName.trim();
    const cleanNotes = input.notes?.trim() || undefined;
    const qty = Math.round(Number(input.quantityKg) || 0);
    if (!cleanSupplier) return { ok: false, errorKey: 'purchase.validationSupplierRequired' };
    if (qty <= 0) return { ok: false, errorKey: 'purchase.validationQuantity' };

    const targetOrder = state.orders.find((o) => o.id === input.orderId);
    if (!targetOrder || targetOrder.forwardedToPurchaseKg <= 0) return { ok: false };
    const existingPurchased = targetOrder.purchases.reduce((s, p) => s + p.quantityKg, 0);
    if (existingPurchased + qty > targetOrder.forwardedToPurchaseKg) {
      return { ok: false, errorKey: 'purchase.validationBudgetExceeded' };
    }

    if (backendMode === 'supabase') {
      try {
        await rpcAddPurchaseOrder({
          orderId: input.orderId,
          supplierName: cleanSupplier,
          quantityKg: qty,
          notes: cleanNotes,
          dispatchNow: input.dispatchNow,
        });
        pushToast(
          input.dispatchNow
            ? t('purchase.dispatchedToast', { qty, supplier: cleanSupplier })
            : t('purchase.createdToast', { qty, supplier: cleanSupplier }),
          'success',
        );
        await refreshSupabaseData();
        return { ok: true };
      } catch (err) {
        handleSupabaseMutationError(err);
        return { ok: false, errorMessage: extractErrorMessage(err) };
      }
    }

    const now = new Date().toISOString();
    const newPurchase: PurchaseOrder = {
      id: makeId('purch'),
      orderId: input.orderId,
      supplierName: cleanSupplier,
      quantityKg: qty,
      notes: cleanNotes,
      status: input.dispatchNow ? 'dispatched_to_station' : 'sourcing',
      createdBy: currentUser.name,
      createdAt: now,
      dispatchedAt: input.dispatchNow ? now : undefined,
      dispatchedBy: input.dispatchNow ? currentUser.name : undefined,
      receivedDone: false,
    };

    const newHistory: HistoryEvent[] = [
      {
        id: makeId('hist'),
        orderId: targetOrder.id,
        orderRef: targetOrder.reference,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        actionKey: 'history.actions.purchase_created',
        params: { supplier: cleanSupplier, qty },
        occurredAt: now,
      },
    ];
    const newNotifs: AppNotification[] = [];

    if (input.dispatchNow) {
      newHistory.unshift({
        id: makeId('hist'),
        orderId: targetOrder.id,
        orderRef: targetOrder.reference,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        actionKey: 'history.actions.purchase_dispatched',
        params: { supplier: cleanSupplier, qty },
        occurredAt: now,
      });
      newNotifs.push({
        id: makeId('notif'),
        targetRole: 'warehouse',
        type: 'purchase_dispatched',
        severity: targetOrder.priority === 'urgent' ? 'urgent' : 'info',
        titleKey: 'notifications.types.purchase_dispatched_title',
        messageKey: 'notifications.types.purchase_dispatched_body',
        params: {
          ref: targetOrder.reference,
          supplier: cleanSupplier,
          qty,
          product: targetOrder.product,
        },
        orderId: targetOrder.id,
        actorId: currentUser.id,
        isRead: false,
        createdAt: now,
      });
    }

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === input.orderId
          ? {
              ...o,
              status: o.status === 'completed' ? o.status : 'in_progress',
              purchases: [...o.purchases, newPurchase],
            }
          : o,
      ),
      notifications: [...newNotifs, ...prev.notifications],
      history: [...newHistory, ...prev.history],
    }));

    pushToast(
      input.dispatchNow
        ? t('purchase.dispatchedToast', { qty, supplier: cleanSupplier })
        : t('purchase.createdToast', { qty, supplier: cleanSupplier }),
      'success',
    );
    return { ok: true };
  };

  const dispatchPurchaseToStation = (purchaseId: string) => {
    if (!guardPermission('purchase.manage')) return;
    const order = state.orders.find((o) => o.purchases.some((p) => p.id === purchaseId));
    const purchase = order?.purchases.find((p) => p.id === purchaseId);
    if (!order || !purchase || purchase.status !== 'sourcing') return;

    if (backendMode === 'supabase') {
      void rpcDispatchPurchaseToStation(purchaseId)
        .then(() => {
          pushToast(
            t('purchase.dispatchedToast', {
              qty: purchase.quantityKg,
              supplier: purchase.supplierName,
            }),
            'success',
          );
          return refreshSupabaseData();
        })
        .catch(handleSupabaseMutationError);
      return;
    }

    const now = new Date().toISOString();
    const notif: AppNotification = {
      id: makeId('notif'),
      targetRole: 'warehouse',
      type: 'purchase_dispatched',
      severity: order.priority === 'urgent' ? 'urgent' : 'info',
      titleKey: 'notifications.types.purchase_dispatched_title',
      messageKey: 'notifications.types.purchase_dispatched_body',
      params: {
        ref: order.reference,
        supplier: purchase.supplierName,
        qty: purchase.quantityKg,
        product: order.product,
      },
      orderId: order.id,
      actorId: currentUser.id,
      isRead: false,
      createdAt: now,
    };

    const hist: HistoryEvent = {
      id: makeId('hist'),
      orderId: order.id,
      orderRef: order.reference,
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: 'history.actions.purchase_dispatched',
      params: { supplier: purchase.supplierName, qty: purchase.quantityKg },
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === order.id
          ? {
              ...o,
              purchases: o.purchases.map((p) =>
                p.id === purchaseId
                  ? {
                      ...p,
                      status: 'dispatched_to_station',
                      dispatchedAt: now,
                      dispatchedBy: currentUser.name,
                    }
                  : p,
              ),
            }
          : o,
      ),
      notifications: [notif, ...prev.notifications],
      history: [hist, ...prev.history],
    }));

    pushToast(
      t('purchase.dispatchedToast', { qty: purchase.quantityKg, supplier: purchase.supplierName }),
      'success',
    );
  };

  const deletePurchaseOrder = (purchaseId: string) => {
    if (!guardPermission('purchase.manage')) return;
    const order = state.orders.find((o) => o.purchases.some((p) => p.id === purchaseId));
    const purchase = order?.purchases.find((p) => p.id === purchaseId);
    if (!order || !purchase || purchase.status !== 'sourcing') return;

    if (backendMode === 'supabase') {
      void rpcDeletePurchaseOrder(purchaseId)
        .then(() => refreshSupabaseData())
        .catch(handleSupabaseMutationError);
      return;
    }

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === order.id
          ? { ...o, purchases: o.purchases.filter((p) => p.id !== purchaseId) }
          : o,
      ),
    }));
  };

  const flagPurchaseShortfall = async (orderId: string, note: string): Promise<ActionResult> => {
    if (!guardPermission('purchase.manage')) return { ok: false };
    const cleanNote = note.trim();
    const order = state.orders.find((o) => o.id === orderId);
    if (!order || !cleanNote) return { ok: false };
    const bought = order.purchases.reduce((sum, p) => sum + p.quantityKg, 0);
    if (bought >= order.forwardedToPurchaseKg) return { ok: false };

    if (backendMode === 'supabase') {
      try {
        await rpcFlagPurchaseShortfall(orderId, cleanNote);
        pushToast(t('purchase.shortfallSentToast'), 'warning');
        await refreshSupabaseData();
        return { ok: true };
      } catch (err) {
        handleSupabaseMutationError(err);
        return { ok: false, errorMessage: extractErrorMessage(err) };
      }
    }

    const now = new Date().toISOString();
    const hist: HistoryEvent = {
      id: makeId('hist'),
      orderId: order.id,
      orderRef: order.reference,
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: 'history.actions.purchase_shortfall_flagged',
      params: { note: cleanNote },
      occurredAt: now,
    };

    const newNotifs: AppNotification[] = (['commercial', 'admin'] as UserRole[]).map((role) => ({
      id: makeId('notif'),
      targetRole: role,
      type: 'sourcing_shortfall',
      severity: 'urgent',
      titleKey: 'notifications.types.sourcing_shortfall_title',
      messageKey: 'notifications.types.sourcing_shortfall_body',
      params: { ref: order.reference, product: order.product, note: cleanNote },
      orderId: order.id,
      actorId: currentUser.id,
      isRead: false,
      createdAt: now,
    }));

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId ? { ...o, shortfallFlagged: true, shortfallNote: cleanNote } : o,
      ),
      notifications: [...newNotifs, ...prev.notifications],
      history: [hist, ...prev.history],
    }));

    pushToast(t('purchase.shortfallSentToast'), 'warning');
    return { ok: true };
  };

  const addOrderComment = async (orderId: string, body: string): Promise<ActionResult> => {
    if (!guardPermission('order.comment')) return { ok: false };
    const cleanBody = body.trim();
    const order = state.orders.find((o) => o.id === orderId);
    if (!order || !cleanBody) return { ok: false };

    if (backendMode === 'supabase') {
      try {
        await rpcAddOrderComment(orderId, cleanBody);
        pushToast(t('comments.addedToast'), 'success');
        await refreshSupabaseData();
        return { ok: true };
      } catch (err) {
        handleSupabaseMutationError(err);
        return { ok: false, errorMessage: extractErrorMessage(err) };
      }
    }

    const now = new Date().toISOString();
    const newComment: OrderComment = {
      id: makeId('cmt'),
      orderId: order.id,
      authorName: currentUser.name,
      authorRole: currentUser.role,
      body: cleanBody,
      createdAt: now,
    };

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId ? { ...o, comments: [...(o.comments ?? []), newComment] } : o,
      ),
    }));

    pushToast(t('comments.addedToast'), 'success');
    return { ok: true };
  };
  const confirmPickupDone = (orderId: string, allocationId: string) => {
    if (!guardPermission('transport.confirm_pickup')) return;
    const order = state.orders.find((o) => o.id === orderId);
    const alloc = order?.allocations.find((a) => a.id === allocationId);
    if (!order || !alloc || alloc.harvestStatus !== 'completed' || alloc.pickupDone) return;
    const farmName = getFarmName(alloc.farmId, alloc.farmNameSnapshot);

    if (backendMode === 'supabase') {
      void rpcConfirmPickupDone(orderId, allocationId)
        .then(() => {
          pushToast(t('transport.doneToast', { farm: farmName, ref: order.reference }), 'success');
          return refreshSupabaseData();
        })
        .catch(handleSupabaseMutationError);
      return;
    }

    const now = new Date().toISOString();
    const notif: AppNotification = {
      id: makeId('notif'),
      targetRole: 'warehouse',
      type: 'pickup_done',
      severity: order.priority === 'urgent' ? 'urgent' : 'info',
      titleKey: 'notifications.types.pickup_done_title',
      messageKey: 'notifications.types.pickup_done_body',
      params: {
        ref: order.reference,
        farm: farmName,
        qty: alloc.allocatedQtyKg,
        product: order.product,
      },
      orderId: order.id,
      allocationId: alloc.id,
      actorId: currentUser.id,
      isRead: false,
      createdAt: now,
    };

    const hist: HistoryEvent = {
      id: makeId('hist'),
      orderId: order.id,
      orderRef: order.reference,
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: 'history.actions.pickup_confirmed',
      params: { farm: farmName },
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              allocations: o.allocations.map((a) =>
                a.id === allocationId
                  ? { ...a, pickupDone: true, pickupDoneAt: now, pickupDoneBy: currentUser.name }
                  : a,
              ),
            }
          : o,
      ),
      notifications: [notif, ...prev.notifications],
      history: [hist, ...prev.history],
    }));

    pushToast(t('transport.doneToast', { farm: farmName, ref: order.reference }), 'success');
  };

  const confirmWarehouseReceived = (orderId: string, allocationId: string) => {
    if (!guardPermission('warehouse.confirm_received')) return;
    const order = state.orders.find((o) => o.id === orderId);
    const alloc = order?.allocations.find((a) => a.id === allocationId);
    if (!order || !alloc || !alloc.pickupDone || alloc.receivedDone) return;
    const farmName = getFarmName(alloc.farmId, alloc.farmNameSnapshot);

    if (backendMode === 'supabase') {
      void rpcConfirmWarehouseReceived(orderId, allocationId)
        .then((orderCompleted) => {
          if (orderCompleted) {
            pushToast(t('warehouse.orderCompletedToast', { ref: order.reference }), 'success');
          } else {
            pushToast(t('warehouse.receivedToast', { farm: farmName, ref: order.reference }), 'success');
          }
          return refreshSupabaseData();
        })
        .catch(handleSupabaseMutationError);
      return;
    }

    const now = new Date().toISOString();
    const updatedAllocations = order.allocations.map((a) =>
      a.id === allocationId
        ? { ...a, receivedDone: true, receivedDoneAt: now, receivedDoneBy: currentUser.name }
        : a,
    );

    const allDone = isOrderFullyCompleted({ ...order, allocations: updatedAllocations });

    const newHistory: HistoryEvent[] = [
      {
        id: makeId('hist'),
        orderId: order.id,
        orderRef: order.reference,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        actionKey: 'history.actions.warehouse_received',
        params: { farm: farmName },
        occurredAt: now,
      },
    ];

    const newNotifs: AppNotification[] = [];

    if (allDone) {
      newHistory.unshift({
        id: makeId('hist'),
        orderId: order.id,
        orderRef: order.reference,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        actionKey: 'history.actions.order_completed',
        params: {},
        occurredAt: now,
      });

      const rolesToNotify: UserRole[] = ['commercial', 'admin'];
      for (const role of rolesToNotify) {
        newNotifs.push({
          id: makeId('notif'),
          targetRole: role,
          type: 'order_completed',
          severity: 'success',
          titleKey: 'notifications.types.order_completed_title',
          messageKey: 'notifications.types.order_completed_body',
          params: { ref: order.reference, product: order.product, qty: order.quantityKg },
          orderId: order.id,
          actorId: currentUser.id,
          isRead: false,
          createdAt: now,
        });
      }
    }

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: allDone ? 'completed' : o.status,
              completedAt: allDone ? now : o.completedAt,
              allocations: updatedAllocations,
            }
          : o,
      ),
      notifications: [...newNotifs, ...prev.notifications],
      history: [...newHistory, ...prev.history],
    }));

    if (allDone) {
      pushToast(t('warehouse.orderCompletedToast', { ref: order.reference }), 'success');
    } else {
      pushToast(t('warehouse.receivedToast', { farm: farmName, ref: order.reference }), 'success');
    }
  };

  const confirmPurchaseReceived = (orderId: string, purchaseId: string) => {
    if (!guardPermission('warehouse.confirm_received')) return;
    const order = state.orders.find((o) => o.id === orderId);
    const purchase = order?.purchases.find((p) => p.id === purchaseId);
    if (!order || !purchase || purchase.status !== 'dispatched_to_station' || purchase.receivedDone) {
      return;
    }

    if (backendMode === 'supabase') {
      void rpcConfirmPurchaseReceived(orderId, purchaseId)
        .then((orderCompleted) => {
          if (orderCompleted) {
            pushToast(t('warehouse.orderCompletedToast', { ref: order.reference }), 'success');
          } else {
            pushToast(
              t('warehouse.purchaseReceivedToast', {
                supplier: purchase.supplierName,
                ref: order.reference,
              }),
              'success',
            );
          }
          return refreshSupabaseData();
        })
        .catch(handleSupabaseMutationError);
      return;
    }

    const now = new Date().toISOString();
    const updatedPurchases: PurchaseOrder[] = order.purchases.map((p) =>
      p.id === purchaseId
        ? {
            ...p,
            status: 'received',
            receivedDone: true,
            receivedAt: now,
            receivedBy: currentUser.name,
          }
        : p,
    );

    const allDone = isOrderFullyCompleted({ ...order, purchases: updatedPurchases });

    const newHistory: HistoryEvent[] = [
      {
        id: makeId('hist'),
        orderId: order.id,
        orderRef: order.reference,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        actionKey: 'history.actions.purchase_received',
        params: { supplier: purchase.supplierName, qty: purchase.quantityKg },
        occurredAt: now,
      },
    ];

    const newNotifs: AppNotification[] = [];
    if (allDone) {
      newHistory.unshift({
        id: makeId('hist'),
        orderId: order.id,
        orderRef: order.reference,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        actionKey: 'history.actions.order_completed',
        params: {},
        occurredAt: now,
      });

      const rolesToNotify: UserRole[] = ['commercial', 'admin'];
      for (const role of rolesToNotify) {
        newNotifs.push({
          id: makeId('notif'),
          targetRole: role,
          type: 'order_completed',
          severity: 'success',
          titleKey: 'notifications.types.order_completed_title',
          messageKey: 'notifications.types.order_completed_body',
          params: { ref: order.reference, product: order.product, qty: order.quantityKg },
          orderId: order.id,
          actorId: currentUser.id,
          isRead: false,
          createdAt: now,
        });
      }
    }

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: allDone ? 'completed' : o.status,
              completedAt: allDone ? now : o.completedAt,
              purchases: updatedPurchases,
            }
          : o,
      ),
      notifications: [...newNotifs, ...prev.notifications],
      history: [...newHistory, ...prev.history],
    }));

    if (allDone) {
      pushToast(t('warehouse.orderCompletedToast', { ref: order.reference }), 'success');
    } else {
      pushToast(
        t('warehouse.purchaseReceivedToast', {
          supplier: purchase.supplierName,
          ref: order.reference,
        }),
        'success',
      );
    }
  };

  // ---- Admin Farm & Settings Mutations ----

  const addFarm = async (
    name: string,
    code?: string,
    farmType: FarmType = 'own',
  ): Promise<ActionResult> => {
    if (!guardPermission('admin.manage_farms')) return { ok: false };

    const cleanName = name.trim();
    const cleanCode = code?.trim() || undefined;
    if (!cleanName) return { ok: false, errorKey: 'admin.farmNameRequired' };

    const duplicate = state.farms.some(
      (f) =>
        f.name.toLowerCase() === cleanName.toLowerCase() ||
        (cleanCode && f.code && f.code.toLowerCase() === cleanCode.toLowerCase()),
    );
    if (duplicate) return { ok: false, errorKey: 'admin.farmDuplicateError' };

    if (backendMode === 'supabase') {
      try {
        await rpcAdminAddFarm(cleanName, cleanCode, farmType);
        pushToast(t('admin.farmAddedToast', { name: cleanName }), 'success');
        await refreshSupabaseData();
        return { ok: true };
      } catch (err) {
        return { ok: false, errorMessage: extractErrorMessage(err) };
      }
    }

    const now = new Date().toISOString();
    const farm: Farm = {
      id: makeId('farm'),
      name: cleanName,
      code: cleanCode,
      farmType,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    const hist: HistoryEvent = {
      id: makeId('hist'),
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: 'history.actions.admin_farm_created',
      params: { name: cleanName },
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      farms: [...prev.farms, farm],
      history: [hist, ...prev.history],
    }));

    pushToast(t('admin.farmAddedToast', { name: cleanName }), 'success');
    return { ok: true };
  };

  const updateFarm = async (
    farmId: string,
    name: string,
    code?: string,
    farmType: FarmType = 'own',
  ): Promise<ActionResult> => {
    if (!guardPermission('admin.manage_farms')) return { ok: false };

    const cleanName = name.trim();
    const cleanCode = code?.trim() || undefined;
    if (!cleanName) return { ok: false, errorKey: 'admin.farmNameRequired' };

    const duplicate = state.farms.some(
      (f) =>
        f.id !== farmId &&
        (f.name.toLowerCase() === cleanName.toLowerCase() ||
          (cleanCode && f.code && f.code.toLowerCase() === cleanCode.toLowerCase())),
    );
    if (duplicate) return { ok: false, errorKey: 'admin.farmDuplicateError' };

    if (backendMode === 'supabase') {
      try {
        await rpcAdminUpdateFarm(farmId, cleanName, cleanCode, farmType);
        pushToast(t('admin.farmUpdatedToast'), 'success');
        await refreshSupabaseData();
        return { ok: true };
      } catch (err) {
        return { ok: false, errorMessage: extractErrorMessage(err) };
      }
    }

    const now = new Date().toISOString();
    const hist: HistoryEvent = {
      id: makeId('hist'),
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: 'history.actions.admin_farm_updated',
      params: { name: cleanName },
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      farms: prev.farms.map((f) =>
        f.id === farmId
          ? { ...f, name: cleanName, code: cleanCode, farmType, updatedAt: now }
          : f,
      ),
      history: [hist, ...prev.history],
    }));

    pushToast(t('admin.farmUpdatedToast'), 'success');
    return { ok: true };
  };

  const toggleFarmActive = (farmId: string) => {
    if (!guardPermission('admin.manage_farms')) return;
    const target = state.farms.find((f) => f.id === farmId);
    if (!target) return;
    const nextActive = !target.isActive;
    const statusLabel = nextActive ? t('common.active').toLowerCase() : t('common.inactive').toLowerCase();

    if (backendMode === 'supabase') {
      void rpcAdminToggleFarmActive(farmId)
        .then(() => {
          pushToast(t('admin.farmStatusToast', { name: target.name, status: statusLabel }), 'info');
          return refreshSupabaseData();
        })
        .catch(handleSupabaseMutationError);
      return;
    }

    const now = new Date().toISOString();
    const hist: HistoryEvent = {
      id: makeId('hist'),
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: 'history.actions.admin_farm_toggled',
      params: { name: target.name, status: statusLabel },
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      farms: prev.farms.map((f) =>
        f.id === farmId ? { ...f, isActive: nextActive, updatedAt: now } : f,
      ),
      history: [hist, ...prev.history],
    }));

    pushToast(t('admin.farmStatusToast', { name: target.name, status: statusLabel }), 'info');
  };

  const updateHarvestSettings = (nextSettings: HarvestSettings) => {
    if (!guardPermission('admin.manage_settings')) return;

    const cleanedSteps = Array.from(
      new Set([
        ...nextSettings.progressSteps.filter((n) => Number.isInteger(n) && n >= 1 && n <= 100),
        100,
      ]),
    ).sort((a, b) => a - b);

    const safeInterval = Math.min(1440, Math.max(5, Math.round(nextSettings.reminderIntervalMinutes)));
    const safeThreshold = Math.min(99, Math.max(1, Math.round(nextSettings.transportPrepThresholdPct)));

    const seenProducts = new Set<string>();
    const cleanedProducts: string[] = [];
    for (const raw of nextSettings.productSuggestions ?? []) {
      const trimmed = raw.trim().slice(0, 80);
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seenProducts.has(key)) continue;
      seenProducts.add(key);
      cleanedProducts.push(trimmed);
    }

    const sanitized: HarvestSettings = {
      progressSteps: cleanedSteps,
      reminderIntervalMinutes: safeInterval,
      transportPrepThresholdPct: safeThreshold,
      productSuggestions: cleanedProducts,
      maintenanceMode: state.settings.maintenanceMode,
      maintenanceEnabledAt: state.settings.maintenanceEnabledAt,
    };

    const productsChanged =
      cleanedProducts.length !== state.settings.productSuggestions.length ||
      cleanedProducts.some((p, idx) => p !== state.settings.productSuggestions[idx]);

    if (backendMode === 'supabase') {
      void (async () => {
        await rpcAdminUpdateHarvestSettings(sanitized);
        if (productsChanged) {
          await rpcAdminUpdateProductSuggestions(cleanedProducts);
        }
        pushToast(t('admin.settingsSavedToast'), 'success');
        await refreshSupabaseData();
      })().catch((err) => {
        const msg = extractErrorMessage(err);
        if (msg.includes('rpc_admin_update_product_suggestions')) {
          pushToast(
            'Run supabase/migrations/0004_admin_product_suggestions.sql in Supabase SQL Editor to save product suggestions.',
            'warning',
          );
        } else {
          pushToast(t('auth.serverError', { message: msg }), 'warning');
        }
      });
      return;
    }

    const now = new Date().toISOString();
    const hist: HistoryEvent = {
      id: makeId('hist'),
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: 'history.actions.admin_settings_updated',
      params: {
        steps: cleanedSteps.map((s) => `${s}%`).join(', '),
        interval: safeInterval,
        threshold: safeThreshold,
      },
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      settings: sanitized,
      history: [hist, ...prev.history],
    }));

    pushToast(t('admin.settingsSavedToast'), 'success');
  };

  const setMaintenanceMode = async (enabled: boolean): Promise<boolean> => {
    if (!guardPermission('admin.manage_settings')) return false;

    if (backendMode === 'supabase') {
      try {
        const nextEnabled = await rpcAdminSetMaintenanceMode(enabled);
        pushToast(
          nextEnabled ? t('admin.maintenanceEnabledToast') : t('admin.maintenanceDisabledToast'),
          nextEnabled ? 'warning' : 'success',
        );
        await refreshSupabaseData();
        return true;
      } catch (err) {
        const msg = extractErrorMessage(err);
        if (msg.includes('rpc_admin_set_maintenance_mode')) {
          pushToast(
            'Run supabase/migrations/0005_maintenance_mode.sql in Supabase SQL Editor to enable Maintenance Mode.',
            'warning',
          );
        } else {
          pushToast(t('auth.serverError', { message: msg }), 'warning');
        }
        return false;
      }
    }

    const now = new Date().toISOString();
    const hist: HistoryEvent = {
      id: makeId('hist'),
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: enabled
        ? 'history.actions.admin_maintenance_enabled'
        : 'history.actions.admin_maintenance_disabled',
      params: {},
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        maintenanceMode: enabled,
        maintenanceEnabledAt: enabled ? now : undefined,
      },
      history: [hist, ...prev.history],
    }));

    pushToast(
      enabled ? t('admin.maintenanceEnabledToast') : t('admin.maintenanceDisabledToast'),
      enabled ? 'warning' : 'success',
    );
    return true;
  };

  // ---- Admin User Management Mutations ----

  const addUser = async (input: CreateUserInput): Promise<ActionResult> => {
    if (!guardPermission('admin.manage_users')) return { ok: false };

    const cleanName = input.name.trim();
    const cleanEmail = input.email.trim().toLowerCase();
    if (!cleanName) return { ok: false, errorKey: 'admin.userNameRequired' };
    if (!cleanEmail || !cleanEmail.includes('@')) return { ok: false, errorKey: 'admin.userEmailRequired' };
    if (input.password.length < 6) return { ok: false, errorKey: 'admin.userPasswordTooShort' };

    const duplicate = state.users.some((u) => u.email.toLowerCase() === cleanEmail);
    if (duplicate) return { ok: false, errorKey: 'admin.userDuplicateEmail' };

    if (backendMode === 'supabase') {
      try {
        await invokeAdminManageUsers({
          action: 'create_user',
          name: cleanName,
          email: cleanEmail,
          role: input.role,
          defaultLanguage: input.defaultLanguage,
          password: input.password,
        });
        pushToast(t('admin.userAddedToast', { name: cleanName }), 'success');
        await refreshSupabaseData();
        return { ok: true };
      } catch (err) {
        return { ok: false, errorMessage: extractErrorMessage(err) };
      }
    }

    const now = new Date().toISOString();
    const newUser: DemoUser = {
      id: makeId('usr'),
      name: cleanName,
      email: cleanEmail,
      role: input.role,
      defaultLanguage: input.defaultLanguage,
      initials: computeInitials(cleanName),
      isActive: true,
      passwordUpdatedAt: now,
    };

    const hist: HistoryEvent = {
      id: makeId('hist'),
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: 'history.actions.admin_user_created',
      params: { name: cleanName, role: t(`roles.${input.role}`) },
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      users: [...prev.users, newUser],
      history: [hist, ...prev.history],
    }));

    pushToast(t('admin.userAddedToast', { name: cleanName }), 'success');
    return { ok: true };
  };

  const updateUser = async (userId: string, input: UpdateUserInput): Promise<ActionResult> => {
    if (!guardPermission('admin.manage_users')) return { ok: false };

    const target = state.users.find((u) => u.id === userId);
    if (!target) return { ok: false };

    const cleanName = input.name.trim();
    const cleanEmail = input.email.trim().toLowerCase();
    if (!cleanName) return { ok: false, errorKey: 'admin.userNameRequired' };
    if (!cleanEmail || !cleanEmail.includes('@')) return { ok: false, errorKey: 'admin.userEmailRequired' };
    if (input.newPassword && input.newPassword.length < 6) {
      return { ok: false, errorKey: 'admin.userPasswordTooShort' };
    }
    if (userId === currentUser.id && input.role !== 'admin') {
      return { ok: false, errorKey: 'admin.userSelfProtected' };
    }

    const duplicate = state.users.some(
      (u) => u.id !== userId && u.email.toLowerCase() === cleanEmail,
    );
    if (duplicate) return { ok: false, errorKey: 'admin.userDuplicateEmail' };

    if (backendMode === 'supabase') {
      try {
        await invokeAdminManageUsers({
          action: 'update_user',
          userId,
          name: cleanName,
          email: cleanEmail,
          role: input.role,
          defaultLanguage: input.defaultLanguage,
          newPassword: input.newPassword,
        });
        pushToast(t('admin.userUpdatedToast', { name: cleanName }), 'success');
        await refreshSupabaseData();
        return { ok: true };
      } catch (err) {
        return { ok: false, errorMessage: extractErrorMessage(err) };
      }
    }

    const now = new Date().toISOString();
    const hist: HistoryEvent = {
      id: makeId('hist'),
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: 'history.actions.admin_user_updated',
      params: { name: cleanName, role: t(`roles.${input.role}`) },
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === userId
          ? {
              ...u,
              name: cleanName,
              email: cleanEmail,
              role: input.role,
              defaultLanguage: input.defaultLanguage,
              initials: computeInitials(cleanName),
              passwordUpdatedAt: input.newPassword ? now : u.passwordUpdatedAt,
            }
          : u,
      ),
      history: [hist, ...prev.history],
    }));

    setUserLanguages((prev) => ({ ...prev, [userId]: input.defaultLanguage }));
    pushToast(t('admin.userUpdatedToast', { name: cleanName }), 'success');
    return { ok: true };
  };

  const toggleUserActive = async (userId: string): Promise<ActionResult> => {
    if (!guardPermission('admin.manage_users')) return { ok: false };

    if (userId === currentUser.id) {
      pushToast(t('admin.userSelfProtected'), 'warning');
      return { ok: false, errorKey: 'admin.userSelfProtected' };
    }

    const target = state.users.find((u) => u.id === userId);
    if (!target) return { ok: false };

    const nextActive = !target.isActive;
    const statusLabel = nextActive ? t('common.active').toLowerCase() : t('common.inactive').toLowerCase();

    if (backendMode === 'supabase') {
      try {
        await invokeAdminManageUsers({ action: 'toggle_active', userId });
        pushToast(t('admin.userStatusToast', { name: target.name, status: statusLabel }), 'info');
        await refreshSupabaseData();
        return { ok: true };
      } catch (err) {
        const message = extractErrorMessage(err);
        pushToast(t('auth.serverError', { message }), 'warning');
        return { ok: false, errorMessage: message };
      }
    }

    const now = new Date().toISOString();
    const hist: HistoryEvent = {
      id: makeId('hist'),
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actionKey: 'history.actions.admin_user_toggled',
      params: { name: target.name, status: statusLabel },
      occurredAt: now,
    };

    setState((prev) => ({
      ...prev,
      users: prev.users.map((u) => (u.id === userId ? { ...u, isActive: nextActive } : u)),
      history: [hist, ...prev.history],
    }));

    pushToast(t('admin.userStatusToast', { name: target.name, status: statusLabel }), 'info');
    return { ok: true };
  };

  // ---- Notifications ----

  const markNotificationRead = (id: string) => {
    if (backendMode === 'supabase') {
      setState((prev) => ({
        ...prev,
        notifications: prev.notifications.map((n) => (n.id === id ? { ...n, isRead: true } : n)),
      }));
      void rpcMarkNotificationRead(id).catch(() => void refreshSupabaseData());
      return;
    }

    setState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => (n.id === id ? { ...n, isRead: true } : n)),
    }));
  };

  const markAllNotificationsRead = (role: UserRole | 'all') => {
    const matchesTarget = (n: AppNotification) =>
      role === 'all' ||
      n.targetRole === role ||
      (role === 'farm_coordinator' && n.targetRole === 'producer_manager');

    if (backendMode === 'supabase') {
      setState((prev) => ({
        ...prev,
        notifications: prev.notifications.map((n) =>
          matchesTarget(n) ? { ...n, isRead: true } : n,
        ),
      }));
      void rpcMarkAllNotificationsRead().catch(() => void refreshSupabaseData());
      return;
    }

    setState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) =>
        matchesTarget(n) ? { ...n, isRead: true } : n,
      ),
    }));
  };

  const resetDemoData = () => {
    if (backendMode !== 'demo') return;
    const fresh = createInitialSeedState();
    setState(fresh);
    setUserLanguages({});
    setDemoSession({ userId: fresh.users[0].id });
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LANG_PREFS_STORAGE_KEY);
  };

  const value = useMemo<HarvestFlowContextValue>(
    () => ({
      backendMode,
      authLoading,
      state,
      isAuthenticated,
      currentRole,
      currentUser,
      language,
      activeTab,
      setActiveTab,
      adminDepartment,
      setAdminDepartment,
      adminMgmtTab,
      setAdminMgmtTab,
      refreshWorkspace,
      setMaintenanceMode,
      toasts,
      dismissToast,
      reminderPopupNotifications,
      dismissReminderPopup,
      signInWithPassword,
      signInAsUser,
      signOut,
      switchDemoRole,
      setLanguage,
      getUserSavedLanguage,
      hasPermission,
      createOrder,
      saveOrderAllocations,
      startHarvesting,
      saveProducerAllocations,
      startProducerHarvesting,
      updateFarmProgress,
      correctFarmProgress,
      triggerActiveReminders,
      addPurchaseOrder,
      dispatchPurchaseToStation,
      deletePurchaseOrder,
      flagPurchaseShortfall,
      addOrderComment,
      confirmPickupDone,
      confirmWarehouseReceived,
      confirmPurchaseReceived,
      addFarm,
      updateFarm,
      toggleFarmActive,
      updateHarvestSettings,
      addUser,
      updateUser,
      toggleUserActive,
      markNotificationRead,
      markAllNotificationsRead,
      getFarmName,
      getFarmUsageCount,
      resetDemoData,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      backendMode,
      authLoading,
      state,
      supabaseUser,
      demoSession,
      userLanguages,
      activeTab,
      adminDepartment,
      adminMgmtTab,
      toasts,
      reminderPopupNotifications,
    ],
  );

  return <HarvestFlowContext.Provider value={value}>{children}</HarvestFlowContext.Provider>;
}

export function useHarvestFlow(): HarvestFlowContextValue {
  const ctx = useContext(HarvestFlowContext);
  if (!ctx) {
    throw new Error('useHarvestFlow must be used inside HarvestFlowProvider');
  }
  return ctx;
}
