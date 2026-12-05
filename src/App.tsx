import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppTab,
  GymSubMode,
  ModuleViewProps,
  ToastTone,
  VeloKineticsStore,
} from './types/biomechanics';
import { loadStore, saveStore } from './engine/storage';
import { TopHeader } from './components/common/TopHeader';
import { BottomNav } from './components/common/BottomNav';
import { ToastStack, type ToastItem } from './components/common/Toast';
import { ProfileView } from './components/profile/ProfileView';
import { GymView } from './components/gym/GymView';
import { BikeFitView } from './components/bikefit/BikeFitView';
import { AeroView } from './components/aero/AeroView';

function parseGymSubMode(value?: string): GymSubMode | undefined {
  if (value === 'strength' || value === 'mobility' || value === 'mirror') {
    return value;
  }
  return undefined;
}

export function App() {
  const [store, setStore] = useState<VeloKineticsStore>(() => loadStore());
  const [activeTab, setActiveTab] = useState<AppTab>('gym');
  const [navContext, setNavContext] = useState<{
    mirrorTargetId?: string;
    subMode?: string;
  } | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const isFirstRenderRef = useRef(true);
  const toastTimersRef = useRef<Map<string, number>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleNotify = useCallback(
    (message: string, tone: ToastTone = 'info') => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
      const timer = window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4000);
      toastTimersRef.current.set(id, timer);
    },
    []
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }
    const res = saveStore(store);
    if (!res.ok) {
      const t = window.setTimeout(() => {
        handleNotify('Unable to save locally (browser storage restricted).', 'error');
      }, 0);
      return () => window.clearTimeout(t);
    }
    if (res.pruned) {
      const t = window.setTimeout(() => {
        handleNotify('Storage optimized to stay within browser quota.', 'warning');
      }, 0);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [store, handleNotify]);

  const handleUpdateStore = useCallback(
    (updater: (prev: VeloKineticsStore) => VeloKineticsStore) => {
      setStore((prev) => {
        const next = updater(prev);
        return {
          ...next,
          schemaVersion: 1,
          updatedAt: next.updatedAt || new Date().toISOString(),
        };
      });
    },
    []
  );

  const handleNavigateTab = useCallback(
    (tab: AppTab, context?: { mirrorTargetId?: string; subMode?: string }) => {
      setActiveTab(tab);
      setNavContext(context ?? null);
      if (context?.mirrorTargetId) {
        const targetId = context.mirrorTargetId;
        setStore((prev) => {
          if (!prev.gymBikeTargets.some((t) => t.id === targetId)) {
            return prev;
          }
          return {
            ...prev,
            activeMirrorTargetId: targetId,
            updatedAt: new Date().toISOString(),
          };
        });
      }
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      }
    },
    []
  );

  const activeMirrorTarget =
    store.gymBikeTargets.find((t) => t.id === store.activeMirrorTargetId) ??
    store.gymBikeTargets[0];

  const moduleProps: ModuleViewProps = {
    store,
    onUpdateStore: handleUpdateStore,
    onNotify: handleNotify,
    onNavigateTab: handleNavigateTab,
  };

  return (
    <div className="min-h-dvh flex flex-col bg-[#0B0F14] text-[#F8FAFC]">
      <TopHeader
        activeTab={activeTab}
        onSelectTab={(tab) => handleNavigateTab(tab)}
        riderName={store.riderProfile.name}
        preferredBikeType={store.riderProfile.preferredBikeType}
        mobilityScore={store.riderProfile.mobility.overallScore}
        activeMirrorLabel={activeMirrorTarget?.label}
      />

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 pt-4 pb-nav-safe md:px-6 md:py-6">
        {activeTab === 'profile' ? <ProfileView {...moduleProps} /> : null}

        {activeTab === 'gym' ? (
          <GymView
            {...moduleProps}
            initialSubMode={parseGymSubMode(navContext?.subMode)}
            initialMirrorTargetId={navContext?.mirrorTargetId}
          />
        ) : null}

        {activeTab === 'bikefit' ? <BikeFitView {...moduleProps} /> : null}

        {activeTab === 'aero' ? <AeroView {...moduleProps} /> : null}
      </main>

      <BottomNav activeTab={activeTab} onSelectTab={(tab) => handleNavigateTab(tab)} />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
