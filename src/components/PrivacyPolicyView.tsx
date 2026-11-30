import React from 'react';
import { setAnalyticsConsent } from '../utils/analyticsClient';

interface PrivacyPolicyViewProps {
  onBackToMap: () => void;
  onOpenCookieBanner?: () => void;
}

export const PrivacyPolicyView: React.FC<PrivacyPolicyViewProps> = ({
  onBackToMap,
  onOpenCookieBanner,
}) => {
  const [consentMsg, setConsentMsg] = React.useState<string | null>(null);

  const handleWithdrawAnalytics = () => {
    setAnalyticsConsent('declined');
    setConsentMsg('Analytics storage turned off for this browser.');
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="pb-4 border-b border-[#E5E3DC]">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1C1B18]">
          Privacy Policy &amp; UK GDPR Notice
        </h1>
        <p className="mt-1 text-sm text-[#57544D]">
          Boundry UK (boundry.space) — UK life science jobs, cluster salaries and market forecast.
        </p>
      </div>

      <section className="bg-white border border-[#E5E3DC] rounded-lg p-6 space-y-3 text-sm text-[#57544D] leading-relaxed">
        <h2 className="text-base font-semibold text-[#1C1B18]">
          1. Data controller, operator identity &amp; contact
        </h2>
        <p>
          For the purposes of the UK General Data Protection Regulation (UK GDPR) and the Data
          Protection Act 2018, the Data Controller responsible for personal data collected on{' '}
          <span className="font-mono text-xs text-[#1C1B18]">boundry.space</span> is{' '}
          <strong className="font-medium text-[#1C1B18]">Boundry UK</strong>, an independent UK
          life science labour-market research project operated in the United Kingdom.
        </p>
        <ul className="list-disc pl-5 space-y-1 text-xs text-[#3E3C37]">
          <li>
            <strong className="text-[#1C1B18]">Privacy, erasure &amp; takedown email:</strong>{' '}
            <a href="mailto:brief@boundry.space" className="text-[#1E40AF] underline">
              brief@boundry.space
            </a>{' '}
            (direct operator inbox:{' '}
            <a href="mailto:boundryhealth@gmail.com" className="text-[#1E40AF] underline">
              boundryhealth@gmail.com
            </a>
            )
          </li>
          <li>
            <strong className="text-[#1C1B18]">Postal correspondence:</strong> UK correspondence
            details are provided promptly upon request via{' '}
            <a href="mailto:brief@boundry.space" className="text-[#1E40AF] underline">
              brief@boundry.space
            </a>{' '}
            under UK GDPR Article 13.
          </li>
          <li>
            <strong className="text-[#1C1B18]">Public repository:</strong>{' '}
            <a
              href="https://github.com/boundryhealth/boundryhealth"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1E40AF] underline"
            >
              github.com/boundryhealth/boundryhealth
            </a>
          </li>
        </ul>
      </section>

      <section className="bg-white border border-[#E5E3DC] rounded-lg p-6 space-y-3 text-sm text-[#57544D] leading-relaxed">
        <h2 className="text-base font-semibold text-[#1C1B18]">
          2. Email subscriptions &amp; lawful basis
        </h2>
        <p>
          When you subscribe to the Weekly Brief, we store your email address, chosen list
          preference (Jobs, Market Forecast, or Both), explicit consent timestamp, signup page path,
          double opt-in confirmation token, and one-click unsubscribe token in Supabase (hosted in
          London, <span className="font-mono text-xs text-[#1C1B18]">eu-west-2</span>).
        </p>
        <p>
          Our lawful basis under UK GDPR Article 6(1)(a) is your explicit double opt-in consent. We
          use this data solely to deliver the Monday digest via Resend (EU Ireland region) and never
          sell, rent, or share subscriber emails with recruiters or third parties. Unconfirmed signup
          tokens expire if not confirmed, and active subscriber records are erased upon request or
          one-click unsubscribe.
        </p>
      </section>

      <section className="bg-white border border-[#E5E3DC] rounded-lg p-6 space-y-3 text-sm text-[#57544D] leading-relaxed">
        <h2 className="text-base font-semibold text-[#1C1B18]">
          3. Session storage &amp; anonymous usage analytics
        </h2>
        <p>
          Boundry UK stores one strictly necessary local preference flag to remember your consent
          choice. Only if you click <strong className="text-[#1C1B18]">Accept analytics</strong>, we
          store a random session identifier in your browser&apos;s{' '}
          <span className="font-mono text-xs text-[#1C1B18]">sessionStorage</span> to count page
          views, searches, filter usage, cluster clicks, CSV exports, and AI search referrals. We do
          not store IP addresses, third-party ad cookies, names, or personal identifiers in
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
          {onOpenCookieBanner && (
            <button
              type="button"
              onClick={onOpenCookieBanner}
              className="px-3 py-1.5 text-xs font-medium border border-[#D6D3CB] rounded-md text-[#1E40AF] bg-white hover:bg-[#FAF9F6] cursor-pointer"
            >
              Review consent banner
            </button>
          )}
          {consentMsg && <span className="text-xs text-[#15803D]">{consentMsg}</span>}
        </div>
      </section>

      <section className="bg-white border border-[#E5E3DC] rounded-lg p-6 space-y-3 text-sm text-[#57544D] leading-relaxed">
        <h2 className="text-base font-semibold text-[#1C1B18]">
          4. Third-party vacancy sources, licensing &amp; takedowns
        </h2>
        <p>
          Job vacancy summaries and links are retrieved solely via authorised publisher and public
          interfaces (Adzuna Publisher API, Reed Jobseeker API, Jooble Partner API, NHS Jobs XML
          feed, SerpAPI Google Jobs search results, and public Greenhouse, Lever, and Ashby career
          boards). Original job titles, descriptions, and trademarks remain the property of their
          respective employers and job platforms under their API terms of use. Full descriptions are
          not republished verbatim, and every card links directly to the originating listing.
        </p>
        <p>
          Any employer or publisher requesting removal or attribution adjustment can email{' '}
          <a href="mailto:brief@boundry.space" className="text-[#1E40AF] underline">
            brief@boundry.space
          </a>{' '}
          for same-day action.
        </p>
      </section>

      <section className="bg-white border border-[#E5E3DC] rounded-lg p-6 space-y-3 text-sm text-[#57544D] leading-relaxed">
        <h2 className="text-base font-semibold text-[#1C1B18]">
          5. Processors &amp; your UK GDPR rights
        </h2>
        <p>
          Infrastructure processors are GitHub Pages (static site delivery), Supabase EU-West-2
          London (subscriber and aggregate event tables with strict insert-only browser rules), and
          Resend EU-West-1 (transactional double opt-in and Monday digest email delivery). Under UK
          GDPR you have the right to access, rectify, or erase your email record, withdraw consent
          at any time via any unsubscribe link or{' '}
          <a href="mailto:brief@boundry.space" className="text-[#1E40AF] underline">
            brief@boundry.space
          </a>
          , or lodge a complaint with the UK Information Commissioner&apos;s Office (ICO).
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
