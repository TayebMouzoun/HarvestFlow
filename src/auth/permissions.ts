import type { AppNotification, UserRole } from '../types/domain';

export type Permission =
  | 'order.create'
  | 'order.comment'
  | 'harvest.allocate'
  | 'harvest.start'
  | 'harvest.update_progress'
  | 'harvest.trigger_reminders'
  | 'producer.allocate'
  | 'producer.start'
  | 'producer.update_progress'
  | 'purchase.manage'
  | 'transport.confirm_pickup'
  | 'warehouse.confirm_received'
  | 'admin.manage_farms'
  | 'admin.manage_settings'
  | 'admin.manage_users'
  | 'admin.switch_departments';

export type DepartmentKey =
  | 'commercial'
  | 'farm_coordinator'
  | 'producer_manager'
  | 'purchase_agent'
  | 'transport'
  | 'warehouse';

export type NavTabId =
  | 'dashboard'
  | 'workspace'
  | 'departments'
  | 'management'
  | 'notifications'
  | 'history';

/**
 * Frontend permission matrix simulating backend authorization.
 * In Phase 3, these exact rules are enforced server-side via Supabase Auth + PostgreSQL RLS.
 */
export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  admin: [
    'order.create',
    'order.comment',
    'harvest.allocate',
    'harvest.start',
    'harvest.update_progress',
    'harvest.trigger_reminders',
    'producer.allocate',
    'producer.start',
    'producer.update_progress',
    'purchase.manage',
    'transport.confirm_pickup',
    'warehouse.confirm_received',
    'admin.manage_farms',
    'admin.manage_settings',
    'admin.manage_users',
    'admin.switch_departments',
  ],
  commercial: ['order.create', 'order.comment'],
  farm_coordinator: [
    'order.comment',
    'harvest.allocate',
    'harvest.start',
    'harvest.update_progress',
    'harvest.trigger_reminders',
    'producer.allocate',
    'producer.start',
    'producer.update_progress',
  ],
  producer_manager: [
    'order.comment',
    'producer.allocate',
    'producer.start',
    'producer.update_progress',
    'harvest.trigger_reminders',
  ],
  purchase_agent: ['order.comment', 'purchase.manage'],
  transport: ['order.comment', 'transport.confirm_pickup'],
  warehouse: ['order.comment', 'warehouse.confirm_received'],
  viewer: [],
};

export function canPerform(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/**
 * Agents receive notifications targeted at their role except notifications
 * triggered by their own actions. Admin visibility stays unchanged.
 */
export function isNotificationVisibleToUser(
  notification: AppNotification,
  role: UserRole,
  userId: string,
): boolean {
  if (role === 'admin') return true;
  if (role === 'viewer') return false;
  const matchesRole =
    notification.targetRole === role ||
    (role === 'farm_coordinator' && notification.targetRole === 'producer_manager');
  if (!matchesRole) return false;
  if (notification.actorId && notification.actorId === userId) return false;
  return true;
}

export interface RoleNavItem {
  id: NavTabId;
  labelKey: string;
}

export function getRoleNavItems(role: UserRole): RoleNavItem[] {
  switch (role) {
    case 'commercial':
      return [
        { id: 'dashboard', labelKey: 'nav.dashboard' },
        { id: 'workspace', labelKey: 'nav.orders' },
        { id: 'notifications', labelKey: 'nav.notifications' },
        { id: 'history', labelKey: 'nav.history' },
      ];
    case 'farm_coordinator':
      return [
        { id: 'dashboard', labelKey: 'nav.dashboard' },
        { id: 'workspace', labelKey: 'nav.harvests' },
        { id: 'notifications', labelKey: 'nav.notifications' },
        { id: 'history', labelKey: 'nav.history' },
      ];
    case 'producer_manager':
      return [
        { id: 'dashboard', labelKey: 'nav.dashboard' },
        { id: 'workspace', labelKey: 'nav.producerHarvests' },
        { id: 'notifications', labelKey: 'nav.notifications' },
        { id: 'history', labelKey: 'nav.history' },
      ];
    case 'purchase_agent':
      return [
        { id: 'dashboard', labelKey: 'nav.dashboard' },
        { id: 'workspace', labelKey: 'nav.purchases' },
        { id: 'notifications', labelKey: 'nav.notifications' },
        { id: 'history', labelKey: 'nav.history' },
      ];
    case 'transport':
      return [
        { id: 'dashboard', labelKey: 'nav.dashboard' },
        { id: 'workspace', labelKey: 'nav.transportQueue' },
        { id: 'notifications', labelKey: 'nav.notifications' },
        { id: 'history', labelKey: 'nav.history' },
      ];
    case 'warehouse':
      return [
        { id: 'dashboard', labelKey: 'nav.dashboard' },
        { id: 'workspace', labelKey: 'nav.warehouseQueue' },
        { id: 'notifications', labelKey: 'nav.notifications' },
        { id: 'history', labelKey: 'nav.history' },
      ];
    case 'viewer':
      return [
        { id: 'dashboard', labelKey: 'nav.dashboard' },
        { id: 'workspace', labelKey: 'nav.processTracking' },
        { id: 'history', labelKey: 'nav.history' },
      ];
    case 'admin':
      return [
        { id: 'dashboard', labelKey: 'nav.dashboard' },
        { id: 'departments', labelKey: 'nav.departments' },
        { id: 'management', labelKey: 'nav.management' },
        { id: 'notifications', labelKey: 'nav.notifications' },
        { id: 'history', labelKey: 'nav.history' },
      ];
    default:
      return [
        { id: 'dashboard', labelKey: 'nav.dashboard' },
        { id: 'history', labelKey: 'nav.history' },
      ];
  }
}
