import { useState } from 'react';
import { LogOut, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHarvestFlow } from '../../context/HarvestFlowContext';
import { ToastRegion } from './ToastRegion';

function MaintenanceIllustration({ label }: { label: string }) {
  return (
    <svg
      viewBox="0 0 520 270"
      className="h-auto w-full"
      role="img"
      aria-label={label}
    >
      <defs>
        <linearGradient id="maintenance-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f2f8f3" />
          <stop offset="100%" stopColor="#e2efe4" />
        </linearGradient>
        <linearGradient id="maintenance-field" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#c8e3cc" />
          <stop offset="100%" stopColor="#9bc9a2" />
        </linearGradient>
        <linearGradient id="maintenance-tractor" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#348b43" />
          <stop offset="100%" stopColor="#1b5e20" />
        </linearGradient>
        <filter id="maintenance-shadow" x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx="0" dy="9" stdDeviation="8" floodColor="#123c1a" floodOpacity="0.14" />
        </filter>
        <clipPath id="maintenance-scene-clip">
          <rect x="10" y="10" width="500" height="245" rx="38" />
        </clipPath>
      </defs>

      <g clipPath="url(#maintenance-scene-clip)">
        <rect x="10" y="10" width="500" height="245" rx="38" fill="url(#maintenance-sky)" />

        {/* Quiet sky details */}
        <circle className="hf-maintenance-sun" cx="423" cy="61" r="28" fill="#f6c453" />
        <circle cx="423" cy="61" r="38" fill="none" stroke="#f6c453" strokeOpacity="0.2" strokeWidth="8" />
        <g className="hf-maintenance-cloud" fill="#ffffff" opacity="0.84">
          <ellipse cx="111" cy="60" rx="42" ry="13" />
          <circle cx="91" cy="50" r="18" />
          <circle cx="119" cy="45" r="23" />
          <circle cx="143" cy="55" r="15" />
        </g>

        {/* Layered cultivated landscape */}
        <path
          d="M-20 172 C72 120 160 146 242 135 C342 122 422 93 550 126 L550 280 L-20 280 Z"
          fill="#dcecdf"
        />
        <path
          d="M-20 201 C94 150 174 184 276 161 C370 140 455 148 550 174 L550 280 L-20 280 Z"
          fill="url(#maintenance-field)"
        />
        <g className="hf-maintenance-field-lines" fill="none" stroke="#ffffff" strokeLinecap="round" strokeOpacity="0.44">
          <path d="M-35 222 C92 178 174 211 286 187 C392 164 478 176 567 202" strokeWidth="5" strokeDasharray="18 18" />
          <path d="M-32 246 C88 205 195 235 304 211 C402 190 484 201 570 224" strokeWidth="5" strokeDasharray="18 18" />
        </g>

        {/* Growing seedlings reinforce the agricultural identity */}
        <g transform="translate(76 184)">
          <g className="hf-maintenance-sprout hf-maintenance-sprout-1">
            <path d="M0 20 C0 11 0 5 0 -2" fill="none" stroke="#1b5e20" strokeWidth="4" strokeLinecap="round" />
            <path d="M0 8 C-16 6 -21 -5 -21 -14 C-7 -14 2 -6 0 8 Z" fill="#3f9b50" />
            <path d="M0 3 C13 0 20 -9 19 -18 C6 -17 -2 -9 0 3 Z" fill="#65b86f" />
          </g>
        </g>
        <g transform="translate(128 195) scale(.82)">
          <g className="hf-maintenance-sprout hf-maintenance-sprout-2">
            <path d="M0 20 C0 11 0 5 0 -2" fill="none" stroke="#1b5e20" strokeWidth="4" strokeLinecap="round" />
            <path d="M0 8 C-16 6 -21 -5 -21 -14 C-7 -14 2 -6 0 8 Z" fill="#3f9b50" />
            <path d="M0 3 C13 0 20 -9 19 -18 C6 -17 -2 -9 0 3 Z" fill="#65b86f" />
          </g>
        </g>

        {/* Modern, simplified tractor */}
        <g className="hf-maintenance-tractor" filter="url(#maintenance-shadow)">
          <ellipse cx="319" cy="222" rx="117" ry="13" fill="#123c1a" fillOpacity="0.12" />

          <g className="hf-maintenance-exhaust">
            <circle cx="376" cy="92" r="8" fill="#ffffff" fillOpacity="0.9" />
            <circle cx="388" cy="76" r="11" fill="#ffffff" fillOpacity="0.72" />
          </g>

          <path d="M368 151 V105 H381 V151" fill="#36504a" />
          <rect x="363" y="101" width="23" height="8" rx="4" fill="#2c433e" />

          <path
            d="M248 145 L260 93 Q263 82 275 82 H324 Q335 82 339 93 L357 145 Z"
            fill="url(#maintenance-tractor)"
          />
          <path d="M272 96 H304 V136 H263 Z" fill="#d9eef0" />
          <path d="M311 96 H326 L341 136 H311 Z" fill="#c4e2e6" />
          <path d="M254 82 H337" fill="none" stroke="#174b20" strokeWidth="9" strokeLinecap="round" />

          <path
            d="M205 143 H395 Q407 143 412 153 L425 180 H214 Q202 180 202 168 V151 Q202 143 205 143 Z"
            fill="url(#maintenance-tractor)"
          />
          <path d="M357 151 H405 L415 170 H357 Z" fill="#2a7636" />
          <rect x="218" y="151" width="56" height="15" rx="6" fill="#174b20" fillOpacity="0.42" />
          <path d="M227 158 H265" stroke="#b7dfbd" strokeWidth="3" strokeLinecap="round" />
          <circle cx="418" cy="161" r="8" fill="#f8d568" stroke="#b7821d" strokeWidth="3" />

          <path d="M210 179 H429" stroke="#174b20" strokeWidth="11" strokeLinecap="round" />

          <g transform="translate(281 187)">
            <g className="hf-maintenance-wheel">
              <circle r="43" fill="#24332e" stroke="#17231f" strokeWidth="5" />
              <circle r="25" fill="#f0b83f" stroke="#c68618" strokeWidth="4" />
              <circle r="9" fill="#1b5e20" />
              <path d="M0 -21 V21 M-21 0 H21 M-15 -15 L15 15 M15 -15 L-15 15" stroke="#b87812" strokeWidth="3.5" strokeLinecap="round" />
            </g>
          </g>
          <g transform="translate(395 196)">
            <g className="hf-maintenance-wheel">
              <circle r="30" fill="#24332e" stroke="#17231f" strokeWidth="5" />
              <circle r="17" fill="#f0b83f" stroke="#c68618" strokeWidth="3.5" />
              <circle r="6" fill="#1b5e20" />
              <path d="M0 -14 V14 M-14 0 H14 M-10 -10 L10 10 M10 -10 L-10 10" stroke="#b87812" strokeWidth="3" strokeLinecap="round" />
            </g>
          </g>
        </g>
      </g>

      <rect
        x="10.75"
        y="10.75"
        width="498.5"
        height="243.5"
        rx="37.25"
        fill="none"
        stroke="#1b5e20"
        strokeOpacity="0.09"
        strokeWidth="1.5"
      />
    </svg>
  );
}

