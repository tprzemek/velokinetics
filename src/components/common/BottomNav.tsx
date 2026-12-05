import { Bike, Dumbbell, User, Wind } from 'lucide-react';
import type { AppTab } from '../../types/biomechanics';

export interface BottomNavProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
}

const MOBILE_TABS: ReadonlyArray<{ id: AppTab; label: string; Icon: typeof Dumbbell }> = [
  { id: 'gym', label: 'Gym', Icon: Dumbbell },
  { id: 'bikefit', label: 'Bike Fit', Icon: Bike },
  { id: 'aero', label: 'Aero', Icon: Wind },
  { id: 'profile', label: 'Profile', Icon: User },
];

export function BottomNav({ activeTab, onSelectTab }: BottomNavProps) {
  return (
    <div className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0B0F14]/95 backdrop-blur-lg border-t border-[#1A2332] safe-bottom no-print">
      <nav aria-label="Mobile navigation" className="grid grid-cols-4 max-w-lg mx-auto">
        {MOBILE_TABS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              aria-current={isActive ? 'page' : undefined}
              className={`min-h-[56px] flex flex-col items-center justify-center gap-1 relative px-1 transition-colors ${
                isActive ? 'text-[#38BDF8]' : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              {isActive ? (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-3 right-3 h-0.5 rounded-full bg-[#38BDF8] shadow-[0_0_8px_#38BDF8]"
                />
              ) : null}
              <Icon className="w-5 h-5" aria-hidden="true" />
              <span className="text-[11px] font-semibold tracking-tight leading-none">
                {label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
