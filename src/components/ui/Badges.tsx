import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  PackageCheck,
  ShoppingCart,
  Sprout,
  Truck,
  Users,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { FarmType, Language, Order, OrderPriority, OrderStatus } from '../../types/domain';
import { formatKg } from '../../utils/format';

export type LiveOrderStage =
  | OrderStatus
  | 'awaiting_producer'
  | 'awaiting_purchase'
  | 'purchasing'
  | 'pickup'
  | 'station'
  | 'shortfall';

export function getOrderLiveStage(order: Order): LiveOrderStage {
  if (order.status === 'completed') return 'completed';

  const purchases = order.purchases ?? [];
  const ownKg = order.allocations
    .filter((a) => a.allocationTier === 'own')
    .reduce((sum, a) => sum + a.allocatedQtyKg, 0);
  const producerKg = order.allocations
    .filter((a) => a.allocationTier === 'producer')
    .reduce((sum, a) => sum + a.allocatedQtyKg, 0);
  const purchaseKg = purchases.reduce((sum, p) => sum + p.quantityKg, 0);
  const uncoveredKg = Math.max(0, order.quantityKg - (ownKg + producerKg + purchaseKg));

  const hasInProgressHarvest = order.allocations.some((a) => a.harvestStatus === 'in_progress');
  const hasReadyForPickup = order.allocations.some(
    (a) => a.harvestStatus === 'completed' && !a.pickupDone,
  );
  const hasWaitingReception =
    order.allocations.some((a) => a.pickupDone && !a.receivedDone) ||
    purchases.some((p) => p.status === 'dispatched_to_station' && !p.receivedDone);
  const hasPendingStartFarm = order.allocations.some((a) => a.harvestStatus === 'pending');
  const hasSourcingPurchase = purchases.some((p) => p.status === 'sourcing');
  const awaitingPurchaseCover =
    !order.shortfallFlagged &&
    order.forwardedToPurchaseKg > 0 &&
    purchaseKg < order.forwardedToPurchaseKg;
  const awaitingProducerSplit =
    order.forwardedToProducerKg > 0 &&
    !order.allocations.some((a) => a.allocationTier === 'producer') &&
    order.forwardedToPurchaseKg === 0;

  if (hasInProgressHarvest) return 'in_progress';
  if (hasReadyForPickup) return 'pickup';
  if (hasWaitingReception) return 'station';
  if (hasPendingStartFarm) return 'allocated';
  if (hasSourcingPurchase) return 'purchasing';
  if (awaitingPurchaseCover) return 'awaiting_purchase';
  if (awaitingProducerSplit) return 'awaiting_producer';
  if (order.shortfallFlagged && uncoveredKg > 0) return 'shortfall';
  return order.status;
}

export function PriorityBadge({ priority }: { priority: OrderPriority }) {
  const { t } = useTranslation();
  if (priority === 'urgent') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 ring-1 ring-red-600/20">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        {t('common.urgent')}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 ring-1 ring-emerald-700/15">
      {t('common.normal')}
    </span>
  );
}

