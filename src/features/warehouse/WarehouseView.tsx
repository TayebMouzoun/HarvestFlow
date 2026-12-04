import { useMemo, useState } from 'react';
import { CheckCircle2, Clock, History, PackageCheck, ShoppingCart, Truck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHarvestFlow } from '../../context/HarvestFlowContext';
import type { FarmAllocation, Order, PurchaseOrder } from '../../types/domain';
import { formatDateTime, formatKg } from '../../utils/format';
import { FarmTypeBadge, OrderStatusBadge, PriorityBadge } from '../../components/ui/Badges';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import {
  OrderCommentsButton,
  OrderHistoryModal,
  type OrderModalTab,
} from '../../components/shared/OrderHistoryModal';

type DeliveryItem =
  | {
      kind: 'farm';
      id: string;
      order: Order;
      alloc: FarmAllocation;
      sourceName: string;
      qtyKg: number;
      dispatchedAt?: string;
      receivedDone: boolean;
      receivedAt?: string;
    }
  | {
      kind: 'purchase';
      id: string;
      order: Order;
      purchase: PurchaseOrder;
      sourceName: string;
      qtyKg: number;
      dispatchedAt?: string;
      receivedDone: boolean;
      receivedAt?: string;
    };

export function WarehouseView() {
  const { t } = useTranslation();
  const { state, language, confirmWarehouseReceived, confirmPurchaseReceived, getFarmName } =
    useHarvestFlow();

  const [confirmItem, setConfirmItem] = useState<DeliveryItem | null>(null);
  const [historyOrder, setHistoryOrder] = useState<Order | null>(null);
  const [historyTab, setHistoryTab] = useState<OrderModalTab>('timeline');
  const openHistoryModal = (order: Order, tab: OrderModalTab = 'timeline') => {
    setHistoryTab(tab);
    setHistoryOrder(order);
  };

  const { incoming, received } = useMemo(() => {
    const all: DeliveryItem[] = [];
    for (const order of state.orders) {
      for (const alloc of order.allocations) {
        if (!alloc.pickupDone) continue;
        all.push({
          kind: 'farm',
          id: alloc.id,
          order,
          alloc,
          sourceName: getFarmName(alloc.farmId, alloc.farmNameSnapshot),
          qtyKg: alloc.allocatedQtyKg,
          dispatchedAt: alloc.pickupDoneAt,
          receivedDone: alloc.receivedDone,
          receivedAt: alloc.receivedDoneAt,
        });
      }

      for (const purchase of order.purchases) {
        if (purchase.status === 'sourcing') continue;
        all.push({
          kind: 'purchase',
          id: purchase.id,
          order,
          purchase,
          sourceName: purchase.supplierName,
          qtyKg: purchase.quantityKg,
          dispatchedAt: purchase.dispatchedAt ?? purchase.createdAt,
          receivedDone: purchase.receivedDone,
          receivedAt: purchase.receivedAt,
        });
      }
    }

    const incomingList = all
      .filter((i) => !i.receivedDone)
      .sort((a, b) => {
        if (a.order.priority === 'urgent' && b.order.priority !== 'urgent') return -1;
        if (a.order.priority !== 'urgent' && b.order.priority === 'urgent') return 1;
        return new Date(b.dispatchedAt ?? 0).getTime() - new Date(a.dispatchedAt ?? 0).getTime();
      });

    const receivedList = all
      .filter((i) => i.receivedDone)
      .sort((a, b) => new Date(b.receivedAt ?? 0).getTime() - new Date(a.receivedAt ?? 0).getTime());

    return { incoming: incomingList, received: receivedList };
  }, [state.orders, getFarmName]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#1a241e]">{t('warehouse.title')}</h1>
        <p className="mt-1 text-sm text-[#5a6b60]">{t('warehouse.subtitle')}</p>
      </div>

      {/* Expected deliveries (Transport farm pickups + Direct supplier deliveries) */}
      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-[#1a241e]">
          <span>{t('warehouse.incomingSection')}</span>
          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-[#1b5e20]">
            {incoming.length}
          </span>
        </h2>

        {incoming.length === 0 ? (
          <div className="rounded-2xl border border-emerald-900/8 bg-white p-8 text-center text-sm text-[#5a6b60]">
            {t('warehouse.emptyIncoming')}
          </div>
        ) : (
          <div className="grid gap-4">
            {incoming.map((item) => (
              <article
                key={item.id}
                className={`rounded-2xl border bg-white p-5 shadow-2xs ${
                  item.order.priority === 'urgent'
                    ? 'border-red-200 ring-1 ring-red-500/10'
                    : 'border-emerald-900/10'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#1b5e20]">
                        {item.order.reference}
                      </span>
                      <PriorityBadge priority={item.order.priority} />
                      {item.kind === 'farm' ? (
                        <FarmTypeBadge farmType={item.alloc.allocationTier} />
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-600/20">
                          <ShoppingCart className="h-3 w-3" />
                          {t('warehouse.directSupplierBadge')}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-800">
                        <Truck className="h-3.5 w-3.5" />
                        {t('status.warehouse.in_transit')}
                      </span>
                    </div>

                    <h3 className="mt-2 text-lg font-semibold text-[#1a241e]">
                      {item.order.product}{' '}
                      <span className="font-normal text-[#5a6b60]">
                        - {formatKg(item.qtyKg, language)}
                      </span>
                    </h3>
                    <p className="mt-1 text-sm font-medium text-[#435349]">{item.sourceName}</p>
                    {item.kind === 'purchase' && item.purchase.notes && (
                      <p className="mt-1 text-xs text-[#5a6b60]">{item.purchase.notes}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <OrderCommentsButton
                      order={item.order}
                      onClick={() => openHistoryModal(item.order, 'comments')}
                    />
                    <button
                      type="button"
                      onClick={() => openHistoryModal(item.order, 'timeline')}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-emerald-900/12 px-3 text-xs font-semibold text-[#435349] hover:bg-emerald-50"
                    >
                      <History className="h-4 w-4" />
                      {t('common.viewHistory')}
                    </button>
                  </div>
                </div>

                <div className="mt-4 flex flex-col gap-3 border-t border-emerald-900/8 pt-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs text-[#5a6b60]">
                    <Clock className="h-3.5 w-3.5" />
                    {item.kind === 'farm'
                      ? `${t('warehouse.collectedAt')} ${formatDateTime(item.dispatchedAt, language)}`
                      : `${t('sourcing.directDeliveryBadge')} · ${formatDateTime(item.dispatchedAt, language)}`}
                  </span>

                  <button
                    type="button"
                    onClick={() => setConfirmItem(item)}
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#1b5e20] px-6 text-sm font-bold text-white shadow-sm transition hover:bg-[#144718]"
                  >
                    <PackageCheck className="h-4 w-4" />
                    {t('warehouse.markReceivedButton')}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Confirmed receptions */}
      {received.length > 0 && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[#5a6b60]">
            <span>{t('warehouse.receivedSection')}</span>
            <span className="rounded-full bg-emerald-950/8 px-2.5 py-0.5 text-xs font-bold text-[#435349]">
              {received.length}
            </span>
          </h2>

          <div className="grid gap-3">
            {received.map((item) => (
              <article
                key={item.id}
                className="rounded-2xl border border-emerald-900/8 bg-white p-4 shadow-2xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-[#1b5e20]">{item.order.reference}</span>
                    {item.kind === 'farm' ? (
                      <FarmTypeBadge farmType={item.alloc.allocationTier} />
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                        <ShoppingCart className="h-3 w-3" />
                        {t('sourcing.externalPurchase')}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {t('status.warehouse.received')}
                    </span>
                    {item.order.status === 'completed' && (
                      <OrderStatusBadge status="completed" />
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <OrderCommentsButton
                      order={item.order}
                      compact
                      onClick={() => openHistoryModal(item.order, 'comments')}
                    />
                    <button
                      type="button"
                      onClick={() => openHistoryModal(item.order, 'timeline')}
                      className="text-xs font-semibold text-[#1b5e20] hover:underline"
                    >
                      {t('common.viewHistory')}
                    </button>
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-medium text-[#1a241e]">
                    {item.sourceName} · {item.order.product} ({formatKg(item.qtyKg, language)})
                  </span>
                  <span className="text-xs text-[#5a6b60]">
                    {t('warehouse.receivedAt')} {formatDateTime(item.receivedAt, language)}
                  </span>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      <ConfirmModal
        open={Boolean(confirmItem)}
        title={t('warehouse.confirmReceivedTitle')}
        body={
          confirmItem
            ? confirmItem.kind === 'farm'
              ? t('warehouse.confirmReceivedBody', {
                  qty: confirmItem.qtyKg,
                  product: confirmItem.order.product,
                  farm: confirmItem.sourceName,
                  ref: confirmItem.order.reference,
                })
              : t('warehouse.confirmPurchaseReceivedBody', {
                  qty: confirmItem.qtyKg,
                  product: confirmItem.order.product,
                  supplier: confirmItem.sourceName,
                  ref: confirmItem.order.reference,
                })
            : ''
        }
        confirmLabel={t('warehouse.markReceivedButton')}
        onConfirm={() => {
          if (confirmItem) {
            if (confirmItem.kind === 'farm') {
              confirmWarehouseReceived(confirmItem.order.id, confirmItem.alloc.id);
            } else {
              confirmPurchaseReceived(confirmItem.order.id, confirmItem.purchase.id);
            }
          }
          setConfirmItem(null);
        }}
        onCancel={() => setConfirmItem(null)}
      />

      <OrderHistoryModal
        order={historyOrder}
        initialTab={historyTab}
        onClose={() => setHistoryOrder(null)}
      />
    </div>
  );
}
