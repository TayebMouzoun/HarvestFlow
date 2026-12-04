import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  History,
  Search,
  ShoppingCart,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHarvestFlow } from '../../context/HarvestFlowContext';
import type { Order } from '../../types/domain';
import {
  formatDateTime,
  formatKg,
  isWithinDateRange,
  type DateRangeFilter,
} from '../../utils/format';
import {
  FarmTypeBadge,
  OrderStatusBadge,
  PriorityBadge,
  ProgressBar,
  SourcingBreakdownBar,
} from '../ui/Badges';
import { OrderCommentsButton, type OrderModalTab } from './OrderHistoryModal';

export function computeOrderProgressPct(order: Order): number {
  if (order.status === 'completed') return 100;
  const purchases = order.purchases ?? [];
  if (order.allocations.length === 0 && purchases.length === 0) return 0;
  const allocWeighted = order.allocations.reduce(
    (sum, a) => sum + a.currentProgressPct * a.allocatedQtyKg,
    0,
  );
  const purchaseWeighted = purchases.reduce((sum, p) => {
    const pct = p.status === 'received' ? 100 : p.status === 'dispatched_to_station' ? 75 : 25;
    return sum + p.quantityKg * pct;
  }, 0);
  const denominator =
    order.quantityKg > 0
      ? order.quantityKg
      : order.allocations.reduce((sum, a) => sum + a.allocatedQtyKg, 0) +
        purchases.reduce((sum, p) => sum + p.quantityKg, 0);
  if (denominator <= 0) {
    return order.allocations.length > 0
      ? Math.round(
          order.allocations.reduce((sum, a) => sum + a.currentProgressPct, 0) /
            order.allocations.length,
        )
      : 0;
  }
  return Math.min(100, Math.round((allocWeighted + purchaseWeighted) / denominator));
}

interface OrdersOverviewBoardProps {
  orders: Order[];
  transportPrepThresholdPct: number;
  onInspectHistory: (order: Order, tab?: OrderModalTab) => void;
  onOpenWorkspace?: () => void;
  title?: string;
}

