import React, { useState } from 'react';
import { Check, Share2 } from 'lucide-react';
import { subscribeNewsletter, type SubscriberListPreference } from '../utils/newsletterClient';

interface NewsletterSignupProps {
  onOpenPrivacy: () => void;
  totalVacancies?: number;
}

export const NewsletterSignup: React.FC<NewsletterSignupProps> = ({
  onOpenPrivacy,
  totalVacancies,
}) => {
  const [email, setEmail] = useState('');
  const [listPreference, setListPreference] = useState<SubscriberListPreference>('Both');
  const [submitting, setSubmitting] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    setSubmitting(true);
    try {
      const sourcePage = typeof window !== 'undefined' ? window.location.pathname || '/' : '/';
      const res = await subscribeNewsletter(email, listPreference, sourcePage);
      if (!res.ok) {
        setStatusMessage({ type: 'error', text: res.error || 'Could not subscribe right now.' });
        return;
      }
      setEmail('');
      setStatusMessage({
        type: 'success',
        text:
          res.status === 'already_confirmed_updated'
            ? 'Preferences updated for your Boundry UK brief.'
            : 'Saved. Please click the confirmation link in your inbox (check spam if unseen) before Monday sends start.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const forwardMailto = `mailto:?subject=${encodeURIComponent(
    'Boundry UK Weekly Life Science Brief'
  )}&body=${encodeURIComponent(
    'Worth subscribing to if you track UK biotech, pharma, and medtech roles or salary bands: https://boundry.space/#weekly-brief'
  )}`;

  const handleCopyShareLink = async () => {
    try {
      await navigator.clipboard.writeText('https://boundry.space/#weekly-brief');
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2500);
    } catch {
      // Fall back to mailto link
    }
  };

  return (
    <section
      id="weekly-brief"
      aria-label="Boundry UK Weekly Brief subscription"
      className="mb-6 bg-white border border-[#D6D3CB] rounded-lg px-5 py-4"
    >
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="max-w-xl">
          <div className="text-xs font-mono text-[#1E40AF]">
            Weekly Brief · Every Monday 07:00 GMT · Free
          </div>
          <h2 className="mt-0.5 text-base font-semibold text-[#1C1B18] text-balance">
            Get the top 10 UK life science roles, salary medians, and monthly forecast
          </h2>
          <p className="mt-1 text-xs text-[#57544D] leading-relaxed">
            Covers{typeof totalVacancies === 'number' && totalVacancies > 0 ? ` ${totalVacancies.toLocaleString('en-GB')} active UK postings across` : ''} Cambridge, London, Oxford &amp; regional R&amp;D hubs.{' '}
            <a
              href={forwardMailto}
              className="text-[#1E40AF] underline hover:text-[#1D4ED8] font-medium"
            >
              Forward to a colleague
            </a>
            {' · '}
            <button
              type="button"
              onClick={handleCopyShareLink}
              className="inline-flex items-center gap-1 text-[#57544D] hover:text-[#1C1B18] underline cursor-pointer"
            >
              <Share2 className="w-3 h-3" />
              {copiedShare ? 'Link copied' : 'Copy share link'}
            </button>
          </p>
        </div>

        <div className="w-full xl:w-auto space-y-1.5 shrink-0">
          <form
            onSubmit={handleSubmit}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
          >
            <select
              aria-label="Newsletter list preference"
              value={listPreference}
              onChange={(e) => setListPreference(e.target.value as SubscriberListPreference)}
              className="px-3 py-2 text-xs font-medium bg-[#FAF9F6] border border-[#D6D3CB] rounded-md text-[#1C1B18] focus:outline-none focus:border-[#1E40AF] cursor-pointer"
            >
              <option value="Both">Both (Jobs + Forecast)</option>
              <option value="Jobs">Jobs only</option>
              <option value="Forecast">Market Forecast only</option>
            </select>

            <input
              id="weekly-brief-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@university.ac.uk or work email"
              aria-label="Email address for Monday brief"
              className="sm:w-64 px-3 py-2 text-xs bg-[#FAF9F6] border border-[#D6D3CB] rounded-md text-[#1C1B18] placeholder:text-[#78756E] focus:outline-none focus:ring-2 focus:ring-[#1E40AF]/20 focus:border-[#1E40AF]"
            />

            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium bg-[#1E40AF] text-white rounded-md hover:bg-[#1D4ED8] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {submitting ? 'Saving...' : 'Get Weekly Brief'}
            </button>
          </form>

          <p className="text-[11px] text-[#78756E]">
            Double opt-in · Stored solely by Boundry UK (Data Controller) · One-click unsubscribe ·{' '}
            <a
              href="/privacy"
              onClick={(e) => {
                e.preventDefault();
                onOpenPrivacy();
              }}
              className="underline hover:text-[#1C1B18]"
            >
              Privacy &amp; UK GDPR
            </a>
          </p>
        </div>
      </div>

      {statusMessage && (
        <div
          className={`mt-3 inline-flex items-center gap-2 text-xs px-3 py-1.5 rounded-md border ${
            statusMessage.type === 'success'
              ? 'bg-[#FAF9F6] border-[#BBF7D0] text-[#15803D]'
              : 'bg-[#FAF9F6] border-[#FECACA] text-[#B91C1C]'
          }`}
        >
          {statusMessage.type === 'success' && <Check className="w-3.5 h-3.5 shrink-0" />}
          <span>{statusMessage.text}</span>
        </div>
      )}
    </section>
  );
};
