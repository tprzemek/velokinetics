import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ToastTone } from '../../types/biomechanics';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

export interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

const TONE_STYLES: Record<
  ToastTone,
  { border: string; iconColor: string; Icon: typeof Info }
> = {
  info: {
    border: 'border-l-[#38BDF8] border-[#263449]',
    iconColor: 'text-[#38BDF8]',
    Icon: Info,
  },
  success: {
    border: 'border-l-[#22C55E] border-[#22C55E]/30',
    iconColor: 'text-[#22C55E]',
    Icon: CheckCircle2,
  },
  warning: {
    border: 'border-l-[#F59E0B] border-[#F59E0B]/30',
    iconColor: 'text-[#F59E0B]',
    Icon: AlertTriangle,
  },
  error: {
    border: 'border-l-[#EF4444] border-[#EF4444]/35',
    iconColor: 'text-[#EF4444]',
    Icon: XCircle,
  },
};

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      data-toast-stack="true"
      className="fixed z-50 left-4 right-4 md:left-auto md:right-6 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] md:bottom-6 md:w-96 flex flex-col gap-2 pointer-events-none"
    >
      {toasts.map((toast) => {
        const { border, iconColor, Icon } = TONE_STYLES[toast.tone];
        const isAlert = toast.tone === 'error' || toast.tone === 'warning';
        return (
          <div
            key={toast.id}
            role={isAlert ? 'alert' : 'status'}
            aria-live="polite"
            className={`pointer-events-auto rounded-xl bg-[#121821]/95 backdrop-blur-md border border-l-4 px-3.5 py-3 shadow-xl flex items-start gap-3 ${border}`}
          >
            <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${iconColor}`} aria-hidden="true" />
            <p className="text-sm text-[#F8FAFC] leading-snug flex-1 min-w-0 break-words">
              {toast.message}
            </p>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="min-w-[32px] min-h-[32px] -mr-1 -mt-1 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-[#17202D] transition-colors shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
