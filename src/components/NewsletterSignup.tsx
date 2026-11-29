import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { subscribeNewsletter, type SubscriberListPreference } from '../utils/newsletterClient';

interface NewsletterSignupProps {
  onOpenPrivacy: () => void;
}

export const NewsletterSignup: React.FC<NewsletterSignupProps> = ({ onOpenPrivacy }) => {
  const [email, setEmail] = useState('');
  const [listPreference, setListPreference] = useState<SubscriberListPreference>('Both');
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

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
            : 'Saved. Confirmation email (double opt-in) will verify your address before Monday sends start.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="border-t border-[#E5E3DC] bg-[#F3F2EE]">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="max-w-xl">
          <h2 className="text-base font-semibold text-[#1C1B18]">
            Boundry UK Weekly Graduate &amp; Market Brief
          </h2>
          <p className="mt-1 text-xs text-[#57544D] leading-relaxed">
            Every Monday: top 10 live UK life science roles, salary benchmarks, and 3 market forecast headlines.
          </p>
        </div>

        <div className="w-full lg:w-auto space-y-2">
          <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <select
              aria-label="Newsletter list preference"
              value={listPreference}
              onChange={(e) => setListPreference(e.target.value as SubscriberListPreference)}
              className="px-3 py-2 text-xs font-medium bg-white border border-[#D6D3CB] rounded-md text-[#1C1B18] focus:outline-none focus:border-[#1E40AF] cursor-pointer"
            >
              <option value="Both">Both (Jobs + Forecast)</option>
              <option value="Jobs">Jobs</option>
              <option value="Forecast">Market Forecast</option>
            </select>

            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@university.ac.uk or email"
              className="sm:w-64 px-3 py-2 text-xs bg-white border border-[#D6D3CB] rounded-md text-[#1C1B18] placeholder:text-[#78756E] focus:outline-none focus:ring-2 focus:ring-[#1E40AF]/20 focus:border-[#1E40AF]"
            />

            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium bg-[#1E40AF] text-white rounded-md hover:bg-[#1D4ED8] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {submitting ? 'Saving...' : 'Subscribe Free'}
            </button>
          </form>
          <p className="text-[11px] text-[#78756E]">
            We store your email only to send this brief. Unsubscribe any time. See our{' '}
            <a
              href="/privacy"
              onClick={(e) => {
                e.preventDefault();
                onOpenPrivacy();
              }}
              className="underline hover:text-[#1C1B18]"
            >
              privacy policy
            </a>
            .
          </p>
        </div>
      </div>

      {statusMessage && (
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 pb-6 -mt-2">
          <div
            className={`inline-flex items-center gap-2 text-xs px-3 py-2 rounded-md border ${
              statusMessage.type === 'success'
                ? 'bg-white border-[#BBF7D0] text-[#15803D]'
                : 'bg-white border-[#FECACA] text-[#B91C1C]'
            }`}
          >
            {statusMessage.type === 'success' && <Check className="w-4 h-4 shrink-0" />}
            <span>{statusMessage.text}</span>
          </div>
        </div>
      )}
    </section>
  );
};
