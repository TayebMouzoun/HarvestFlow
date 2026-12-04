import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Plus,
  Send,
  ShoppingCart,
  Trash2,
  Truck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHarvestFlow } from '../../context/HarvestFlowContext';
import type { Order, PurchaseOrder } from '../../types/domain';
import { formatDateTime, formatKg } from '../../utils/format';
import {
  OrderStatusBadge,
  PriorityBadge,
  SourcingBreakdownBar,
} from '../../components/ui/Badges';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import { ModalDialog } from '../../components/ui/ModalDialog';
import {
  OrderCommentsButton,
  OrderHistoryModal,
  type OrderModalTab,
} from '../../components/shared/OrderHistoryModal';

export function PurchaseAgentView() {
  const { t } = useTranslation();
  const {
    state,
    language,
    addPurchaseOrder,
    dispatchPurchaseToStation,
    deletePurchaseOrder,
    flagPurchaseShortfall,
  } = useHarvestFlow();

  const [historyOrder, setHistoryOrder] = useState<Order | null>(null);
  const [historyTab, setHistoryTab] = useState<OrderModalTab>('timeline');
  const openHistoryModal = (order: Order, tab: OrderModalTab = 'timeline') => {
    setHistoryTab(tab);
    setHistoryOrder(order);
  };
  const [addingOrder, setAddingOrder] = useState<Order | null>(null);
  const [purchaseRows, setPurchaseRows] = useState<
    Array<{ supplierName: string; quantity: string; notes: string }>
  >([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [dispatchConfirm, setDispatchConfirm] = useState<{
    order: Order;
    purchase: PurchaseOrder;
  } | null>(null);

  const [shortfallOrder, setShortfallOrder] = useState<Order | null>(null);
  const [shortfallText, setShortfallText] = useState('');
  const [shortfallError, setShortfallError] = useState<string | null>(null);

  const { activeOrders, completedOrders } = useMemo(() => {
    const relevant = state.orders.filter((o) => o.forwardedToPurchaseKg > 0);
    const sortByUrgent = (a: Order, b: Order) => {
      if (a.priority === 'urgent' && b.priority !== 'urgent') return -1;
      if (a.priority !== 'urgent' && b.priority === 'urgent') return 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    };

    const active = relevant
      .filter((o) => {
        if (o.status === 'completed') return false;
        if (o.shortfallFlagged) {
          return o.purchases.some((p) => p.status === 'sourcing');
        }
        const bought = o.purchases.reduce((s, p) => s + p.quantityKg, 0);
        const anyUndone = o.purchases.some((p) => !p.receivedDone);
        return bought < o.forwardedToPurchaseKg || anyUndone;
      })
      .sort(sortByUrgent);

    const done = relevant
      .filter((o) => !active.includes(o))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return { activeOrders: active, completedOrders: done };
  }, [state.orders]);

  const openPurchaseModal = (order: Order) => {
    setPurchaseRows([
      {
        supplierName: '',
        quantity: '',
        notes: '',
      },
    ]);
    setFormError(null);
    setAddingOrder(order);
  };

  const existingPurchasedInModal = addingOrder
    ? addingOrder.purchases.reduce((s, p) => s + p.quantityKg, 0)
    : 0;
  const draftPurchasedSum = purchaseRows.reduce(
    (sum, r) => sum + Math.max(0, Math.round(Number(r.quantity) || 0)),
    0,
  );
  const modalTotalBudget = addingOrder ? addingOrder.forwardedToPurchaseKg : 0;
  const totalCoveredWithDraft = existingPurchasedInModal + draftPurchasedSum;
  const modalRemainingQty = modalTotalBudget - totalCoveredWithDraft;

  const handleAddSupplierRow = () => {
    setFormError(null);
    setPurchaseRows((prev) => [
      ...prev,
      {
        supplierName: '',
        quantity: '',
        notes: '',
      },
    ]);
  };

  const handleSavePurchase = async (dispatchNow: boolean) => {
    if (!addingOrder) return;
    setFormError(null);

    const parsedRows = purchaseRows.map((r) => ({
      supplierName: r.supplierName.trim(),
      quantityKg: Math.round(Number(r.quantity) || 0),
      notes: r.notes.trim(),
    }));

    for (const row of parsedRows) {
      if (!row.supplierName) {
        setFormError(t('purchase.validationSupplierRequired'));
        return;
      }
      if (row.quantityKg <= 0) {
        setFormError(t('purchase.validationQuantity'));
        return;
      }
    }

    const totalNewKg = parsedRows.reduce((s, r) => s + r.quantityKg, 0);
    const remaining = Math.max(0, addingOrder.forwardedToPurchaseKg - existingPurchasedInModal);
    if (totalNewKg > remaining) {
      setFormError(t('purchase.validationBudgetExceeded'));
      return;
    }

    setSubmitting(true);
    try {
      for (let idx = 0; idx < parsedRows.length; idx += 1) {
        const row = parsedRows[idx];
        const res = await addPurchaseOrder({
          orderId: addingOrder.id,
          supplierName: row.supplierName,
          quantityKg: row.quantityKg,
          notes: row.notes || undefined,
          dispatchNow,
        });
        if (!res.ok) {
          setPurchaseRows((prev) => prev.slice(idx));
          setFormError(res.errorMessage ?? (res.errorKey ? t(res.errorKey) : null));
          return;
        }
      }
      setAddingOrder(null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitShortfall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shortfallOrder) return;
    setShortfallError(null);
    if (!shortfallText.trim()) {
      setShortfallError(t('common.required'));
      return;
    }
    const res = await flagPurchaseShortfall(shortfallOrder.id, shortfallText);
    if (!res.ok) {
      setShortfallError(res.errorMessage ?? (res.errorKey ? t(res.errorKey) : null));
      return;
    }
    setShortfallOrder(null);
    setShortfallText('');
  };

  const renderOrderCard = (order: Order, isDoneSection = false) => {
    const purchasedTotal = order.purchases.reduce((s, p) => s + p.quantityKg, 0);
    const remainingToBuy = Math.max(0, order.forwardedToPurchaseKg - purchasedTotal);

    return (
      <article
        key={order.id}
        className={`rounded-2xl border p-5 shadow-2xs ${
          order.shortfallFlagged
            ? 'border-red-300 bg-red-50/15 ring-1 ring-red-500/20'
            : order.priority === 'urgent' && !isDoneSection
              ? 'border-red-200 bg-white ring-1 ring-red-500/10'
              : 'border-emerald-900/10 bg-white'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-[#1b5e20]">{order.reference}</span>
              <PriorityBadge priority={order.priority} />
              <OrderStatusBadge status={order.status} order={order} />
              {order.shortfallFlagged && (
                <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-bold text-white">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {t('purchase.closedShortfallBadge')}
                </span>
              )}
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-600/20">
                <Truck className="h-3.5 w-3.5" />
                {t('sourcing.directDeliveryBadge')}
              </span>
            </div>

            <h3 className="mt-2 text-lg font-semibold text-[#1a241e]">
              {order.product}{' '}
              <span className="font-normal text-[#5a6b60]">
                - {formatKg(order.forwardedToPurchaseKg, language)}
                {order.forwardedToPurchaseKg !== order.quantityKg && (
                  <span className="ml-1 text-xs">
                    ({t('harvest.requestedTotal')}: {formatKg(order.quantityKg, language)})
                  </span>
                )}
              </span>
            </h3>
            {order.notes && <p className="mt-1 text-sm text-[#5a6b60]">{order.notes}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <OrderCommentsButton
              order={order}
              onClick={() => openHistoryModal(order, 'comments')}
            />
            <button
              type="button"
              onClick={() => openHistoryModal(order, 'timeline')}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-emerald-900/12 px-3 text-xs font-semibold text-[#435349] hover:bg-emerald-50"
            >
              <History className="h-4 w-4" />
              {t('common.viewHistory')}
            </button>
          </div>
        </div>

        {/* Budget summary */}
        <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-[#f6f9f6] p-3 text-center">
          <div>
            <div className="text-[11px] font-medium text-[#5a6b60]">
              {t('purchase.forwardedBudget')}
            </div>
            <div className="mt-0.5 text-sm font-bold text-[#1a241e]">
              {formatKg(order.forwardedToPurchaseKg, language)}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-medium text-[#5a6b60]">
              {t('purchase.purchasedTotal')}
            </div>
            <div className="mt-0.5 text-sm font-bold text-[#1b5e20]">
              {formatKg(purchasedTotal, language)}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-medium text-[#5a6b60]">
              {t('purchase.remainingToBuy')}
            </div>
            <div
              className={`mt-0.5 text-sm font-bold ${
                remainingToBuy === 0 ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {formatKg(remainingToBuy, language)}
            </div>
          </div>
        </div>

        <div className="mt-3">
          <SourcingBreakdownBar order={order} language={language} />
        </div>

        {/* Recorded supplier purchases */}
        {order.purchases.length > 0 && (
          <div className="mt-4 space-y-2">
            {order.purchases.map((purchase) => (
              <div
                key={purchase.id}
                className="flex flex-col gap-3 rounded-xl border border-emerald-900/10 bg-[#fafcfa] p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-[#1a241e]">
                      {purchase.supplierName}
                    </span>
                    <span className="text-sm font-semibold text-[#1b5e20]">
                      {formatKg(purchase.quantityKg, language)}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        purchase.receivedDone
                          ? 'bg-emerald-700 text-white'
                          : purchase.status === 'dispatched_to_station'
                            ? 'bg-sky-100 text-sky-900'
                            : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {purchase.receivedDone
                        ? t('purchase.statusReceived')
                        : purchase.status === 'dispatched_to_station'
                          ? t('purchase.statusDispatched')
                          : t('purchase.statusSourcing')}
                    </span>
                  </div>
                  {purchase.notes && (
                    <p className="mt-1 text-xs text-[#5a6b60]">{purchase.notes}</p>
                  )}
                  <p className="mt-1 text-xs text-[#5a6b60]">
                    {formatDateTime(purchase.dispatchedAt ?? purchase.createdAt, language)}
                  </p>
                </div>

                {purchase.status === 'sourcing' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDispatchConfirm({ order, purchase })}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#1b5e20] px-4 text-xs font-semibold text-white transition hover:bg-[#144718]"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {t('purchase.dispatchButton')}
                    </button>
                    <button
                      type="button"
                      onClick={() => deletePurchaseOrder(purchase.id)}
                      aria-label={t('purchase.removeButton')}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-red-200 text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}

                {purchase.receivedDone && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="h-4 w-4" />
                    {formatDateTime(purchase.receivedAt, language)}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Actions */}
        {!isDoneSection && !order.shortfallFlagged && (
          <div className="mt-4 flex flex-wrap gap-2.5 border-t border-emerald-900/8 pt-4">
            {remainingToBuy > 0 && (
              <button
                type="button"
                onClick={() => openPurchaseModal(order)}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#1b5e20] px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#144718]"
              >
                <Plus className="h-4 w-4" />
                {purchasedTotal > 0
                  ? t('purchase.addAnotherButton', {
                      remaining: formatKg(remainingToBuy, language),
                    })
                  : t('purchase.addFormTitle')}
              </button>
            )}
            <button
              type="button"
              disabled={remainingToBuy <= 0}
              onClick={() => {
                if (remainingToBuy <= 0) return;
                setShortfallText('');
                setShortfallError(null);
                setShortfallOrder(order);
              }}
              className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-4 text-xs font-semibold transition ${
                remainingToBuy <= 0
                  ? 'cursor-not-allowed border-gray-200 bg-gray-100 text-gray-400'
                  : 'border-red-200 bg-red-50/70 text-red-800 hover:bg-red-100'
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
              {t('purchase.shortfallButton')}
            </button>
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#1a241e]">{t('purchase.title')}</h1>
        <p className="mt-1 text-sm text-[#5a6b60]">{t('purchase.subtitle')}</p>
      </div>

      {/* Section 1: Pending / Active Purchases */}
      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-[#1a241e]">
          <ShoppingCart className="h-4.5 w-4.5 text-[#1b5e20]" />
          <span>{t('purchase.pendingSection')}</span>
          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-[#1b5e20]">
            {activeOrders.length}
          </span>
        </h2>

        {activeOrders.length === 0 ? (
          <div className="rounded-2xl border border-emerald-900/8 bg-white p-8 text-center text-sm text-[#5a6b60]">
            {t('purchase.emptyPending')}
          </div>
        ) : (
          <div className="grid gap-4">{activeOrders.map((o) => renderOrderCard(o, false))}</div>
        )}
      </section>

      {/* Section 2: Completed Purchases */}
      {completedOrders.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-[#1a241e]">
            {t('purchase.completedSection')} ({completedOrders.length})
          </h2>
          <div className="grid gap-4">{completedOrders.map((o) => renderOrderCard(o, true))}</div>
        </section>
      )}

      {/* Add Supplier Purchase Modal (Multi-supplier + Running Balance Bar) */}
      <ModalDialog
        open={Boolean(addingOrder)}
        onClose={() => setAddingOrder(null)}
        title={t('purchase.addFormTitle')}
        subtitle={
          addingOrder
            ? `${addingOrder.reference} · ${addingOrder.product} - ${formatKg(addingOrder.forwardedToPurchaseKg, language)}`
            : undefined
        }
        maxWidthClass="max-w-xl"
      >
        {addingOrder && (
          <div className="space-y-4">
            {/* Running balance bar (matches Farms / Producteurs modal) */}
            <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#f6f9f6] p-3 text-center">
              <div>
                <div className="text-[11px] font-medium text-[#5a6b60]">
                  {t('purchase.forwardedBudget')}
                </div>
                <div className="mt-0.5 text-sm font-bold text-[#1a241e]">
                  {formatKg(modalTotalBudget, language)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-[#5a6b60]">
                  {t('purchase.purchasedTotal')}
                </div>
                <div className="mt-0.5 text-sm font-bold text-[#1b5e20]">
                  {formatKg(totalCoveredWithDraft, language)}
                </div>
                {existingPurchasedInModal > 0 && (
                  <div className="text-[10px] text-[#5a6b60]">
                    ({t('purchase.alreadyPurchasedLabel')}:{' '}
                    {formatKg(existingPurchasedInModal, language)})
                  </div>
                )}
              </div>
              <div>
                <div className="text-[11px] font-medium text-[#5a6b60]">
                  {t('purchase.remainingToBuy')}
                </div>
                <div
                  className={`mt-0.5 text-sm font-bold ${
                    modalRemainingQty === 0
                      ? 'text-emerald-700'
                      : modalRemainingQty < 0
                        ? 'text-red-600'
                        : 'text-amber-700'
                  }`}
                >
                  {modalRemainingQty === 0
                    ? t('harvest.balanced')
                    : modalRemainingQty < 0
                      ? t('harvest.overAllocated', { qty: Math.abs(modalRemainingQty) })
                      : formatKg(modalRemainingQty, language)}
                </div>
              </div>
            </div>

            {/* Live Sourcing Breakdown Chart updating as the agent splits across providers */}
            <SourcingBreakdownBar
              order={addingOrder}
              language={language}
              extraPurchaseKg={draftPurchasedSum}
            />

            <p className="rounded-xl bg-emerald-50/70 px-3.5 py-2 text-xs text-[#435349]">
              {t('purchase.multiSupplierHint')}
            </p>

            {/* Already saved supplier purchases summary */}
            {addingOrder.purchases.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-emerald-900/10 bg-[#fafcfa] px-3 py-2 text-xs">
                <span className="font-semibold text-[#5a6b60]">
                  {t('purchase.alreadyPurchasedLabel')}:
                </span>
                {addingOrder.purchases.map((p) => (
                  <span
                    key={p.id}
                    className="rounded-lg bg-white px-2 py-0.5 font-medium text-[#1a241e] ring-1 ring-emerald-900/10"
                  >
                    {p.supplierName} · {formatKg(p.quantityKg, language)}
                  </span>
                ))}
              </div>
            )}

            {/* Supplier rows */}
            <div className="space-y-3">
              {purchaseRows.map((row, idx) => (
                <div
                  key={idx}
                  className="space-y-2.5 rounded-xl border border-emerald-900/12 bg-white p-3.5"
                >
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
                    <div className="flex-1">
                      <label
                        htmlFor={`purchase-supplier-${idx}`}
                        className="block text-xs font-medium text-[#1a241e]"
                      >
                        {t('purchase.supplierLabel')} <span className="text-red-600">*</span>
                      </label>
                      <input
                        id={`purchase-supplier-${idx}`}
                        type="text"
                        value={row.supplierName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setPurchaseRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, supplierName: val } : r)),
                          );
                          if (formError) setFormError(null);
                        }}
                        placeholder={t('purchase.supplierPlaceholder')}
                        className="hf-input mt-1 min-h-11 w-full rounded-xl border border-emerald-900/15 px-3 text-sm outline-none focus:border-[#1b5e20]"
                      />
                    </div>

                    <div className="flex items-end gap-2">
                      <div className="w-full sm:w-44">
                        <div className="flex items-center justify-between gap-1.5">
                          <label
                            htmlFor={`purchase-qty-${idx}`}
                            className="block text-xs font-medium text-[#1a241e]"
                          >
                            {t('purchase.quantityLabel')} <span className="text-red-600">*</span>
                          </label>
                          {modalRemainingQty > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const currentVal = Math.max(0, Math.round(Number(row.quantity) || 0));
                                const fillVal = currentVal + modalRemainingQty;
                                setPurchaseRows((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, quantity: String(fillVal) } : r,
                                  ),
                                );
                                if (formError) setFormError(null);
                              }}
                              className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-[#1b5e20] ring-1 ring-emerald-700/15 hover:bg-emerald-100"
                            >
                              {t('purchase.fillAllButton', {
                                qty: formatKg(
                                  Math.max(0, Math.round(Number(row.quantity) || 0)) +
                                    modalRemainingQty,
                                  language,
                                ),
                              })}
                            </button>
                          )}
                        </div>
                        <input
                          id={`purchase-qty-${idx}`}
                          type="number"
                          inputMode="numeric"
                          min={1}
                          value={row.quantity}
                          placeholder={
                            modalRemainingQty > 0 ? String(modalRemainingQty) : undefined
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            setPurchaseRows((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, quantity: val } : r)),
                            );
                            if (formError) setFormError(null);
                          }}
                          className="hf-input mt-1 min-h-11 w-full rounded-xl border border-emerald-900/15 px-3 text-sm font-semibold outline-none focus:border-[#1b5e20]"
                        />
                      </div>
                      {purchaseRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setPurchaseRows((prev) => prev.filter((_, i) => i !== idx));
                            if (formError) setFormError(null);
                          }}
                          aria-label={t('purchase.removeSupplierRowLabel')}
                          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-red-200 text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor={`purchase-notes-${idx}`}
                      className="block text-xs font-medium text-[#5a6b60]"
                    >
                      {t('purchase.notesLabel')}
                    </label>
                    <input
                      id={`purchase-notes-${idx}`}
                      type="text"
                      value={row.notes}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPurchaseRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, notes: val } : r)),
                        );
                      }}
                      placeholder={t('purchase.notesPlaceholder')}
                      className="mt-1 min-h-10 w-full rounded-xl border border-emerald-900/15 px-3 text-xs outline-none focus:border-[#1b5e20]"
                    />
                  </div>
                </div>
              ))}

              {modalRemainingQty > 0 && (
                <button
                  type="button"
                  onClick={handleAddSupplierRow}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-emerald-800/30 text-sm font-semibold text-[#1b5e20] transition hover:bg-emerald-50/50"
                >
                  <Plus className="h-4 w-4" />
                  {t('purchase.addSupplierRowButton', {
                    remaining: formatKg(modalRemainingQty, language),
                  })}
                </button>
              )}
            </div>

            {formError && (
              <p className="rounded-xl bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700">
                {formError}
              </p>
            )}

            <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:flex-wrap sm:justify-end">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setAddingOrder(null)}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-emerald-900/15 bg-white px-4 text-sm font-medium text-[#1a241e] hover:bg-emerald-50/50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSavePurchase(false)}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#1b5e20] bg-white px-4 text-sm font-semibold text-[#1b5e20] hover:bg-emerald-50"
              >
                {t('purchase.saveOnlyButton')}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSavePurchase(true)}
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#1b5e20] px-5 text-sm font-semibold text-white hover:bg-[#144718]"
              >
                <Send className="h-4 w-4" />
                {t('purchase.saveAndDispatchButton')}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Confirm Direct Dispatch to Station */}
      <ConfirmModal
        open={Boolean(dispatchConfirm)}
        title={t('purchase.dispatchConfirmTitle')}
        body={
          dispatchConfirm
            ? t('purchase.dispatchConfirmBody', {
                supplier: dispatchConfirm.purchase.supplierName,
                qty: dispatchConfirm.purchase.quantityKg,
                product: dispatchConfirm.order.product,
                ref: dispatchConfirm.order.reference,
              })
            : ''
        }
        confirmLabel={t('purchase.dispatchButton')}
        onConfirm={() => {
          if (dispatchConfirm) dispatchPurchaseToStation(dispatchConfirm.purchase.id);
          setDispatchConfirm(null);
        }}
        onCancel={() => setDispatchConfirm(null)}
      />

      {/* Shortfall Alert Modal */}
      <ModalDialog
        open={Boolean(shortfallOrder)}
        onClose={() => setShortfallOrder(null)}
        title={t('purchase.shortfallTitle')}
        subtitle={
          shortfallOrder ? `${shortfallOrder.reference} · ${shortfallOrder.product}` : undefined
        }
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSubmitShortfall} className="space-y-4">
          <textarea
            rows={3}
            required
            value={shortfallText}
            onChange={(e) => setShortfallText(e.target.value)}
            placeholder={t('purchase.shortfallPlaceholder')}
            className="w-full rounded-xl border border-emerald-900/15 px-3.5 py-2.5 text-sm outline-none focus:border-[#1b5e20]"
          />
          {shortfallError && (
            <p className="rounded-xl bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700">
              {shortfallError}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setShortfallOrder(null)}
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-emerald-900/15 bg-white px-4 text-sm font-medium text-[#1a241e]"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-red-600 px-5 text-sm font-semibold text-white hover:bg-red-700"
            >
              {t('purchase.shortfallConfirmButton')}
            </button>
          </div>
        </form>
      </ModalDialog>

      <OrderHistoryModal
        order={historyOrder}
        initialTab={historyTab}
        onClose={() => setHistoryOrder(null)}
      />
    </div>
  );
}