export function MaintenanceScreen() {
  const { t } = useTranslation();
  const { backendMode, currentUser, refreshWorkspace, signOut } = useHarvestFlow();
  const [checking, setChecking] = useState(false);

  const handleManualCheck = async () => {
    setChecking(true);
    try {
      await refreshWorkspace();
    } finally {
      window.setTimeout(() => setChecking(false), 450);
    }
  };

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[#edf4ee] px-4 py-8 sm:px-6">
      <div
        className="pointer-events-none absolute -left-28 -top-28 h-80 w-80 rounded-full bg-emerald-200/35 blur-3xl"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -bottom-32 -right-24 h-96 w-96 rounded-full bg-amber-100/55 blur-3xl"
        aria-hidden="true"
      />

      <main className="relative z-10 w-full max-w-xl">
        <section className="overflow-hidden rounded-[2rem] border border-emerald-950/10 bg-white p-5 shadow-2xl shadow-emerald-950/8 sm:p-8">
          <header className="flex justify-center">
            <img
              src="/company-logo.png"
              alt="Nature Growers"
              className="h-10 w-auto object-contain sm:h-12"
            />
          </header>

          <div className="mt-5">
            <MaintenanceIllustration label={t('maintenance.illustrationLabel')} />
          </div>

          <div className="mx-auto mt-5 max-w-md text-center">
            <h1 className="text-2xl font-bold tracking-tight text-[#1a241e] sm:text-[1.75rem]">
              {t('maintenance.headline', { name: currentUser.name })}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#5a6b60] sm:text-[15px]">
              {t('maintenance.apology')}
            </p>
            <div className="mt-4 flex items-center justify-center gap-1.5" aria-hidden="true">
              <span className="hf-maintenance-dot h-2 w-2 rounded-full bg-[#1b5e20]" />
              <span className="hf-maintenance-dot hf-maintenance-dot-2 h-2 w-2 rounded-full bg-[#1b5e20]" />
              <span className="hf-maintenance-dot hf-maintenance-dot-3 h-2 w-2 rounded-full bg-[#1b5e20]" />
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-center">
            {backendMode === 'supabase' && (
              <button
                type="button"
                onClick={() => void handleManualCheck()}
                disabled={checking}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#1b5e20] px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#144718] active:scale-[0.98] disabled:opacity-70"
              >
                <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
                <span>{t('maintenance.refreshNow')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={signOut}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-emerald-900/15 bg-white px-5 text-sm font-semibold text-[#435349] transition hover:bg-emerald-50 hover:text-[#1a241e] active:scale-[0.98]"
            >
              <LogOut className="h-4 w-4" />
              <span>{t('maintenance.switchAccount')}</span>
            </button>
          </div>
        </section>
      </main>

      <ToastRegion />
    </div>
  );
}
