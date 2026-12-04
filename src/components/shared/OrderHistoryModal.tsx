import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Clock, MessageSquare, Send } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHarvestFlow } from '../../context/HarvestFlowContext';
import type { Order } from '../../types/domain';
import { formatDateTime, formatKg } from '../../utils/format';
import { ModalDialog } from '../ui/ModalDialog';
import { OrderStatusBadge, PriorityBadge } from '../ui/Badges';

export type OrderModalTab = 'timeline' | 'comments';

interface OrderCommentsButtonProps {
  order: Order;
  onClick: () => void;
  compact?: boolean;
}

export function OrderCommentsButton({
  order,
  onClick,
  compact = false,
}: OrderCommentsButtonProps) {
  const { t } = useTranslation();
  const count = order.comments?.length ?? 0;

  return (
    <button
      type="button"
      onClick={onClick}
      title={t('comments.buttonLabel')}
      aria-label={
        count > 0 ? `${t('comments.buttonLabel')} (${count})` : t('comments.buttonLabel')
      }
      className={`inline-flex items-center gap-1 rounded-xl border font-semibold transition ${
        compact ? 'min-h-8 px-2 text-xs' : 'min-h-9 px-2.5 text-xs'
      } ${
        count > 0
          ? 'border-emerald-700/25 bg-emerald-50/80 text-[#1b5e20] hover:bg-emerald-100/80'
          : 'border-emerald-900/12 bg-white text-[#5a6b60] hover:bg-emerald-50 hover:text-[#1b5e20]'
      }`}
    >
      <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
      {count > 0 && <span>{count}</span>}
    </button>
  );
}

interface OrderHistoryModalProps {
  order: Order | null;
  initialTab?: OrderModalTab;
  onClose: () => void;
}

export function OrderHistoryModal({
  order,
  initialTab = 'timeline',
  onClose,
}: OrderHistoryModalProps) {
  const { t } = useTranslation();
  const { state, language, hasPermission, addOrderComment } = useHarvestFlow();
  const [tab, setTab] = useState<OrderModalTab>(initialTab);
  const [draft, setDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const liveOrder = order
    ? (state.orders.find((o) => o.id === order.id) ?? order)
    : null;

  useEffect(() => {
    if (order) {
      setTab(initialTab);
      setDraft('');
      setSubmitError(null);
    }
  }, [order?.id, initialTab]);

  const events = liveOrder
    ? [...state.history]
        .filter(
          (h) =>
            h.orderId === liveOrder.id ||
            (liveOrder.reference && h.orderRef === liveOrder.reference),
        )
        .sort((a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime())
    : [];

  const comments = liveOrder
    ? [...(liveOrder.comments ?? [])].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      )
    : [];

  const canComment = hasPermission('order.comment');

  const submitComment = async () => {
    if (!liveOrder || submitting) return;
    const text = draft.trim();
    if (!text) return;
    setSubmitError(null);
    setSubmitting(true);
    const res = await addOrderComment(liveOrder.id, text);
    setSubmitting(false);
    if (res.ok) {
      setDraft('');
    } else {
      setSubmitError(res.errorMessage || t('app.unauthorizedAction'));
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitComment();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void submitComment();
    }
  };

  return (
    <ModalDialog
      open={Boolean(liveOrder)}
      onClose={onClose}
      title={liveOrder ? `${t('history.title')} - ${liveOrder.reference}` : t('history.title')}
      subtitle={
        liveOrder ? `${liveOrder.product} · ${formatKg(liveOrder.quantityKg, language)}` : undefined
      }
      maxWidthClass="max-w-xl"
    >
      {liveOrder && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <PriorityBadge priority={liveOrder.priority} />
            <OrderStatusBadge status={liveOrder.status} order={liveOrder} />
          </div>

          {liveOrder.notes && (
            <div className="rounded-xl bg-[#f6f9f6] px-4 py-3 text-sm text-[#435349]">
              <span className="font-medium text-[#1a241e]">{t('common.notes')}: </span>
              {liveOrder.notes}
            </div>
          )}

          {/* Clean Tab Switcher: Chronologie | Notes */}
          <div className="inline-flex rounded-xl border border-emerald-900/12 bg-[#f7faf7] p-1">
            <button
              type="button"
              onClick={() => setTab('timeline')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === 'timeline'
                  ? 'bg-[#1b5e20] text-white shadow-2xs'
                  : 'text-[#5a6b60] hover:text-[#1a241e]'
              }`}
            >
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('comments.tabTimeline')}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                  tab === 'timeline' ? 'bg-white/20 text-white' : 'bg-black/6 text-current'
                }`}
              >
                {events.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setTab('comments')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === 'comments'
                  ? 'bg-[#1b5e20] text-white shadow-2xs'
                  : 'text-[#5a6b60] hover:text-[#1a241e]'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('comments.tabNotes')}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                  tab === 'comments' ? 'bg-white/20 text-white' : 'bg-black/6 text-current'
                }`}
              >
                {comments.length}
              </span>
            </button>
          </div>

          {tab === 'timeline' ? (
            events.length === 0 ? (
              <p className="py-6 text-center text-sm text-[#5a6b60]">{t('history.empty')}</p>
            ) : (
              <ol className="relative ml-2 space-y-4 border-l-2 border-emerald-900/12 pl-5">
                {events.map((ev) => (
                  <li key={ev.id} className="relative">
                    <span
                      className="absolute -left-[27px] top-1.5 h-3 w-3 rounded-full border-2 border-white bg-[#1b5e20] ring-2 ring-emerald-100"
                      aria-hidden="true"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-emerald-900">
                        {ev.actorName} · {t(`rolesShort.${ev.actorRole}`)}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs text-[#5a6b60]">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        {formatDateTime(ev.occurredAt, language)}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-[#1a241e]">{t(ev.actionKey, ev.params)}</p>
                  </li>
                ))}
              </ol>
            )
          ) : (
            <div className="space-y-4">
              {comments.length === 0 ? (
                <p className="rounded-xl border border-dashed border-emerald-900/15 bg-[#fafcfa] py-7 text-center text-sm text-[#5a6b60]">
                  {t('comments.empty')}
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {comments.map((comment) => (
                    <li
                      key={comment.id}
                      className="rounded-xl border border-emerald-900/10 bg-[#f7faf7] px-3.5 py-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#1b5e20]">
                          {comment.authorName} · {t(`rolesShort.${comment.authorRole}`)}
                        </span>
                        <span className="text-[11px] text-[#5a6b60]">
                          {formatDateTime(comment.createdAt, language)}
                        </span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-[#1a241e]">
                        {comment.body}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              {canComment ? (
                <form
                  onSubmit={handleFormSubmit}
                  className="space-y-2 border-t border-emerald-900/10 pt-3"
                >
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      if (submitError) setSubmitError(null);
                    }}
                    onKeyDown={handleKeyDown}
                    placeholder={t('comments.placeholder')}
                    className="w-full resize-none rounded-xl border border-emerald-900/15 bg-white px-3.5 py-2.5 text-sm text-[#1a241e] outline-none transition focus:border-[#1b5e20]"
                  />
                  {submitError && (
                    <p className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700">
                      {submitError}
                    </p>
                  )}
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={submitting || !draft.trim()}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#1b5e20] px-4 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#144718] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {submitting ? t('comments.sendingButton') : t('comments.sendButton')}
                      </span>
                    </button>
                  </div>
                </form>
              ) : (
                <p className="border-t border-emerald-900/10 pt-3 text-center text-xs text-[#5a6b60]">
                  {t('comments.readOnlyNotice')}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </ModalDialog>
  );
}
