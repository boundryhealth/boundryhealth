import React, { useState } from 'react';
import { Check, Share2 } from 'lucide-react';
import {
  SUBSCRIBER_ROLE_TAGS,
  type SubscriberRoleTag,
  setSubscriberRole,
  subscribeNewsletter,
} from '../utils/newsletterClient';
import { trackEvent } from '../utils/analyticsClient';

interface NewsletterSignupProps {
  onOpenPrivacy: () => void;
  totalVacancies?: number;
}

export const NewsletterSignup: React.FC<NewsletterSignupProps> = ({
  onOpenPrivacy,
  totalVacancies,
}) => {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
  const [selectedRoleTag, setSelectedRoleTag] = useState<SubscriberRoleTag | null>(null);
  const [savingRoleTag, setSavingRoleTag] = useState(false);
  const [roleSavedNotice, setRoleSavedNotice] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    setRoleSavedNotice(null);
    setSelectedRoleTag(null);
    setSubmitting(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      const sourcePage = typeof window !== 'undefined' ? window.location.pathname || '/' : '/';
      const res = await subscribeNewsletter(cleanEmail, 'Both', sourcePage);
      if (!res.ok) {
        setStatusMessage({ type: 'error', text: res.error || 'Could not subscribe right now.' });
        return;
      }
      setEmail('');
      setSubmittedEmail(cleanEmail);
      setStatusMessage({
        type: 'success',
        text:
          res.status === 'already_subscribed' || res.status === 'already_confirmed_updated'
            ? "You're already subscribed to the Monday Boundry brief."
            : "You're subscribed — check your inbox for a quick welcome note. Your first Monday brief arrives at 07:00 GMT.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSelectRoleTag = async (tag: SubscriberRoleTag) => {
    if (!submittedEmail || savingRoleTag) return;
    setSelectedRoleTag(tag);
    setSavingRoleTag(true);
    setRoleSavedNotice(null);
    try {
      const res = await setSubscriberRole(submittedEmail, tag);
      trackEvent('filter_change', `subscriber_role:${tag}`);
      if (res.ok) {
        setRoleSavedNotice(`Tagged as ${tag}`);
      } else {
        setRoleSavedNotice(`Noted (${tag})`);
      }
    } finally {
      setSavingRoleTag(false);
    }
  };

  const forwardMailto = `mailto:?subject=${encodeURIComponent(
    'Boundry Weekly UK Life Science Brief'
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
            Get the top 5 UK life science roles, salary medians, and weekly intelligence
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
            <input
              id="weekly-brief-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@university.ac.uk or work email"
              aria-label="Email address for Monday brief"
              className="sm:w-72 px-3 py-2 text-xs bg-[#FAF9F6] border border-[#D6D3CB] rounded-md text-[#1C1B18] placeholder:text-[#78756E] focus:outline-none focus:ring-2 focus:ring-[#1E40AF]/20 focus:border-[#1E40AF]"
            />

            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium bg-[#1E40AF] text-white rounded-md hover:bg-[#1D4ED8] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {submitting ? 'Subscribing...' : 'Subscribe Free'}
            </button>
          </form>

          <p className="text-[11px] text-[#78756E]">
            One-click subscribe · Top roles + market forecast · One-click unsubscribe ·{' '}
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
          className={`mt-3 rounded-md border px-3.5 py-2.5 text-xs ${
            statusMessage.type === 'success'
              ? 'bg-[#FAF9F6] border-[#BBF7D0] text-[#15803D]'
              : 'bg-[#FAF9F6] border-[#FECACA] text-[#B91C1C]'
          }`}
        >
          <div className="inline-flex items-center gap-2">
            {statusMessage.type === 'success' && <Check className="w-3.5 h-3.5 shrink-0" />}
            <span>{statusMessage.text}</span>
          </div>

          {statusMessage.type === 'success' && submittedEmail && (
            <div className="mt-2.5 pt-2 border-t border-[#E5E3DC] flex flex-wrap items-center gap-2 text-[#1C1B18]">
              <span className="text-[11px] font-medium text-[#57544D]">
                Optional — which best describes you?
              </span>
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Optional subscriber background">
                {SUBSCRIBER_ROLE_TAGS.map((tag) => {
                  const isActive = selectedRoleTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      disabled={savingRoleTag}
                      onClick={() => void handleSelectRoleTag(tag)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                        isActive
                          ? 'bg-[#1E40AF] text-white border-[#1E40AF]'
                          : 'bg-white text-[#1C1B18] border-[#D6D3CB] hover:bg-[#F3F2EE]'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
              {roleSavedNotice && (
                <span className="text-[11px] font-mono text-[#15803D]">{roleSavedNotice}</span>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
