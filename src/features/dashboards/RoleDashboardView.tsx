import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  CheckCircle2,
  PackageCheck,
  Plus,
  ShoppingCart,
  Sprout,
  Truck,
  Users,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isNotificationVisibleToUser } from '../../auth/permissions';
import { useHarvestFlow } from '../../context/HarvestFlowContext';
import type { Order } from '../../types/domain';
import { formatKg } from '../../utils/format';
import {
  FarmTypeBadge,
  OrderStatusBadge,
  PriorityBadge,
  ProgressBar,
} from '../../components/ui/Badges';
import { OrderHistoryModal, type OrderModalTab } from '../../components/shared/OrderHistoryModal';
import { OrdersOverviewBoard } from '../../components/shared/OrdersOverviewBoard';

interface KpiCardProps {
  label: string;
  value: number;
  tone?: 'default' | 'green' | 'amber' | 'red';
}

function KpiCard({ label, value, tone = 'default' }: KpiCardProps) {
  const styles =
    tone === 'red'
      ? 'border-red-200/80 bg-red-50/50 text-red-700'
      : tone === 'amber'
        ? 'border-amber-200/80 bg-amber-50/60 text-amber-900'
        : tone === 'green'
          ? 'border-emerald-200/80 bg-emerald-50/60 text-[#1b5e20]'
          : 'border-emerald-950/8 bg-white text-[#1a241e]';

  return (
    <div className={`rounded-2xl border p-3.5 shadow-2xs transition sm:p-4.5 ${styles}`}>
      <div className="truncate text-[11px] font-semibold uppercase tracking-wider opacity-75 sm:text-xs">
        {label}
      </div>
      <div className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">{value}</div>
    </div>
  );
}

