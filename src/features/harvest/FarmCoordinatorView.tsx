import { useMemo, useState } from 'react';
import { Sprout, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHarvestFlow } from '../../context/HarvestFlowContext';
import type { FarmType } from '../../types/domain';
import { HarvestTierWorkspace } from './HarvestTierWorkspace';

export function FarmCoordinatorView() {
  const { t } = useTranslation();
  const { state, currentRole } = useHarvestFlow();
  const [tier, setTier] = useState<FarmType>('own');

  const showDualTabs = currentRole === 'farm_coordinator';

  const { ownCount, producerCount } = useMemo(() => {
    let own = 0;
    let producer = 0;

    for (const o of state.orders) {
      if (o.status === 'completed') continue;

      const ownAllocs = o.allocations.filter((a) => a.allocationTier === 'own');
      const ownPending =
        !o.harvestStartedAt &&
        ((ownAllocs.length === 0 && o.forwardedToProducerKg === 0) || ownAllocs.length > 0);
      const ownActive = Boolean(o.harvestStartedAt) && ownAllocs.length > 0;
      if (ownPending || ownActive) own += 1;

      const prodAllocs = o.allocations.filter((a) => a.allocationTier === 'producer');
      const prodPending =
        o.forwardedToProducerKg > 0 &&
        !o.producerHarvestStartedAt &&
        ((prodAllocs.length === 0 && o.forwardedToPurchaseKg === 0) || prodAllocs.length > 0);
      const prodActive = Boolean(o.producerHarvestStartedAt) && prodAllocs.length > 0;
      if (prodPending || prodActive) producer += 1;
    }

    return { ownCount: own, producerCount: producer };
  }, [state.orders]);

  if (!showDualTabs) {
    return <HarvestTierWorkspace tier="own" />;
  }

  return (
    <div className="space-y-5">
      <div className="inline-flex w-full flex-wrap gap-1.5 rounded-2xl border border-emerald-900/10 bg-white p-1.5 shadow-2xs sm:w-auto">
        <button
          type="button"
          onClick={() => setTier('own')}
          className={`inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold transition sm:flex-initial sm:text-sm ${
            tier === 'own'
              ? 'bg-[#1b5e20] text-white shadow-2xs'
              : 'text-[#435349] hover:bg-emerald-50 hover:text-[#1b5e20]'
          }`}
        >
          <Sprout className="h-4 w-4 shrink-0" />
          <span>{t('sourcing.ownFarms')}</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-bold leading-none ${
              tier === 'own' ? 'bg-white/20 text-white' : 'bg-emerald-950/8 text-[#435349]'
            }`}
          >
            {ownCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setTier('producer')}
          className={`inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold transition sm:flex-initial sm:text-sm ${
            tier === 'producer'
              ? 'bg-indigo-700 text-white shadow-2xs'
              : 'text-[#435349] hover:bg-indigo-50 hover:text-indigo-800'
          }`}
        >
          <Users className="h-4 w-4 shrink-0" />
          <span>{t('sourcing.producerFarms')}</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-bold leading-none ${
              tier === 'producer'
                ? 'bg-white/20 text-white'
                : producerCount > 0
                  ? 'bg-indigo-100 text-indigo-800'
                  : 'bg-emerald-950/8 text-[#435349]'
            }`}
          >
            {producerCount}
          </span>
        </button>
      </div>

      <HarvestTierWorkspace tier={tier} />
    </div>
  );
}
