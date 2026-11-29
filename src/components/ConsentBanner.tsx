import React from 'react';
import { getAnalyticsConsent, setAnalyticsConsent, trackEvent } from '../utils/analyticsClient';

interface ConsentBannerProps {
  onOpenPrivacy: () => void;
  onConsentChange: (state: 'accepted' | 'declined') => void;
}

export const ConsentBanner: React.FC<ConsentBannerProps> = ({
  onOpenPrivacy,
  onConsentChange,
}) => {
  if (getAnalyticsConsent() !== 'unset') return null;

  const handleAccept = () => {
    setAnalyticsConsent('accepted');
    onConsentChange('accepted');
    trackEvent('page_view', window.location.pathname || '/');
  };

  const handleDecline = () => {
    setAnalyticsConsent('declined');
    onConsentChange('declined');
  };

  return (
    <div
      role="region"
      aria-label="Analytics consent notice"
      className="fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-md z-50 bg-white border border-[#D6D3CB] rounded-lg p-4 shadow-sm text-xs text-[#57544D]"
    >
      <p className="leading-relaxed">
        Boundry UK uses anonymous session storage to count page views, searches, and cluster clicks. No personal data is stored.{' '}
        <a
          href="/privacy"
          onClick={(e) => {
            e.preventDefault();
            onOpenPrivacy();
          }}
          className="text-[#1E40AF] underline hover:text-[#1D4ED8]"
        >
          Privacy policy
        </a>
        .
      </p>
      <div className="mt-3 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={handleDecline}
          className="px-3 py-1.5 font-medium border border-[#D6D3CB] rounded-md text-[#3E3C37] bg-white hover:bg-[#FAF9F6] cursor-pointer"
        >
          Essential only
        </button>
        <button
          type="button"
          onClick={handleAccept}
          className="px-3 py-1.5 font-medium rounded-md bg-[#1C1B18] text-white hover:bg-[#3E3C37] cursor-pointer"
        >
          Accept analytics
        </button>
      </div>
    </div>
  );
};