export function OrdersOverviewBoard({
  orders,
  transportPrepThresholdPct,
  onInspectHistory,
  onOpenWorkspace,
  title,
}: OrdersOverviewBoardProps) {
  const { t } = useTranslation();
  const { language, getFarmName } = useHarvestFlow();

  const [statusFilter, setStatusFilter] = useState<'active' | 'urgent' | 'completed' | 'all'>(
    'active',
  );
  const [dateFilter, setDateFilter] = useState<DateRangeFilter>('all');
  const [showDateFilter, setShowDateFilter] = useState(false);
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const toggleExpand = (orderId: string) => {
    setExpandedIds((prev) => ({ ...prev, [orderId]: !prev[orderId] }));
  };

  const { counts, visibleOrders } = useMemo(() => {
    const q = search.trim().toLowerCase();

    const dateAndSearchMatches = orders.filter((o) => {
      if (!isWithinDateRange(o.createdAt, dateFilter)) return false;
      if (!q) return true;
      return (
        o.reference.toLowerCase().includes(q) ||
        o.product.toLowerCase().includes(q) ||
        (o.notes?.toLowerCase().includes(q) ?? false) ||
        o.allocations.some((a) =>
          getFarmName(a.farmId, a.farmNameSnapshot).toLowerCase().includes(q),
        ) ||
        (o.purchases ?? []).some((p) => p.supplierName.toLowerCase().includes(q))
      );
    });

    const sortOrders = (a: Order, b: Order) => {
      if (a.status === 'completed' && b.status !== 'completed') return 1;
      if (a.status !== 'completed' && b.status === 'completed') return -1;
      if (a.status === 'completed' && b.status === 'completed') {
        return (
          new Date(b.completedAt ?? b.createdAt).getTime() -
          new Date(a.completedAt ?? a.createdAt).getTime()
        );
      }
      if (a.shortfallFlagged && !b.shortfallFlagged) return -1;
      if (!a.shortfallFlagged && b.shortfallFlagged) return 1;
      if (a.priority === 'urgent' && b.priority !== 'urgent') return -1;
      if (a.priority !== 'urgent' && b.priority === 'urgent') return 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    };

    const activeList = dateAndSearchMatches.filter((o) => o.status !== 'completed');
    const urgentList = activeList.filter((o) => o.priority === 'urgent');
    const completedList = dateAndSearchMatches.filter((o) => o.status === 'completed');

    const selected =
      statusFilter === 'active'
        ? activeList
        : statusFilter === 'urgent'
          ? urgentList
          : statusFilter === 'completed'
            ? completedList
            : dateAndSearchMatches;

    return {
      counts: {
        active: activeList.length,
        urgent: urgentList.length,
        completed: completedList.length,
        all: dateAndSearchMatches.length,
      },
      visibleOrders: [...selected].sort(sortOrders),
    };
  }, [orders, search, dateFilter, statusFilter, getFarmName]);

  const hasActiveFilters = Boolean(search.trim() || dateFilter !== 'all');

  return (
    <section className="rounded-2xl border border-emerald-900/10 bg-white p-4 shadow-2xs sm:p-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-bold text-[#1a241e]">
          <ClipboardList className="h-4.5 w-4.5 text-[#1b5e20]" />
          {title ?? t('dashboard.teamOrdersTitle')}
        </h2>

        {onOpenWorkspace && (
          <button
            type="button"
            onClick={onOpenWorkspace}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-[#1b5e20] transition hover:bg-emerald-100"
          >
            {t('dashboard.openWorkspace')}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Compact Search + Status Filter Toolbar (En cours by default) */}
      <div className="mt-3.5 space-y-2">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5a6b60]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('dashboard.searchPlaceholder')}
              aria-label={t('dashboard.searchPlaceholder')}
              className="w-full rounded-xl border border-emerald-900/12 bg-[#fafcfa] py-2 pl-9 pr-8 text-sm text-[#1a241e] outline-none transition focus:border-[#1b5e20] focus:bg-white"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label={t('common.resetFilters')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#5a6b60] hover:bg-emerald-50 hover:text-[#1a241e]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowDateFilter((prev) => !prev)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
              showDateFilter || dateFilter !== 'all'
                ? 'border-[#1b5e20]/30 bg-emerald-50 text-[#1b5e20]'
                : 'border-emerald-900/12 bg-white text-[#435349] hover:bg-emerald-50/60'
            }`}
          >
            <Calendar className="h-3.5 w-3.5" />
            <span>
              {dateFilter === 'all'
                ? t('common.datesButton')
                : dateFilter === 'today'
                  ? t('common.dateToday')
                  : dateFilter === 'week'
                    ? t('common.dateWeek')
                    : t('common.dateMonth')}
            </span>
          </button>
        </div>

        {(showDateFilter || dateFilter !== 'all') && (
          <div className="inline-flex flex-wrap rounded-xl border border-emerald-900/12 bg-[#f7faf7] p-0.5">
            {(['all', 'today', 'week', 'month'] as const).map((key) => {
              const active = dateFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setDateFilter(key);
                    if (key === 'all') setShowDateFilter(false);
                  }}
                  className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition sm:px-3 sm:text-xs ${
                    active
                      ? 'bg-[#1b5e20] text-white shadow-2xs'
                      : 'text-[#5a6b60] hover:text-[#1a241e]'
                  }`}
                >
                  {key === 'all' && t('common.dateAll')}
                  {key === 'today' && t('common.dateToday')}
                  {key === 'week' && t('common.dateWeek')}
                  {key === 'month' && t('common.dateMonth')}
                </button>
              );
            })}
          </div>
        )}

        {/* Status Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'active', label: t('admin.viewerFilterActive'), count: counts.active },
              { id: 'urgent', label: t('common.filterUrgent'), count: counts.urgent },
              { id: 'completed', label: t('admin.viewerFilterCompleted'), count: counts.completed },
              { id: 'all', label: t('common.filterAll'), count: counts.all },
            ] as const
          ).map((tab) => {
            const active = statusFilter === tab.id;
            const isUrgentTab = tab.id === 'urgent';
            const isCompletedTab = tab.id === 'completed';

            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? isUrgentTab
                      ? 'bg-red-600 text-white shadow-2xs'
                      : isCompletedTab
                        ? 'bg-[#4f6256] text-white shadow-2xs'
                        : 'bg-[#1b5e20] text-white shadow-2xs'
                    : isUrgentTab && tab.count > 0
                      ? 'border border-red-200 bg-red-50/70 text-red-700 hover:bg-red-100/70'
                      : 'border border-emerald-900/10 bg-white text-[#435349] hover:bg-emerald-50/70'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                    active ? 'bg-white/20 text-white' : 'bg-black/6 text-current'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Orders List */}
      <div className="mt-4 space-y-2.5">
        {visibleOrders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-emerald-900/15 bg-[#fafcfa] py-8 text-center">
            <p className="text-sm text-[#5a6b60]">
              {hasActiveFilters
                ? t('dashboard.emptyFiltered')
                : statusFilter === 'completed'
                  ? t('dashboard.teamOrdersEmptyCompleted')
                  : t('dashboard.teamOrdersEmptyActive')}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setDateFilter('all');
                }}
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-[#1b5e20] hover:bg-emerald-100"
              >
                <X className="h-3.5 w-3.5" />
                {t('common.resetFilters')}
              </button>
            )}
          </div>
        ) : (
          visibleOrders.map((order) => {
            const overallPct = computeOrderProgressPct(order);
            const isCompleted = order.status === 'completed';
            const isShortfall = order.shortfallFlagged && !isCompleted;
            const isUrgent = order.priority === 'urgent' && !isCompleted;
            const purchases = order.purchases ?? [];
            const hasDetails =
              order.allocations.length > 0 ||
              purchases.length > 0 ||
              order.forwardedToProducerKg > 0 ||
              order.forwardedToPurchaseKg > 0 ||
              Boolean(order.notes) ||
              order.shortfallFlagged;
            const detailsCount = order.allocations.length + purchases.length;
            const isExpanded = Boolean(expandedIds[order.id]);

            const cardClass = isCompleted
              ? 'border-emerald-900/8 border-l-4 border-l-emerald-500/45 bg-[#f4f7f4]/80 opacity-85'
              : isShortfall
                ? 'border-red-300 border-l-4 border-l-red-500 bg-red-50/20 ring-1 ring-red-500/10'
                : isUrgent
                  ? 'border-red-200 border-l-4 border-l-red-500 bg-white'
                  : 'border-emerald-900/10 border-l-4 border-l-[#1b5e20] bg-white hover:border-emerald-900/20';

            return (
              <article
                key={order.id}
                className={`rounded-xl border p-3.5 transition sm:p-4 ${cardClass}`}
              >
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    {/* Top badges strip */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-md px-2 py-0.5 text-xs font-bold tracking-wide ${
                          isCompleted
                            ? 'bg-emerald-900/8 text-[#4f6256]'
                            : 'bg-[#1b5e20]/10 text-[#1b5e20]'
                        }`}
                      >
                        {order.reference}
                      </span>
                      {!isCompleted && <PriorityBadge priority={order.priority} />}
                      {isCompleted ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100/70 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                          <CheckCircle2 className="h-3 w-3" />
                          {t('status.order.completed')}
                        </span>
                      ) : (
                        <OrderStatusBadge status={order.status} order={order} />
                      )}
                      {isShortfall && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-800">
                          <AlertTriangle className="h-3 w-3" />
                          {t('sourcing.shortfallAlertBadge')}
                        </span>
                      )}
                    </div>

                    {/* Prominent Bold Product + Quantity */}
                    <div className="mt-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                      <h3
                        className={`text-base tracking-tight sm:text-[17px] ${
                          isCompleted
                            ? 'font-bold text-[#4a5d51]'
                            : 'font-extrabold text-[#111c15]'
                        }`}
                      >
                        {order.product}
                      </h3>
                      <span
                        className={`rounded-lg px-2 py-0.5 text-xs font-bold ${
                          isCompleted
                            ? 'bg-white/70 text-[#5a6b60] ring-1 ring-emerald-900/8'
                            : 'bg-[#f3f8f3] text-[#1b5e20] ring-1 ring-emerald-900/10'
                        }`}
                      >
                        {formatKg(order.quantityKg, language)}
                      </span>
                    </div>

                    {/* Single-line metadata summary */}
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[#5a6b60]">
                      <span>{formatDateTime(order.createdAt, language)}</span>
                      {order.allocations.length > 0 && (
                        <span>
                          · {t('dashboard.sourcesSummaryFarms', { count: order.allocations.length })}
                        </span>
                      )}
                      {purchases.length > 0 && (
                        <span>
                          · {t('dashboard.sourcesSummaryPurchases', { count: purchases.length })}
                        </span>
                      )}
                      {order.notes && !isExpanded && (
                        <span className="max-w-xs truncate italic">· {order.notes}</span>
                      )}
                    </div>
                  </div>

                  {/* Right Action Controls */}
                  <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                    {(order.allocations.length > 0 || purchases.length > 0) && (
                      <span
                        className={`rounded-lg px-2.5 py-1 text-xs font-bold ring-1 ${
                          isCompleted
                            ? 'bg-white/80 text-[#4f6256] ring-emerald-900/10'
                            : 'bg-white text-[#1b5e20] ring-emerald-900/12'
                        }`}
                      >
                        {overallPct}%
                      </span>
                    )}

                    {hasDetails && (
                      <button
                        type="button"
                        onClick={() => toggleExpand(order.id)}
                        className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-emerald-900/12 bg-white px-2.5 text-xs font-semibold text-[#435349] transition hover:bg-emerald-50"
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp className="h-3.5 w-3.5" />
                            <span>{t('dashboard.detailsHide')}</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-3.5 w-3.5" />
                            <span>
                              {detailsCount > 0
                                ? t('dashboard.detailsShow', { count: detailsCount })
                                : t('dashboard.detailsShow', { count: 1 }).replace(' (1)', '')}
                            </span>
                          </>
                        )}
                      </button>
                    )}

                    <OrderCommentsButton
                      order={order}
                      onClick={() => onInspectHistory(order, 'comments')}
                    />

                    <button
                      type="button"
                      onClick={() => onInspectHistory(order, 'timeline')}
                      className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-emerald-900/12 bg-white px-2.5 text-xs font-semibold text-[#435349] transition hover:bg-emerald-50"
                    >
                      <History className="h-3.5 w-3.5" />
                      <span>{t('common.viewHistory')}</span>
                    </button>
                  </div>
                </div>

                {/* Single Clean Progress Bar (Breakdown revealed inside Details) */}
                {(order.allocations.length > 0 ||
                  purchases.length > 0 ||
                  order.forwardedToProducerKg > 0 ||
                  order.forwardedToPurchaseKg > 0) && (
                  <div className="mt-2.5">
                    <ProgressBar
                      value={overallPct}
                      highlight={
                        overallPct >= transportPrepThresholdPct && overallPct < 100
                          ? 'amber'
                          : 'green'
                      }
                    />
                  </div>
                )}

                {isShortfall && order.shortfallNote && !isExpanded && (
                  <p className="mt-2 truncate rounded-lg bg-red-50 px-2.5 py-1 text-xs font-medium text-red-800">
                    {order.shortfallNote}
                  </p>
                )}

                {/* Expanded Per-Farm & Supplier Breakdown + Chips */}
                {isExpanded && (
                  <div className="mt-3 space-y-2.5 border-t border-emerald-900/8 pt-3">
                    <SourcingBreakdownBar order={order} language={language} />
                    {order.notes && <p className="text-xs text-[#435349]">{order.notes}</p>}
                    {(order.allocations.length > 0 || purchases.length > 0) && (
                      <div className="flex flex-wrap gap-2">
                        {order.allocations.map((alloc) => {
                          const farmName = getFarmName(alloc.farmId, alloc.farmNameSnapshot);
                          return (
                            <span
                              key={alloc.id}
                              className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-emerald-900/10 bg-white px-2.5 py-1 text-xs text-[#1a241e]"
                            >
                              <FarmTypeBadge farmType={alloc.allocationTier} />
                              <span className="font-semibold">{farmName}</span>
                              <span className="text-[#5a6b60]">
                                {formatKg(alloc.allocatedQtyKg, language)}
                              </span>
                              <span
                                className={`font-bold ${
                                  alloc.currentProgressPct === 100
                                    ? 'text-[#1b5e20]'
                                    : alloc.currentProgressPct >= transportPrepThresholdPct
                                      ? 'text-amber-700'
                                      : 'text-[#435349]'
                                }`}
                              >
                                {alloc.harvestStatus === 'pending'
                                  ? t('status.harvest.pending')
                                  : `${alloc.currentProgressPct}%`}
                              </span>
                              {alloc.pickupDone && (
                                <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                  {t('status.pickup.done')}
                                </span>
                              )}
                              {alloc.receivedDone && (
                                <span className="rounded-full bg-[#1b5e20] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                  {t('status.warehouse.received')}
                                </span>
                              )}
                            </span>
                          );
                        })}

                        {purchases.map((purchase) => (
                          <span
                            key={purchase.id}
                            className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-blue-900/15 bg-blue-50/40 px-2.5 py-1 text-xs text-[#1a241e]"
                          >
                            <ShoppingCart className="h-3 w-3 text-blue-700" />
                            <span className="font-semibold">{purchase.supplierName}</span>
                            <span className="text-[#5a6b60]">
                              {formatKg(purchase.quantityKg, language)}
                            </span>
                            <span
                              className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                                purchase.status === 'received'
                                  ? 'bg-[#1b5e20] text-white'
                                  : purchase.status === 'dispatched_to_station'
                                    ? 'bg-blue-100 text-blue-900'
                                    : 'bg-gray-100 text-gray-700'
                              }`}
                            >
                              {purchase.status === 'received'
                                ? t('purchase.statusReceived')
                                : purchase.status === 'dispatched_to_station'
                                  ? t('purchase.statusDispatched')
                                  : t('purchase.statusSourcing')}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
