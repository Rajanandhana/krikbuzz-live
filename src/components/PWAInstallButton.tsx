import { useState } from 'react';
import { Download, WifiOff } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWA.ts';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="flex min-h-[38px] items-center gap-2 rounded-lg border border-white/15 bg-[#0D1B2A] px-3.5 text-xs font-medium text-[#F7FAFC] transition-colors hover:border-[#B7F34A] whitespace-nowrap"
      >
        <Download className="h-3.5 w-3.5 text-[#B7F34A]" />
        Install App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="flex min-h-[38px] items-center gap-2 rounded-lg border border-white/15 bg-[#0D1B2A] px-3.5 text-xs font-medium text-[#F7FAFC] whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5 text-[#16C7B7]" />
          Install on iOS
        </button>
        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true">
            <div className="kb-surface w-full max-w-sm rounded-2xl p-6">
              <h3 className="font-display text-2xl font-bold text-[#F7FAFC]">Add Krikbuzz Live</h3>
              <p className="mt-2 text-sm text-[#A9B7C7]">
                1. Tap the <strong>Share</strong> icon in Safari.<br />
                2. Scroll down and select <strong>Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 min-h-[42px] w-full rounded-xl bg-[#B7F34A] text-sm font-bold text-[#071426]"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 left-4 right-4 z-50 mx-auto flex max-w-md items-center gap-2.5 rounded-xl border border-[#FF9F43]/40 bg-[#0D1B2A]/95 px-4 py-2.5 text-xs text-[#FFD0A3] shadow-xl md:bottom-5"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-[#FF9F43]" />
      Offline mode — displaying the latest cached scorecard.
    </div>
  );
}
