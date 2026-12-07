import React from 'react';
import { getAnalyticsConsent, setAnalyticsConsent, trackEvent } from '../utils/analyticsClient';

interface ConsentBannerProps {
  forceOpen?: boolean;
  onClose?: () => void;
  onOpenPrivacy: () => void;
  onConsentChange: (state: 'accepted' | 'declined') => void;
}

export const ConsentBanner: React.FC<ConsentBannerProps> = ({
  forceOpen = false,
  onClose,
  onOpenPrivacy,
  onConsentChange,
}) => {
  const current = getAnalyticsConsent();
  if (!forceOpen && current !== 'unset') return null;

  const handleAccept = () => {
    setAnalyticsConsent('accepted');
    onConsentChange('accepted');
    trackEvent('page_view', window.location.pathname || '/');
    onClose?.();
  };

  const handleDecline = () => {
    setAnalyticsConsent('declined');
    onConsentChange('declined');
    onClose?.();
  };

  return (
    <div
      role="region"
      aria-label="Cookie and session consent"
      className="fixed bottom-0 inset-x-0 z-50 bg-white border-t border-[#1C1B18] shadow-sm"
    >
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#3E3C37]">
        <p className="leading-relaxed max-w-3xl">
          <strong className="font-semibold text-[#1C1B18]">Privacy &amp; Cookie Notice:</strong>{' '}
          Boundry UK stores your consent choice locally and, with permission, uses anonymous{' '}
          <span className="font-mono text-[#1C1B18]">sessionStorage</span> telemetry to count page
          views, searches, and cluster clicks. Zero third-party ad cookies or IP addresses are stored.{' '}
          <a
            href="/privacy"
            onClick={(e) => {
              e.preventDefault();
              onOpenPrivacy();
            }}
            className="text-[#1E40AF] underline hover:text-[#1D4ED8] font-medium"
          >
            Privacy &amp; Data Controller
          </a>
        </p>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDecline}
            className="px-3.5 py-2 text-xs font-medium border border-[#D6D3CB] rounded-md text-[#1C1B18] bg-white hover:bg-[#FAF9F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] whitespace-nowrap cursor-pointer"
          >
            Essential only
          </button>
          <button
            type="button"
            onClick={handleAccept}
            className="px-3.5 py-2 text-xs font-medium rounded-md bg-[#1C1B18] text-white hover:bg-[#3E3C37] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] whitespace-nowrap cursor-pointer"
          >
            Accept analytics
          </button>
        </div>
      </div>
    </div>
  );
};
