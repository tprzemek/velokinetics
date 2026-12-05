import { Bike, Dumbbell, User, Wind } from 'lucide-react';
import type { AppTab, BikeType } from '../../types/biomechanics';

export interface TopHeaderProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  riderName: string;
  preferredBikeType: BikeType;
  mobilityScore: number;
  activeMirrorLabel?: string;
}

const NAV_ITEMS: ReadonlyArray<{ id: AppTab; label: string; Icon: typeof Dumbbell }> = [
  { id: 'gym', label: 'Gym', Icon: Dumbbell },
  { id: 'bikefit', label: 'Bike Fit', Icon: Bike },
  { id: 'aero', label: 'Aero', Icon: Wind },
  { id: 'profile', label: 'Profile', Icon: User },
];

const BIKE_SHORT_LABEL: Record<BikeType, string> = {
  road: 'Road',
  gravel: 'Gravel',
  tt_tri: 'TT',
};

export function TopHeader({
  activeTab,
  onSelectTab,
  riderName,
  preferredBikeType,
  mobilityScore,
}: TopHeaderProps) {
  return (
    <header className="sticky top-0 z-30 safe-top bg-[#0B0F14]/90 backdrop-blur-md border-b border-[#1A2332] no-print">
      <div className="max-w-6xl mx-auto px-4 md:px-6 h-14 flex items-center justify-between gap-3">
        {/* Brand Lockup */}
        <button
          type="button"
          onClick={() => onSelectTab('gym')}
          className="flex items-center gap-2.5 shrink-0 text-left group min-h-[40px]"
          aria-label="VeloKinetics Home"
        >
          <span className="w-8 h-8 rounded-lg bg-[#121821] border border-[#263449] flex items-center justify-center shrink-0">
            <svg
              viewBox="0 0 32 32"
              className="w-6 h-6"
              aria-hidden="true"
              fill="none"
            >
              <circle cx="16" cy="16" r="11" stroke="#1E293B" strokeWidth="1.8" />
              <path
                d="M 8.2 23.8 A 11 11 0 1 1 26.6 13.2"
                stroke="#38BDF8"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <polyline
                points="10,10.5 20,15 12,22.5"
                stroke="#F8FAFC"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="20" cy="15" r="2.3" fill="#0B0F14" stroke="#22C55E" strokeWidth="1.6" />
            </svg>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="text-base font-bold tracking-tight text-[#F8FAFC] group-hover:text-[#38BDF8] transition-colors">
              VeloKinetics
            </span>
            <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono-num font-semibold tracking-wider uppercase bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/30">
              LAB
            </span>
          </span>
        </button>

        {/* Desktop Primary Navigation */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-1.5"
        >
          {NAV_ITEMS.map(({ id, label, Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectTab(id)}
                aria-current={isActive ? 'page' : undefined}
                className={`min-h-[40px] px-3.5 rounded-xl text-sm font-medium flex items-center gap-2 transition-colors ${
                  isActive
                    ? 'bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/40'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-[#121821] border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Quick Profile Pill */}
        <button
          type="button"
          onClick={() => onSelectTab('profile')}
          title={`Profile: ${riderName}`}
          aria-label={`Open rider profile (${riderName}, ${BIKE_SHORT_LABEL[preferredBikeType]}, Mobility ${mobilityScore})`}
          className="min-h-[36px] max-w-[170px] sm:max-w-none px-2.5 py-1 rounded-xl bg-[#121821] hover:bg-[#17202D] border border-[#263449] flex items-center gap-2 transition-colors shrink-0"
        >
          <span className="px-1.5 py-0.5 rounded-md bg-[#17202D] text-[11px] font-semibold text-[#F8FAFC] truncate">
            {BIKE_SHORT_LABEL[preferredBikeType]}
          </span>
          <span className="font-mono-num text-xs font-semibold text-[#38BDF8] whitespace-nowrap">
            MOB {mobilityScore}
          </span>
        </button>
      </div>
    </header>
  );
}
