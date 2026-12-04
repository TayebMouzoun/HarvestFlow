import { useEffect, useState } from 'react';
import { Activity, Check, GitBranch, LayoutDashboard, MessageSquare } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHarvestFlow } from '../../context/HarvestFlowContext';
import { ModalDialog } from '../ui/ModalDialog';

const CURRENT_RELEASE_ID = 'v2.0-2026-12-04';
const STORAGE_PREFIX = 'harvestflow_seen_release_';

function hasSeenRelease(userId: string): boolean {
  try {
    return localStorage.getItem(`${STORAGE_PREFIX}${userId}`) === CURRENT_RELEASE_ID;
  } catch {
    return false;
  }
}

function markReleaseSeen(userId: string): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${userId}`, CURRENT_RELEASE_ID);
  } catch {
    // ignore storage errors
  }
}

export function WhatsNewModal() {
  const { t } = useTranslation();
  const { currentUser, isAuthenticated } = useHarvestFlow();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!isAuthenticated || !currentUser?.id) {
      setOpen(false);
      return;
    }
    setOpen(!hasSeenRelease(currentUser.id));
  }, [isAuthenticated, currentUser?.id]);

  const handleClose = () => {
    if (currentUser?.id) {
      markReleaseSeen(currentUser.id);
    }
    setOpen(false);
  };

  return (
    <ModalDialog
      open={open}
      onClose={handleClose}
      title={
        <span className="inline-flex flex-wrap items-baseline gap-2">
          <span>{t('whatsNew.title')}</span>
          <span className="text-xs font-normal italic text-[#5a6b60]">
            ({t('whatsNew.date')})
          </span>
        </span>
      }
      subtitle={t('whatsNew.subtitle')}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-3.5 text-sm text-[#1a241e]">
        {/* Highlight: New Producteurs & Achats Cascade */}
        <div className="rounded-2xl border border-emerald-900/10 bg-[#f6f9f6] p-3.5">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#1b5e20] text-white">
              <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1 space-y-1.5">
              <h3 className="text-sm font-bold text-[#1a241e]">
                {t('whatsNew.cascadeTitle')}
              </h3>
              <p className="text-xs leading-relaxed text-[#435349]">
                {t('whatsNew.cascadeWhy')}
              </p>
              <ol className="space-y-1 pt-0.5 text-xs text-[#1a241e]">
                <li>
                  <span className="font-semibold text-[#1b5e20]">1. </span>
                  {t('whatsNew.cascadeStep1')}
                </li>
                <li>
                  <span className="font-semibold text-indigo-700">2. </span>
                  {t('whatsNew.cascadeStep2')}
                </li>
                <li>
                  <span className="font-semibold text-amber-800">3. </span>
                  {t('whatsNew.cascadeStep3')}
                </li>
              </ol>
            </div>
          </div>
        </div>

        {/* Clean compact list of other improvements */}
        <ul className="space-y-2.5 px-0.5">
          <li className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#1b5e20]">
              <LayoutDashboard className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-xs font-bold text-[#1a241e]">{t('whatsNew.dashboardTitle')}</p>
              <p className="text-xs text-[#5a6b60]">{t('whatsNew.dashboardDesc')}</p>
            </div>
          </li>

          <li className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#1b5e20]">
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-xs font-bold text-[#1a241e]">{t('whatsNew.stagesTitle')}</p>
              <p className="text-xs text-[#5a6b60]">{t('whatsNew.stagesDesc')}</p>
            </div>
          </li>

          <li className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#1b5e20]">
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-xs font-bold text-[#1a241e]">{t('whatsNew.notesTitle')}</p>
              <p className="text-xs text-[#5a6b60]">{t('whatsNew.notesDesc')}</p>
            </div>
          </li>
        </ul>

        <div className="flex justify-end border-t border-emerald-900/8 pt-3">
          <button
            type="button"
            onClick={handleClose}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#1b5e20] px-5 text-sm font-semibold text-white shadow-2xs transition hover:bg-[#144718]"
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            <span>{t('whatsNew.confirmButton')}</span>
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
