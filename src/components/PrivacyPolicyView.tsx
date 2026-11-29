import React from 'react';
import { setAnalyticsConsent } from '../utils/analyticsClient';

interface PrivacyPolicyViewProps {
  onBackToMap: () => void;
}

export const PrivacyPolicyView: React.FC<PrivacyPolicyViewProps> = ({ onBackToMap }) => {
  const [consentMsg, setConsentMsg] = React.useState<string | null>(null);

  const handleWithdrawAnalytics = () => {
    setAnalyticsConsent('declined');
    setConsentMsg('Analytics storage turned off for this browser.');
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="pb-4 border-b border-[#E5E3DC]">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1C1B18]">
          Privacy Policy
        </h1>
        <p className="mt-1 text-sm text-[#57544D]">
          Boundry UK (boundry.space) — UK life science jobs, cluster salaries and market forecast.
        </p>
      </div>

      <section className="bg-white border border-[#E5E3DC] rounded-lg p-6 space-y-3 text-sm text-[#57544D] leading-relaxed">
        <h2 className="text-base font-semibold text-[#1C1B18]">1. Email subscriptions</h2>
        <p>
          If you enter your email address on the Cluster Map or footer signup form, we store your
          email address, chosen list preference (Jobs, Market Forecast, or Both), consent timestamp,
          signup page path, double opt-in confirmation token, and one-click unsubscribe token in
          Supabase (EU/UK cloud database).
        </p>
        <p>
          We use this data solely to send the requested Boundry UK Monday digest and never sell,
          rent, or share subscriber emails with third-party recruiters. Every digest includes a
          one-click unsubscribe link.
        </p>
      </section>

      <section className="bg-white border border-[#E5E3DC] rounded-lg p-6 space-y-3 text-sm text-[#57544D] leading-relaxed">
        <h2 className="text-base font-semibold text-[#1C1B18]">2. Anonymous usage analytics</h2>
        <p>
          With your consent, Boundry UK stores a random session identifier in your browser&apos;s{' '}
          <span className="font-mono text-xs text-[#1C1B18]">sessionStorage</span> to count page
          views, searches, filter usage, cluster clicks, CSV exports, and AI search referrals. We do
          not store IP addresses, cookies for ad tracking, names, or personal identifiers in
          analytics events.
        </p>
        <div className="pt-1 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleWithdrawAnalytics}
            className="px-3 py-1.5 text-xs font-medium border border-[#D6D3CB] rounded-md text-[#1C1B18] bg-white hover:bg-[#FAF9F6] cursor-pointer"
          >
            Disable anonymous analytics on this browser
          </button>
          {consentMsg && <span className="text-xs text-[#15803D]">{consentMsg}</span>}
        </div>
      </section>

      <section className="bg-white border border-[#E5E3DC] rounded-lg p-6 space-y-3 text-sm text-[#57544D] leading-relaxed">
        <h2 className="text-base font-semibold text-[#1C1B18]">3. Hosting, processors and rights</h2>
        <p>
          The static web application is hosted on GitHub Pages, and subscriber and aggregate
          analytics tables are stored in Supabase with strict insert-only browser permissions. Under
          UK GDPR, you may request deletion or unsubscribe at any time using the unsubscribe link in
          any email or by contacting the maintainer via the boundryhealth GitHub repository.
        </p>
      </section>

      <div>
        <a
          href="/cluster-map"
          onClick={(e) => {
            e.preventDefault();
            onBackToMap();
          }}
          className="inline-block text-xs font-medium text-[#1E40AF] hover:underline"
        >
          Back to Cluster Map
        </a>
      </div>
    </div>
  );
};
