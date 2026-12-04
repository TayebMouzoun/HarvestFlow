import React, { useMemo, useState } from 'react';
import { Calendar, History, Plus, Search, Sprout, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHarvestFlow } from '../../context/HarvestFlowContext';
import type { Order, OrderPriority } from '../../types/domain';
import {
  formatDateTime,
  formatKg,
  isWithinDateRange,
  type DateRangeFilter,
} from '../../utils/format';
import {
  OrderStatusBadge,
  PriorityBadge,
  ProgressBar,
  SourcingBreakdownBar,
} from '../../components/ui/Badges';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import {
  OrderCommentsButton,
  OrderHistoryModal,
  type OrderModalTab,
} from '../../components/shared/OrderHistoryModal';

export function CommercialView() {
  const { t } = useTranslation();
  const { state, language, createOrder, getFarmName } = useHarvestFlow();

  const [tab, setTab] = useState<'list' | 'create'>('list');
  const [filter, setFilter] = useState<'active' | 'urgent' | 'completed' | 'all'>('active');
  const [dateFilter, setDateFilter] = useState<DateRangeFilter>('all');
  const [search, setSearch] = useState('');
  const [historyOrder, setHistoryOrder] = useState<Order | null>(null);
  const [historyTab, setHistoryTab] = useState<OrderModalTab>('timeline');
  const openHistoryModal = (order: Order, tab: OrderModalTab = 'timeline') => {
    setHistoryTab(tab);
    setHistoryOrder(order);
  };

  // Create form state
  const [product, setProduct] = useState('');
  const [quantity, setQuantity] = useState('');
  const [priority, setPriority] = useState<OrderPriority>('normal');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...state.orders]
      .filter((o) => {
        if (filter === 'active') return o.status !== 'completed';
        if (filter === 'urgent') return o.priority === 'urgent' && o.status !== 'completed';
        if (filter === 'completed') return o.status === 'completed';
        return true;
      })
      .filter((o) => isWithinDateRange(o.createdAt, dateFilter))
      .filter((o) =>
        q ? o.reference.toLowerCase().includes(q) || o.product.toLowerCase().includes(q) : true,
      )
      .sort((a, b) => {
        if (a.status === 'completed' && b.status !== 'completed') return 1;
        if (a.status !== 'completed' && b.status === 'completed') return -1;
        if (a.priority === 'urgent' && b.priority !== 'urgent') return -1;
        if (a.priority !== 'urgent' && b.priority === 'urgent') return 1;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [state.orders, filter, dateFilter, search]);

  const handleRequestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const qtyNum = Number(quantity);
    if (!product.trim()) {
      setFormError(t('commercial.validationProduct'));
      return;
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setFormError(t('commercial.validationQuantity'));
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmCreate = () => {
    createOrder({
      product: product.trim(),
      quantityKg: Math.round(Number(quantity)),
      priority,
      notes: notes.trim() || undefined,
    });
    setProduct('');
    setQuantity('');
    setPriority('normal');
    setNotes('');
    setConfirmOpen(false);
    setTab('list');
  };

  const getOrderOverallPct = (order: Order): number => {
    if (order.status === 'completed') return 100;
    const purchases = order.purchases ?? [];
    if (order.allocations.length === 0 && purchases.length === 0) return 0;
    const allocWeighted = order.allocations.reduce(
      (acc, a) => acc + a.allocatedQtyKg * a.currentProgressPct,
      0,
    );
    const purchaseWeighted = purchases.reduce((acc, p) => {
      const pct = p.status === 'received' ? 100 : p.status === 'dispatched_to_station' ? 75 : 25;
      return acc + p.quantityKg * pct;
    }, 0);
    const denominator =
      order.quantityKg > 0
        ? order.quantityKg
        : order.allocations.reduce((acc, a) => acc + a.allocatedQtyKg, 0) +
          purchases.reduce((acc, p) => acc + p.quantityKg, 0);
    return denominator > 0
      ? Math.min(100, Math.round((allocWeighted + purchaseWeighted) / denominator))
      : 0;
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1a241e]">
            {t('commercial.title')}
          </h1>
          <p className="mt-1 text-sm text-[#5a6b60]">{t('commercial.subtitle')}</p>
        </div>

        <button
          type="button"
          onClick={() => setTab(tab === 'create' ? 'list' : 'create')}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#1b5e20] px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#144718]"
        >
          {tab === 'create' ? (
            t('common.back')
          ) : (
            <>
              <Plus className="h-5 w-5" />
              {t('commercial.createButton')}
            </>
          )}
        </button>
      </div>

      {tab === 'create' ? (
        <form
          onSubmit={handleRequestSubmit}
          className="mx-auto max-w-xl rounded-2xl border border-emerald-900/10 bg-white p-5 shadow-xs sm:p-7"
        >
          <h2 className="text-lg font-semibold text-[#1a241e]">{t('commercial.formTitle')}</h2>

          <div className="mt-5 space-y-5">
            {/* Product */}
            <div>
              <label
                htmlFor="order-product"
                className="block text-sm font-medium text-[#1a241e]"
              >
                {t('commercial.productLabel')} <span className="text-red-600">*</span>
              </label>
              <input
                id="order-product"
                type="text"
                required
                value={product}
                onChange={(e) => setProduct(e.target.value)}
                placeholder={t('commercial.productPlaceholder')}
                className="hf-input mt-1.5 w-full rounded-xl border border-emerald-900/15 bg-white px-4 py-3 text-base text-[#1a241e] outline-none transition focus:border-[#1b5e20] focus:ring-2 focus:ring-emerald-700/15"
              />
              {state.settings.productSuggestions.length > 0 && (
                <div className="mt-2.5">
                  <span className="text-xs font-medium text-[#5a6b60]">
                    {t('commercial.productQuickPick')}:
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {state.settings.productSuggestions.map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setProduct(item)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                          product === item
                            ? 'bg-[#1b5e20] text-white'
                            : 'bg-[#f6f9f6] text-[#435349] hover:bg-emerald-50'
                        }`}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Quantity */}
            <div>
              <label
                htmlFor="order-quantity"
                className="block text-sm font-medium text-[#1a241e]"
              >
                {t('commercial.quantityLabel')} <span className="text-red-600">*</span>
              </label>
              <input
                id="order-quantity"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder={t('commercial.quantityPlaceholder')}
                className="hf-input mt-1.5 w-full rounded-xl border border-emerald-900/15 bg-white px-4 py-3 text-base text-[#1a241e] outline-none transition focus:border-[#1b5e20] focus:ring-2 focus:ring-emerald-700/15"
              />
            </div>

            {/* Priority */}
            <div>
              <span className="block text-sm font-medium text-[#1a241e]">
                {t('commercial.priorityLabel')}
              </span>
              <div className="mt-2 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setPriority('normal')}
                  className={`min-h-12 rounded-xl border px-4 py-3 text-sm font-semibold transition ${
                    priority === 'normal'
                      ? 'border-[#1b5e20] bg-emerald-50 text-[#1b5e20] ring-2 ring-emerald-700/20'
                      : 'border-emerald-900/15 bg-white text-[#435349] hover:bg-[#f6f9f6]'
                  }`}
                >
                  {t('common.normal')}
                </button>
                <button
                  type="button"
                  onClick={() => setPriority('urgent')}
                  className={`min-h-12 rounded-xl border px-4 py-3 text-sm font-semibold transition ${
                    priority === 'urgent'
                      ? 'border-red-600 bg-red-50 text-red-700 ring-2 ring-red-600/20'
                      : 'border-emerald-900/15 bg-white text-[#435349] hover:bg-[#f6f9f6]'
                  }`}
                >
                  {t('common.urgent')}
                </button>
              </div>
            </div>

            {/* Notes */}
            <div>
              <label htmlFor="order-notes" className="block text-sm font-medium text-[#1a241e]">
                {t('commercial.notesLabel')}
              </label>
              <textarea
                id="order-notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t('commercial.notesPlaceholder')}
                className="mt-1.5 w-full rounded-xl border border-emerald-900/15 bg-white px-4 py-3 text-sm text-[#1a241e] outline-none transition focus:border-[#1b5e20] focus:ring-2 focus:ring-emerald-700/15"
              />
            </div>

            {formError && (
              <p className="rounded-xl bg-red-50 px-4 py-2.5 text-sm font-medium text-red-700">
                {formError}
              </p>
            )}

            <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setTab('list')}
                className="inline-flex min-h-12 items-center justify-center rounded-xl border border-emerald-900/15 bg-white px-5 text-sm font-medium text-[#1a241e] hover:bg-emerald-50/50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="inline-flex min-h-12 items-center justify-center rounded-xl bg-[#1b5e20] px-6 text-sm font-semibold text-white shadow-sm transition hover:bg-[#144718]"
              >
                {t('commercial.submitButton')}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          {/* Search & filter */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 lg:max-w-sm">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5a6b60]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('common.searchPlaceholder')}
                className="w-full rounded-xl border border-emerald-900/12 bg-white py-2.5 pl-10 pr-4 text-sm text-[#1a241e] outline-none focus:border-[#1b5e20]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Date of creation filter */}
              <div className="inline-flex flex-wrap items-center rounded-xl border border-emerald-900/12 bg-white p-1 shadow-2xs">
                <span className="hidden items-center gap-1 px-2 text-xs font-semibold text-[#5a6b60] xl:inline-flex">
                  <Calendar className="h-3.5 w-3.5 text-[#1b5e20]" />
                  {t('common.filterByDate')}:
                </span>
                {(['all', 'today', 'week', 'month'] as const).map((key) => {
                  const active = dateFilter === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDateFilter(key)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition sm:px-3 ${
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

              {/* Status filter */}
              <div className="inline-flex flex-wrap rounded-xl border border-emerald-900/12 bg-white p-1 shadow-2xs">
                {(
                  [
                    { id: 'active', label: t('admin.viewerFilterActive') },
                    { id: 'urgent', label: t('common.filterUrgent') },
                    { id: 'completed', label: t('admin.viewerFilterCompleted') },
                    { id: 'all', label: t('common.filterAll') },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFilter(item.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      filter === item.id
                        ? 'bg-[#1b5e20] text-white'
                        : 'text-[#5a6b60] hover:text-[#1a241e]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {filteredOrders.length === 0 ? (
            <div className="rounded-2xl border border-emerald-900/8 bg-white p-10 text-center text-sm text-[#5a6b60]">
              <p>{t('commercial.emptyOrders')}</p>
              {(search.trim() || filter !== 'active' || dateFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setFilter('active');
                    setDateFilter('all');
                  }}
                  className="mt-3.5 inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 px-4 py-2 text-xs font-semibold text-[#1b5e20] transition hover:bg-emerald-100 active:scale-95"
                >
                  <X className="h-3.5 w-3.5" />
                  {t('common.resetFilters')}
                </button>
              )}
            </div>
          ) : (
            <div className="grid gap-4">
              {filteredOrders.map((order) => {
                const overallPct = getOrderOverallPct(order);
                const isCompleted = order.status === 'completed';
                return (
                  <article
                    key={order.id}
                    className={`rounded-2xl border p-5 shadow-2xs transition ${
                      isCompleted
                        ? 'border-emerald-900/8 border-l-4 border-l-emerald-500/45 bg-[#f4f7f4]/80 opacity-85'
                        : order.shortfallFlagged
                          ? 'border-red-300 border-l-4 border-l-red-500 bg-white ring-1 ring-red-500/20'
                          : order.priority === 'urgent'
                            ? 'border-red-200 border-l-4 border-l-red-500 bg-white ring-1 ring-red-500/10'
                            : 'border-emerald-900/10 border-l-4 border-l-[#1b5e20] bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-sm font-bold tracking-wide ${
                              isCompleted ? 'text-[#4f6256]' : 'text-[#1b5e20]'
                            }`}
                          >
                            {order.reference}
                          </span>
                          {!isCompleted && <PriorityBadge priority={order.priority} />}
                          <OrderStatusBadge status={order.status} order={order} />
                        </div>
                        <h3
                          className={`mt-2 text-lg tracking-tight ${
                            isCompleted ? 'font-bold text-[#4a5d51]' : 'font-extrabold text-[#111c15]'
                          }`}
                        >
                          {order.product}{' '}
                          <span className="text-sm font-semibold text-[#5a6b60]">
                            - {formatKg(order.quantityKg, language)}
                          </span>
                        </h3>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <OrderCommentsButton
                          order={order}
                          onClick={() => openHistoryModal(order, 'comments')}
                        />
                        <button
                          type="button"
                          onClick={() => openHistoryModal(order, 'timeline')}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-emerald-900/12 px-3.5 text-xs font-semibold text-[#435349] transition hover:bg-emerald-50 hover:text-[#1b5e20]"
                        >
                          <History className="h-4 w-4" />
                          {t('common.viewHistory')}
                        </button>
                      </div>
                    </div>

                    {order.notes && (
                      <p className="mt-2.5 text-sm text-[#5a6b60]">{order.notes}</p>
                    )}

                    <div className="mt-4 space-y-3 border-t border-emerald-900/8 pt-3.5">
                      <SourcingBreakdownBar order={order} language={language} />

                      {order.allocations.length === 0 &&
                      order.purchases.length === 0 &&
                      order.forwardedToProducerKg === 0 ? (
                        <p className="flex items-center gap-2 text-xs font-medium text-amber-800">
                          <Sprout className="h-4 w-4" />
                          {t('commercial.awaitingJuan')}
                        </p>
                      ) : (
                        <>
                          {order.allocations.length > 0 && (
                            <div className="space-y-2.5">
                              <div className="flex items-center justify-between text-xs text-[#5a6b60]">
                                <span className="font-medium text-[#1a241e]">
                                  {t('commercial.farmsAssignedCount', {
                                    count: order.allocations.length,
                                  })}
                                </span>
                                <span className="font-semibold text-[#1b5e20]">{overallPct}%</span>
                              </div>
                              <ProgressBar value={overallPct} />
                              <div className="flex flex-wrap gap-2 pt-1">
                                {order.allocations.map((a) => (
                                  <span
                                    key={a.id}
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#f6f9f6] px-2.5 py-1 text-xs text-[#435349]"
                                  >
                                    <span
                                      className={`h-2 w-2 rounded-full ${
                                        a.allocationTier === 'producer'
                                          ? 'bg-indigo-600'
                                          : 'bg-[#1b5e20]'
                                      }`}
                                    />
                                    <span className="font-medium text-[#1a241e]">
                                      {getFarmName(a.farmId, a.farmNameSnapshot)}
                                    </span>
                                    <span>{formatKg(a.allocatedQtyKg, language)}</span>
                                    <span className="font-semibold text-[#1b5e20]">
                                      · {a.currentProgressPct}%
                                    </span>
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}

                          {order.purchases.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {order.purchases.map((p) => (
                                <span
                                  key={p.id}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50/80 px-2.5 py-1 text-xs text-amber-950 ring-1 ring-amber-600/15"
                                >
                                  <span className="h-2 w-2 rounded-full bg-amber-500" />
                                  <span className="font-medium">{p.supplierName}</span>
                                  <span>{formatKg(p.quantityKg, language)}</span>
                                  <span className="font-semibold">
                                    ·{' '}
                                    {p.receivedDone
                                      ? t('purchase.statusReceived')
                                      : p.status === 'dispatched_to_station'
                                        ? t('purchase.statusDispatched')
                                        : t('purchase.statusSourcing')}
                                  </span>
                                </span>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#5a6b60]">
                      <span>{formatDateTime(order.createdAt, language)}</span>
                      {order.completedAt && (
                        <span className="font-medium text-emerald-800">
                          {t('status.order.completed')} · {formatDateTime(order.completedAt, language)}
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      <ConfirmModal
        open={confirmOpen}
        title={t('commercial.confirmTitle')}
        body={t('commercial.confirmBody', {
          qty: Number(quantity) || 0,
          product: product.trim(),
          priority: priority === 'urgent' ? t('common.urgent') : t('common.normal'),
        })}
        onConfirm={handleConfirmCreate}
        onCancel={() => setConfirmOpen(false)}
      />

      <OrderHistoryModal
        order={historyOrder}
        initialTab={historyTab}
        onClose={() => setHistoryOrder(null)}
      />
    </div>
  );
}