export function OrderStatusBadge({ status, order }: { status: OrderStatus; order?: Order }) {
  const { t } = useTranslation();
  const stage: LiveOrderStage = order ? getOrderLiveStage(order) : status;

  const styles: Record<LiveOrderStage, string> = {
    pending_allocation: 'bg-amber-50 text-amber-800 ring-amber-600/20',
    allocated: 'bg-sky-50 text-sky-800 ring-sky-600/20',
    in_progress: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20',
    awaiting_producer: 'bg-indigo-50 text-indigo-800 ring-indigo-600/20',
    awaiting_purchase: 'bg-amber-50 text-amber-900 ring-amber-600/25',
    purchasing: 'bg-amber-50 text-amber-900 ring-amber-600/25',
    pickup: 'bg-orange-50 text-orange-800 ring-orange-600/20',
    station: 'bg-sky-50 text-sky-900 ring-sky-600/25',
    shortfall: 'bg-red-50 text-red-800 ring-red-600/25',
    completed: 'bg-emerald-700 text-white ring-emerald-800/20',
  };

  const icons: Record<LiveOrderStage, React.ReactNode> = {
    pending_allocation: <Clock className="h-3.5 w-3.5" aria-hidden="true" />,
    allocated: <Clock className="h-3.5 w-3.5" aria-hidden="true" />,
    in_progress: <Sprout className="h-3.5 w-3.5" aria-hidden="true" />,
    awaiting_producer: <Users className="h-3.5 w-3.5" aria-hidden="true" />,
    awaiting_purchase: <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />,
    purchasing: <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />,
    pickup: <Truck className="h-3.5 w-3.5" aria-hidden="true" />,
    station: <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />,
    shortfall: <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />,
    completed: <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />,
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ring-1 ${styles[stage]}`}
    >
      {icons[stage]}
      {t(`status.order.${stage}`)}
    </span>
  );
}

export function ProgressBar({ value, highlight = 'green' }: { value: number; highlight?: 'green' | 'amber' }) {
  const clamped = Math.max(0, Math.min(100, value));
  const barColor =
    clamped >= 100
      ? 'bg-[#1b5e20]'
      : highlight === 'amber'
        ? 'bg-amber-500'
        : 'bg-emerald-600';

  return (
    <div className="h-2.5 w-full overflow-hidden rounded-full bg-emerald-950/8">
      <div
        className={`h-full rounded-full transition-all duration-300 ${barColor}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

export function FarmTypeBadge({ farmType }: { farmType: FarmType }) {
  const { t } = useTranslation();
  if (farmType === 'producer') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800 ring-1 ring-indigo-600/15">
        <Users className="h-3 w-3" aria-hidden="true" />
        {t('admin.farmTypeProducerShort')}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-[#1b5e20] ring-1 ring-emerald-700/15">
      <Sprout className="h-3 w-3" aria-hidden="true" />
      {t('admin.farmTypeOwnShort')}
    </span>
  );
}

export function SourcingBreakdownBar({
  order,
  language,
  compact = false,
  extraPurchaseKg = 0,
}: {
  order: Order;
  language: Language;
  compact?: boolean;
  extraPurchaseKg?: number;
}) {
  const { t } = useTranslation();

  const ownKg = order.allocations
    .filter((a) => a.allocationTier === 'own')
    .reduce((sum, a) => sum + a.allocatedQtyKg, 0);
  const producerKg = order.allocations
    .filter((a) => a.allocationTier === 'producer')
    .reduce((sum, a) => sum + a.allocatedQtyKg, 0);
  const savedPurchaseKg = order.purchases.reduce((sum, p) => sum + p.quantityKg, 0);
  const purchaseKg = savedPurchaseKg + Math.max(0, extraPurchaseKg);
  const coveredKg = ownKg + producerKg + purchaseKg;
  const uncoveredKg = Math.max(0, order.quantityKg - coveredKg);

  const hasMultiTier =
    producerKg > 0 ||
    purchaseKg > 0 ||
    order.forwardedToProducerKg > 0 ||
    order.forwardedToPurchaseKg > 0 ||
    Boolean(order.shortfallFlagged);

  if (!hasMultiTier && ownKg === 0) return null;

  const pct = (kg: number) =>
    order.quantityKg > 0 ? Math.min(100, (kg / order.quantityKg) * 100) : 0;

  return (
    <div
      className={`space-y-1.5 rounded-xl border p-2.5 sm:p-3 ${
        order.shortfallFlagged
          ? 'border-red-300 bg-red-50/40'
          : 'border-emerald-900/8 bg-[#fafcfa]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-[#435349]">
        <span>{t('sourcing.title')}</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {order.shortfallFlagged && uncoveredKg > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">
              {t('sourcing.shortfallIncompleteBadge')}
            </span>
          )}
          {order.shortfallFlagged && (
            <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-800">
              <AlertTriangle className="h-3 w-3" />
              {t('sourcing.shortfallAlertBadge')}
            </span>
          )}
        </div>
      </div>

      {/* Stacked multi-source bar */}
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-gray-200">
        {ownKg > 0 && (
          <div
            className="h-full bg-[#1b5e20] transition-all duration-300"
            style={{ width: `${pct(ownKg)}%` }}
            title={`${t('sourcing.ownFarms')}: ${formatKg(ownKg, language)}`}
          />
        )}
        {producerKg > 0 && (
          <div
            className="h-full bg-indigo-600 transition-all duration-300"
            style={{ width: `${pct(producerKg)}%` }}
            title={`${t('sourcing.producerFarms')}: ${formatKg(producerKg, language)}`}
          />
        )}
        {purchaseKg > 0 && (
          <div
            className="h-full bg-amber-500 transition-all duration-300"
            style={{ width: `${pct(purchaseKg)}%` }}
            title={`${t('sourcing.externalPurchase')}: ${formatKg(purchaseKg, language)}`}
          />
        )}
        {order.shortfallFlagged && uncoveredKg > 0 && (
          <div
            className="h-full bg-red-500 transition-all duration-300"
            style={{ width: `${pct(uncoveredKg)}%` }}
            title={`${t('sourcing.shortfallMissing')}: ${formatKg(uncoveredKg, language)}`}
          />
        )}
      </div>

      {!compact && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#435349]">
          {ownKg > 0 && (
            <span className="inline-flex items-center gap-1 font-medium">
              <span className="h-2 w-2 rounded-full bg-[#1b5e20]" />
              {t('sourcing.ownFarms')}: <strong className="text-[#1a241e]">{formatKg(ownKg, language)}</strong>
            </span>
          )}
          {producerKg > 0 && (
            <span className="inline-flex items-center gap-1 font-medium">
              <span className="h-2 w-2 rounded-full bg-indigo-600" />
              {t('sourcing.producerFarms')}: <strong className="text-[#1a241e]">{formatKg(producerKg, language)}</strong>
            </span>
          )}
          {purchaseKg > 0 && (
            <span className="inline-flex items-center gap-1 font-medium">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              {t('sourcing.externalPurchase')}: <strong className="text-[#1a241e]">{formatKg(purchaseKg, language)}</strong>
            </span>
          )}
          {uncoveredKg > 0 &&
            (order.shortfallFlagged ? (
              <span className="inline-flex items-center gap-1 font-bold text-red-700">
                <span className="h-2 w-2 rounded-full bg-red-600" />
                {t('sourcing.shortfallMissing')}: <strong>{formatKg(uncoveredKg, language)}</strong>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-medium text-amber-800">
                <span className="h-2 w-2 rounded-full bg-gray-400" />
                {t('sourcing.uncovered')}: <strong>{formatKg(uncoveredKg, language)}</strong>
                {order.forwardedToPurchaseKg > 0 ? (
                  <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                    <ShoppingCart className="h-2.5 w-2.5" />
                    {t('rolesShort.purchase_agent')}
                  </span>
                ) : order.forwardedToProducerKg > 0 ? (
                  <span className="inline-flex items-center gap-0.5 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-900">
                    <Users className="h-2.5 w-2.5" />
                    {t('rolesShort.producer_manager')}
                  </span>
                ) : null}
              </span>
            ))}
        </div>
      )}

      {order.shortfallFlagged && order.shortfallNote && (
        <p className="rounded-lg bg-red-100/70 px-2.5 py-1.5 text-xs font-semibold text-red-900">
          {order.shortfallNote}
        </p>
      )}
    </div>
  );
}