export function RoleDashboardView() {
  const { t } = useTranslation();
  const {
    state,
    currentRole,
    currentUser,
    language,
    setActiveTab,
    triggerActiveReminders,
    getFarmName,
  } = useHarvestFlow();

  const [historyOrder, setHistoryOrder] = useState<Order | null>(null);
  const [historyTab, setHistoryTab] = useState<OrderModalTab>('timeline');
  const openHistoryModal = (order: Order, tab: OrderModalTab = 'timeline') => {
    setHistoryTab(tab);
    setHistoryOrder(order);
  };

  const unreadCount = state.notifications.filter(
    (n) => !n.isRead && isNotificationVisibleToUser(n, currentRole, currentUser.id),
  ).length;

  const threshold = state.settings.transportPrepThresholdPct;

  // COMMERCIAL DASHBOARD
  if (currentRole === 'commercial') {
    const activeOrders = state.orders.filter((o) => o.status !== 'completed');
    const urgentOrders = activeOrders.filter((o) => o.priority === 'urgent');
    const completedOrders = state.orders.filter((o) => o.status === 'completed');

    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#1a241e]">
              {t('dashboard.welcome', { name: currentUser.name })}
            </h1>
            <p className="mt-1 text-sm text-[#5a6b60]">{t('commercial.subtitle')}</p>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('workspace')}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#1b5e20] px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#144718]"
          >
            <Plus className="h-5 w-5" />
            {t('commercial.createButton')}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <KpiCard label={t('dashboard.kpis.totalOrders')} value={state.orders.length} />
          <KpiCard
            label={t('dashboard.kpis.urgentOrders')}
            value={urgentOrders.length}
            tone={urgentOrders.length > 0 ? 'red' : 'default'}
          />
          <KpiCard label={t('dashboard.kpis.inProgress')} value={activeOrders.length} tone="green" />
          <KpiCard label={t('dashboard.kpis.completed')} value={completedOrders.length} />
        </div>

        <OrdersOverviewBoard
          orders={state.orders}
          transportPrepThresholdPct={threshold}
          onInspectHistory={openHistoryModal}
          onOpenWorkspace={() => setActiveTab('workspace')}
        />

        <OrderHistoryModal
          order={historyOrder}
          initialTab={historyTab}
          onClose={() => setHistoryOrder(null)}
        />
      </div>
    );
  }

  // FARM COORDINATOR (JUAN - Own Farms + Producteurs) DASHBOARD
  if (currentRole === 'farm_coordinator') {
    const pendingOwn = state.orders.filter((o) => {
      if (o.status === 'completed' || o.harvestStartedAt) return false;
      const ownAllocs = o.allocations.filter((a) => a.allocationTier === 'own');
      return ownAllocs.length === 0 && o.forwardedToProducerKg === 0;
    });
    const pendingProducer = state.orders.filter((o) => {
      if (o.status === 'completed' || o.producerHarvestStartedAt || o.forwardedToProducerKg <= 0) {
        return false;
      }
      const prodAllocs = o.allocations.filter((a) => a.allocationTier === 'producer');
      return prodAllocs.length === 0 && o.forwardedToPurchaseKg === 0;
    });

    const readyOwn = state.orders.filter((o) => {
      if (o.status === 'completed' || o.harvestStartedAt) return false;
      return o.allocations.some((a) => a.allocationTier === 'own');
    });
    const readyProducer = state.orders.filter((o) => {
      if (o.status === 'completed' || o.producerHarvestStartedAt) return false;
      return o.allocations.some((a) => a.allocationTier === 'producer');
    });

    const activeHarvestItems = state.orders
      .filter((o) => o.status === 'in_progress')
      .flatMap((order) =>
        order.allocations
          .filter((a) => a.harvestStatus === 'in_progress')
          .map((alloc) => ({
            order,
            alloc,
            farmName: getFarmName(alloc.farmId, alloc.farmNameSnapshot),
          })),
      );

    const pendingTotal = pendingOwn.length + pendingProducer.length;
    const readyTotal = readyOwn.length + readyProducer.length;
    const attentionItems = [
      ...pendingOwn.map((order) => ({ order, tier: 'own' as const, isReady: false })),
      ...pendingProducer.map((order) => ({ order, tier: 'producer' as const, isReady: false })),
      ...readyOwn.map((order) => ({ order, tier: 'own' as const, isReady: true })),
      ...readyProducer.map((order) => ({ order, tier: 'producer' as const, isReady: true })),
    ];

    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#1a241e]">
              {t('dashboard.welcome', { name: currentUser.name })}
            </h1>
            <p className="mt-1 text-sm text-[#5a6b60]">{t('harvest.subtitle')}</p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => triggerActiveReminders()}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              <BellRing className="h-4 w-4" />
              {t('harvest.simulateReminder')}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('workspace')}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#1b5e20] px-4 text-sm font-semibold text-white hover:bg-[#144718]"
            >
              <Sprout className="h-4 w-4" />
              {t('nav.harvests')}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <KpiCard
            label={t('dashboard.kpis.pendingAllocation')}
            value={pendingTotal}
            tone={pendingTotal > 0 ? 'amber' : 'default'}
          />
          <KpiCard
            label={t('dashboard.kpis.readyToStart')}
            value={readyTotal}
            tone="default"
          />
          <KpiCard
            label={t('dashboard.kpis.activeFarmsHarvesting')}
            value={activeHarvestItems.length}
            tone="green"
          />
          <KpiCard
            label={t('dashboard.kpis.unreadAlerts')}
            value={unreadCount}
            tone={unreadCount > 0 ? 'red' : 'default'}
          />
        </div>

        {/* Orders needing Juan's setup/start across Own Farms & Producteurs */}
        {attentionItems.length > 0 && (
          <section className="rounded-2xl border border-amber-200 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#1a241e]">{t('harvest.pendingTitle')}</h2>
              <button
                type="button"
                onClick={() => setActiveTab('workspace')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1b5e20] hover:underline"
              >
                {t('dashboard.openWorkspace')}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-4 divide-y divide-emerald-900/8">
              {attentionItems.map(({ order, tier, isReady }) => (
                <div
                  key={`${order.id}-${tier}`}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#1b5e20]">{order.reference}</span>
                      <FarmTypeBadge farmType={tier} />
                      <PriorityBadge priority={order.priority} />
                      <OrderStatusBadge status={order.status} order={order} />
                    </div>
                    <p className="mt-1 text-sm text-[#1a241e]">
                      <strong className="font-bold text-[#111c15]">{order.product}</strong> ·{' '}
                      {formatKg(
                        tier === 'producer' ? order.forwardedToProducerKg : order.quantityKg,
                        language,
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('workspace')}
                    className="rounded-xl bg-[#1b5e20] px-4 py-2 text-xs font-semibold text-white hover:bg-[#144718]"
                  >
                    {!isReady
                      ? tier === 'producer'
                        ? t('producer.allocateButton')
                        : t('harvest.allocateButton')
                      : tier === 'producer'
                        ? t('producer.startHarvestButton')
                        : t('harvest.startHarvestButton')}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Active farms currently harvesting */}
        {activeHarvestItems.length > 0 && (
          <section className="rounded-2xl border border-emerald-900/10 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-semibold text-[#1a241e]">
                <Sprout className="h-4 w-4 text-[#1b5e20]" />
                {t('dashboard.activeHarvestsTitle')} ({activeHarvestItems.length})
              </h2>
              <button
                type="button"
                onClick={() => setActiveTab('workspace')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1b5e20] hover:underline"
              >
                {t('dashboard.openWorkspace')}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {activeHarvestItems.map(({ order, alloc, farmName }) => (
                <div
                  key={alloc.id}
                  className="rounded-xl border border-emerald-900/10 bg-[#fafcfa] p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-[#1b5e20]">{order.reference}</span>
                      <FarmTypeBadge farmType={alloc.allocationTier} />
                      <PriorityBadge priority={order.priority} />
                    </div>
                    <span className="text-base font-bold text-[#1b5e20]">
                      {alloc.currentProgressPct}%
                    </span>
                  </div>
                  <div className="mt-1 text-sm font-semibold text-[#1a241e]">{farmName}</div>
                  <p className="text-xs text-[#5a6b60]">
                    {order.product} · {formatKg(alloc.allocatedQtyKg, language)}
                  </p>
                  <div className="mt-2.5">
                    <ProgressBar
                      value={alloc.currentProgressPct}
                      highlight={
                        alloc.currentProgressPct >= threshold && alloc.currentProgressPct < 100
                          ? 'amber'
                          : 'green'
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <OrdersOverviewBoard
          orders={state.orders}
          transportPrepThresholdPct={threshold}
          onInspectHistory={openHistoryModal}
          onOpenWorkspace={() => setActiveTab('workspace')}
        />

        <OrderHistoryModal
          order={historyOrder}
          initialTab={historyTab}
          onClose={() => setHistoryOrder(null)}
        />
      </div>
    );
  }

  // PRODUCER MANAGER DASHBOARD
  if (currentRole === 'producer_manager') {
    const producerOrders = state.orders.filter(
      (o) =>
        o.status !== 'completed' &&
        (o.forwardedToProducerKg > 0 || o.allocations.some((a) => a.allocationTier === 'producer')),
    );
    const pendingSplitOrStart = producerOrders.filter((o) => !o.producerHarvestStartedAt);
    const activeHarvestItems = state.orders
      .filter((o) => o.status === 'in_progress')
      .flatMap((order) =>
        order.allocations
          .filter((a) => a.allocationTier === 'producer' && a.harvestStatus === 'in_progress')
          .map((alloc) => ({
            order,
            alloc,
            farmName: getFarmName(alloc.farmId, alloc.farmNameSnapshot),
          })),
      );

    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#1a241e]">
              {t('dashboard.welcome', { name: currentUser.name })}
            </h1>
            <p className="mt-1 text-sm text-[#5a6b60]">{t('producer.subtitle')}</p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => triggerActiveReminders()}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              <BellRing className="h-4 w-4" />
              {t('harvest.simulateReminder')}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('workspace')}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#1b5e20] px-4 text-sm font-semibold text-white hover:bg-[#144718]"
            >
              <Users className="h-4 w-4" />
              {t('nav.producers')}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <KpiCard
            label={t('dashboard.kpis.awaitingSourcing')}
            value={pendingSplitOrStart.length}
            tone={pendingSplitOrStart.length > 0 ? 'amber' : 'default'}
          />
          <KpiCard
            label={t('dashboard.kpis.activeFarmsHarvesting')}
            value={activeHarvestItems.length}
            tone="green"
          />
          <KpiCard label={t('dashboard.kpis.inProgress')} value={producerOrders.length} />
          <KpiCard
            label={t('dashboard.kpis.unreadAlerts')}
            value={unreadCount}
            tone={unreadCount > 0 ? 'red' : 'default'}
          />
        </div>

        {pendingSplitOrStart.length > 0 && (
          <section className="rounded-2xl border border-amber-200 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#1a241e]">{t('producer.pendingTitle')}</h2>
              <button
                type="button"
                onClick={() => setActiveTab('workspace')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1b5e20] hover:underline"
              >
                {t('dashboard.openWorkspace')}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-4 divide-y divide-emerald-900/8">
              {pendingSplitOrStart.map((order) => (
                <div
                  key={order.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#1b5e20]">{order.reference}</span>
                      <PriorityBadge priority={order.priority} />
                      <OrderStatusBadge status={order.status} order={order} />
                    </div>
                    <p className="mt-1 text-sm text-[#1a241e]">
                      <strong className="font-bold text-[#111c15]">{order.product}</strong> ·{' '}
                      {t('producer.budgetLabel')}:{' '}
                      <span className="font-semibold text-amber-800">
                        {formatKg(order.forwardedToProducerKg, language)}
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('workspace')}
                    className="rounded-xl bg-[#1b5e20] px-4 py-2 text-xs font-semibold text-white hover:bg-[#144718]"
                  >
                    {order.allocations.some((a) => a.allocationTier === 'producer')
                      ? t('producer.startHarvestButton')
                      : t('producer.allocateButton')}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {activeHarvestItems.length > 0 && (
          <section className="rounded-2xl border border-emerald-900/10 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-semibold text-[#1a241e]">
                <Sprout className="h-4 w-4 text-[#1b5e20]" />
                {t('producer.activeTitle')} ({activeHarvestItems.length})
              </h2>
              <button
                type="button"
                onClick={() => setActiveTab('workspace')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1b5e20] hover:underline"
              >
                {t('dashboard.openWorkspace')}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {activeHarvestItems.map(({ order, alloc, farmName }) => (
                <div
                  key={alloc.id}
                  className="rounded-xl border border-emerald-900/10 bg-[#fafcfa] p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-[#1b5e20]">{order.reference}</span>
                      <PriorityBadge priority={order.priority} />
                      <FarmTypeBadge farmType="producer" />
                    </div>
                    <span className="text-base font-bold text-[#1b5e20]">
                      {alloc.currentProgressPct}%
                    </span>
                  </div>
                  <div className="mt-1 text-sm font-semibold text-[#1a241e]">{farmName}</div>
                  <p className="text-xs text-[#5a6b60]">
                    {order.product} · {formatKg(alloc.allocatedQtyKg, language)}
                  </p>
                  <div className="mt-2.5">
                    <ProgressBar
                      value={alloc.currentProgressPct}
                      highlight={
                        alloc.currentProgressPct >= threshold && alloc.currentProgressPct < 100
                          ? 'amber'
                          : 'green'
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <OrdersOverviewBoard
          orders={state.orders}
          transportPrepThresholdPct={threshold}
          onInspectHistory={openHistoryModal}
          onOpenWorkspace={() => setActiveTab('workspace')}
        />

        <OrderHistoryModal
          order={historyOrder}
          initialTab={historyTab}
          onClose={() => setHistoryOrder(null)}
        />
      </div>
    );
  }

  // PURCHASE AGENT DASHBOARD
  if (currentRole === 'purchase_agent') {
    const purchaseOrders = state.orders.filter(
      (o) => o.forwardedToPurchaseKg > 0 || (o.purchases?.length ?? 0) > 0,
    );
    const awaitingBuyOrders = purchaseOrders.filter((o) => {
      if (o.status === 'completed' || o.shortfallFlagged) return false;
      const bought = (o.purchases ?? []).reduce((s, p) => s + p.quantityKg, 0);
      return bought < o.forwardedToPurchaseKg || (o.purchases ?? []).some((p) => p.status === 'sourcing');
    });
    const dispatchedCount = purchaseOrders.reduce(
      (s, o) => s + (o.purchases ?? []).filter((p) => p.status === 'dispatched_to_station').length,
      0,
    );
    const receivedCount = purchaseOrders.reduce(
      (s, o) => s + (o.purchases ?? []).filter((p) => p.status === 'received').length,
      0,
    );
    const shortfallCount = purchaseOrders.filter((o) => o.shortfallFlagged && o.status !== 'completed').length;

    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#1a241e]">
              {t('dashboard.welcome', { name: currentUser.name })}
            </h1>
            <p className="mt-1 text-sm text-[#5a6b60]">{t('purchase.subtitle')}</p>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('workspace')}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#1b5e20] px-5 text-sm font-semibold text-white hover:bg-[#144718]"
          >
            <ShoppingCart className="h-4 w-4" />
            {t('nav.purchases')}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <KpiCard
            label={t('dashboard.kpis.awaitingSourcing')}
            value={awaitingBuyOrders.length}
            tone={awaitingBuyOrders.length > 0 ? 'amber' : 'default'}
          />
          <KpiCard
            label={t('purchase.statusDispatched')}
            value={dispatchedCount}
            tone={dispatchedCount > 0 ? 'green' : 'default'}
          />
          <KpiCard label={t('dashboard.kpis.receivedDeliveries')} value={receivedCount} />
          <KpiCard
            label={t('dashboard.kpis.shortfallAlerts')}
            value={shortfallCount}
            tone={shortfallCount > 0 ? 'red' : 'default'}
          />
        </div>

        {awaitingBuyOrders.length > 0 && (
          <section className="rounded-2xl border border-blue-200 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-semibold text-[#1a241e]">
                <ShoppingCart className="h-4 w-4 text-blue-700" />
                {t('purchase.pendingSection')}
              </h2>
              <button
                type="button"
                onClick={() => setActiveTab('workspace')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1b5e20] hover:underline"
              >
                {t('dashboard.openWorkspace')}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-4 divide-y divide-emerald-900/8">
              {awaitingBuyOrders.map((order) => {
                const bought = (order.purchases ?? []).reduce((s, p) => s + p.quantityKg, 0);
                const remaining = Math.max(0, order.forwardedToPurchaseKg - bought);
                return (
                  <div
                    key={order.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-[#1b5e20]">{order.reference}</span>
                        <PriorityBadge priority={order.priority} />
                        <span className="inline-flex items-center rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800 ring-1 ring-blue-700/15">
                          {t('sourcing.directDeliveryBadge')}
                        </span>
                        {order.shortfallFlagged && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800">
                            <AlertTriangle className="h-3 w-3" />
                            {t('sourcing.shortfallAlertBadge')}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-sm text-[#1a241e]">
                        <strong className="font-bold text-[#111c15]">{order.product}</strong> ·{' '}
                        {t('purchase.forwardedBudget')}:{' '}
                        <span className="font-semibold">
                          {formatKg(order.forwardedToPurchaseKg, language)}
                        </span>{' '}
                        · {t('purchase.purchasedTotal')}:{' '}
                        <span className="font-semibold text-[#1b5e20]">
                          {formatKg(bought, language)}
                        </span>{' '}
                        · {t('purchase.remainingToBuy')}:{' '}
                        <span
                          className={`font-semibold ${
                            remaining > 0 ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {formatKg(remaining, language)}
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('workspace')}
                      className="rounded-xl bg-[#1b5e20] px-4 py-2 text-xs font-semibold text-white hover:bg-[#144718]"
                    >
                      {t('dashboard.openWorkspace')}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <OrdersOverviewBoard
          orders={state.orders}
          transportPrepThresholdPct={threshold}
          onInspectHistory={openHistoryModal}
          onOpenWorkspace={() => setActiveTab('workspace')}
        />

        <OrderHistoryModal
          order={historyOrder}
          initialTab={historyTab}
          onClose={() => setHistoryOrder(null)}
        />
      </div>
    );
  }

  // TRANSPORT DASHBOARD
  if (currentRole === 'transport') {
    const activeAllocs = state.orders
      .filter((o) => o.status === 'in_progress' || o.status === 'completed')
      .flatMap((order) =>
        order.allocations
          .filter((a) => a.harvestStatus !== 'pending')
          .map((alloc) => ({
            order,
            alloc,
            farmName: getFarmName(alloc.farmId, alloc.farmNameSnapshot),
          })),
      );

    const ready = activeAllocs.filter(
      (i) => i.alloc.harvestStatus === 'completed' && !i.alloc.pickupDone,
    );
    const prep = activeAllocs.filter(
      (i) => i.alloc.harvestStatus === 'in_progress' && i.alloc.currentProgressPct >= threshold,
    );
    const activeOrdersCount = state.orders.filter((o) => o.status !== 'completed').length;
    const collected = activeAllocs.filter((i) => i.alloc.pickupDone);

    const priorityCards = [...ready, ...prep];

    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#1a241e]">
              {t('dashboard.welcome', { name: currentUser.name })}
            </h1>
            <p className="mt-1 text-sm text-[#5a6b60]">{t('transport.subtitle')}</p>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('workspace')}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#1b5e20] px-5 text-sm font-semibold text-white hover:bg-[#144718]"
          >
            <Truck className="h-4 w-4" />
            {t('nav.transportQueue')}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <KpiCard
            label={t('dashboard.kpis.readyForPickup')}
            value={ready.length}
            tone={ready.length > 0 ? 'green' : 'default'}
          />
          <KpiCard
            label={t('dashboard.kpis.prepAlerts')}
            value={prep.length}
            tone={prep.length > 0 ? 'amber' : 'default'}
          />
          <KpiCard label={t('admin.stats.activeOrders')} value={activeOrdersCount} />
          <KpiCard label={t('dashboard.kpis.collectedToday')} value={collected.length} />
        </div>

        {/* Transport Priority Queue (Ready 100% + Prep >= threshold) */}
        <section className="rounded-2xl border border-emerald-900/10 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#1a241e]">
              {t('transport.readySection')} & {t('transport.prepSection', { threshold })}
            </h2>
            <button
              type="button"
              onClick={() => setActiveTab('workspace')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1b5e20] hover:underline"
            >
              {t('dashboard.openWorkspace')}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-4 space-y-3">
            {priorityCards.length === 0 ? (
              <p className="py-5 text-center text-sm text-[#5a6b60]">
                {t('dashboard.transportNoPriority')}
              </p>
            ) : (
              priorityCards.slice(0, 6).map(({ order, alloc, farmName }) => (
                <div
                  key={alloc.id}
                  className="rounded-xl border border-emerald-900/10 bg-[#fafcfa] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#1b5e20]">{order.reference}</span>
                      <PriorityBadge priority={order.priority} />
                      <FarmTypeBadge farmType={alloc.allocationTier} />
                      <span className="text-sm font-semibold text-[#1a241e]">{farmName}</span>
                    </div>
                    <span className="text-sm font-bold text-[#1b5e20]">
                      {alloc.currentProgressPct}%
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#5a6b60]">
                    <strong className="font-bold text-[#1a241e]">{order.product}</strong> ·{' '}
                    {formatKg(alloc.allocatedQtyKg, language)}
                  </p>
                  <div className="mt-2.5">
                    <ProgressBar
                      value={alloc.currentProgressPct}
                      highlight={alloc.currentProgressPct < 100 ? 'amber' : 'green'}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Full Team Orders Overview so Transport sees every order from creation */}
        <OrdersOverviewBoard
          orders={state.orders}
          transportPrepThresholdPct={threshold}
          onInspectHistory={openHistoryModal}
        />

        <OrderHistoryModal
          order={historyOrder}
          initialTab={historyTab}
          onClose={() => setHistoryOrder(null)}
        />
      </div>
    );
  }

  // WAREHOUSE DASHBOARD
  const farmDeliveries = state.orders.flatMap((order) =>
    order.allocations
      .filter((a) => a.pickupDone)
      .map((alloc) => ({
        id: alloc.id,
        kind: 'farm' as const,
        order,
        sourceName: getFarmName(alloc.farmId, alloc.farmNameSnapshot),
        farmType: alloc.allocationTier,
        qtyKg: alloc.allocatedQtyKg,
        receivedDone: alloc.receivedDone,
      })),
  );
  const directPurchaseDeliveries = state.orders.flatMap((order) =>
    (order.purchases ?? [])
      .filter((p) => p.status !== 'sourcing')
      .map((purchase) => ({
        id: purchase.id,
        kind: 'purchase' as const,
        order,
        sourceName: purchase.supplierName,
        farmType: undefined,
        qtyKg: purchase.quantityKg,
        receivedDone: purchase.status === 'received',
      })),
  );
  const deliveries = [...farmDeliveries, ...directPurchaseDeliveries];
  const incoming = deliveries.filter((d) => !d.receivedDone);
  const received = deliveries.filter((d) => d.receivedDone);
  const activeOrdersCount = state.orders.filter((o) => o.status !== 'completed').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1a241e]">
            {t('dashboard.welcome', { name: currentUser.name })}
          </h1>
          <p className="mt-1 text-sm text-[#5a6b60]">{t('warehouse.subtitle')}</p>
        </div>

        <button
          type="button"
          onClick={() => setActiveTab('workspace')}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#1b5e20] px-5 text-sm font-semibold text-white hover:bg-[#144718]"
        >
          <PackageCheck className="h-4 w-4" />
          {t('nav.warehouseQueue')}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiCard
          label={t('dashboard.kpis.expectedArrivals')}
          value={incoming.length}
          tone={incoming.length > 0 ? 'green' : 'default'}
        />
        <KpiCard label={t('admin.stats.activeOrders')} value={activeOrdersCount} />
        <KpiCard label={t('dashboard.kpis.receivedDeliveries')} value={received.length} />
        <KpiCard
          label={t('dashboard.kpis.unreadAlerts')}
          value={unreadCount}
          tone={unreadCount > 0 ? 'amber' : 'default'}
        />
      </div>

      {/* Incoming deliveries already collected by Transport */}
      <section className="rounded-2xl border border-emerald-900/10 bg-white p-5 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[#1a241e]">
            {t('warehouse.incomingSection')}
          </h2>
          <button
            type="button"
            onClick={() => setActiveTab('workspace')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#1b5e20] hover:underline"
          >
            {t('dashboard.openWorkspace')}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="mt-4 divide-y divide-emerald-900/8">
          {incoming.length === 0 ? (
            <p className="py-5 text-center text-sm text-[#5a6b60]">{t('warehouse.emptyIncoming')}</p>
          ) : (
            incoming.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-[#1b5e20]">{item.order.reference}</span>
                    <PriorityBadge priority={item.order.priority} />
                    {item.kind === 'purchase' ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800 ring-1 ring-blue-700/15">
                        <ShoppingCart className="h-3 w-3" />
                        {t('sourcing.directDeliveryBadge')}
                      </span>
                    ) : (
                      <FarmTypeBadge farmType={item.farmType} />
                    )}
                    <span className="text-sm font-semibold text-[#1a241e]">
                      {item.sourceName}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-[#5a6b60]">
                    <strong className="font-bold text-[#1a241e]">{item.order.product}</strong> ·{' '}
                    {formatKg(item.qtyKg, language)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('workspace')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1b5e20] px-4 py-2 text-xs font-semibold text-white hover:bg-[#144718]"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {t('warehouse.markReceivedButton')}
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Full Team Orders Overview so Warehouse sees all created/upcoming orders */}
      <OrdersOverviewBoard
        orders={state.orders}
        transportPrepThresholdPct={threshold}
        onInspectHistory={openHistoryModal}
      />

      <OrderHistoryModal
        order={historyOrder}
        initialTab={historyTab}
        onClose={() => setHistoryOrder(null)}
      />
    </div>
  );
}
