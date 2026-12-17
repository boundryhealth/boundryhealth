import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Calendar, Maximize2, X } from 'lucide-react';
import { formatLongGmtDate } from '../utils/formatSnapshot';
import {
  fetchPublicIntelligencePosts,
  recordIntelligencePostView,
  type IntelligencePost,
} from '../utils/intelligenceClient';

interface IntelligenceViewProps {
  initialSlug?: string | null;
  onNavigateRoute?: (path: string) => void;
}

function renderInlineBold(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#1C1B18]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function PostBodyBlocks({ body }: { body: string }) {
  const blocks = useMemo(
    () =>
      body
        .replace(/\r\n/g, '\n')
        .split(/\n\s*\n/)
        .map((b) => b.trim())
        .filter(Boolean),
    [body]
  );

  return (
    <div className="space-y-4 text-sm text-[#3E3C37] leading-relaxed">
      {blocks.map((block, idx) => {
        const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
        if (lines.length === 1 && lines[0].startsWith('### ')) {
          return (
            <h3 key={idx} className="text-base font-semibold text-[#1C1B18] pt-1">
              {renderInlineBold(lines[0].slice(4).trim())}
            </h3>
          );
        }
        if (lines.length === 1 && lines[0].startsWith('## ')) {
          return (
            <h2 key={idx} className="text-lg font-semibold text-[#1C1B18] pt-2">
              {renderInlineBold(lines[0].slice(3).trim())}
            </h2>
          );
        }
        if (lines.length > 0 && lines.every((l) => /^[-*]\s+/.test(l))) {
          return (
            <ul key={idx} className="list-disc pl-5 space-y-1.5 text-sm text-[#3E3C37]">
              {lines.map((line, liIdx) => (
                <li key={liIdx}>{renderInlineBold(line.replace(/^[-*]\s+/, ''))}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={idx}>
            {lines.map((line, lineIdx) => (
              <React.Fragment key={lineIdx}>
                {lineIdx > 0 && <br />}
                {renderInlineBold(line)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

export const IntelligenceView: React.FC<IntelligenceViewProps> = ({
  initialSlug = null,
  onNavigateRoute,
}) => {
  const [posts, setPosts] = useState<IntelligencePost[]>([]);
  const [loading, setLoading] = useState(true);
  const [activePostId, setActivePostId] = useState<string | null>(null);
  const [isLandscapeChart, setIsLandscapeChart] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);

  useEffect(() => {
    setIsLandscapeChart(false);
    setZoomOpen(false);
  }, [activePostId]);

  useEffect(() => {
    if (!zoomOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomOpen]);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    void fetchPublicIntelligencePosts()
      .then((loaded) => {
        if (!mounted) return;
        setPosts(loaded);
        if (initialSlug) {
          const match = loaded.find((p) => p.slug === initialSlug);
          setActivePostId(match ? match.id : loaded[0]?.id ?? null);
        } else {
          setActivePostId(loaded[0]?.id ?? null);
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [initialSlug]);

  const activePost = useMemo(
    () => posts.find((p) => p.id === activePostId) ?? posts[0] ?? null,
    [posts, activePostId]
  );

  // Increment Supabase / local Express view counter when a post is opened/read
  useEffect(() => {
    if (!activePost) return;
    void recordIntelligencePostView(activePost.id).then((updatedViews) => {
      if (typeof updatedViews === 'number') {
        setPosts((prev) =>
          prev.map((p) => (p.id === activePost.id ? { ...p, views: updatedViews } : p))
        );
      }
    });
  }, [activePost?.id]);

  // Runtime SEO + GEO metadata & Schema.org BlogPosting / Blog JSON-LD sync
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const setMetaTag = (attr: 'name' | 'property', key: string, content: string) => {
      let el = document.querySelector(`meta[${attr}="${key}"]`);
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.setAttribute('content', content);
    };

    const setCanonical = (href: string) => {
      let el = document.querySelector('link[rel="canonical"]');
      if (!el) {
        el = document.createElement('link');
        el.setAttribute('rel', 'canonical');
        document.head.appendChild(el);
      }
      el.setAttribute('href', href);
    };

    const upsertJsonLd = (payload: Record<string, unknown>) => {
      let script = document.getElementById('boundry-intelligence-jsonld') as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement('script');
        script.id = 'boundry-intelligence-jsonld';
        script.type = 'application/ld+json';
        document.head.appendChild(script);
      }
      script.textContent = JSON.stringify(payload);
    };

    const defaultLogo = 'https://boundry.space/assets/aistudio/image0_c88c1611.png';

    if (initialSlug && activePost) {
      const canonicalUrl = `https://boundry.space/intelligence/${activePost.slug}`;
      const plainLead = activePost.body.replace(/[#*_`>\-\n]+/g, ' ').replace(/\s+/g, ' ').trim();
      const desc = (activePost.summary || plainLead || 'Weekly UK life sciences analysis from Boundry UK.').slice(0, 155);
      const imageUrl =
        activePost.imageUrl && /^https?:\/\//i.test(activePost.imageUrl)
          ? activePost.imageUrl
          : activePost.imageUrl
          ? `https://boundry.space${activePost.imageUrl}`
          : defaultLogo;

      document.title = `${activePost.title} | Boundry UK`;
      setCanonical(canonicalUrl);
      setMetaTag('name', 'description', desc);
      setMetaTag('property', 'og:type', 'article');
      setMetaTag('property', 'og:title', `${activePost.title} | Boundry UK`);
      setMetaTag('property', 'og:description', desc);
      setMetaTag('property', 'og:url', canonicalUrl);
      setMetaTag('property', 'og:image', imageUrl);
      setMetaTag('name', 'twitter:title', `${activePost.title} | Boundry UK`);
      setMetaTag('name', 'twitter:description', desc);
      setMetaTag('name', 'twitter:image', imageUrl);

      upsertJsonLd({
        '@context': 'https://schema.org',
        '@type': 'BlogPosting',
        headline: activePost.title,
        description: desc,
        datePublished: activePost.publishedAt,
        dateModified: activePost.updatedAt || activePost.publishedAt,
        image: imageUrl,
        inLanguage: 'en-GB',
        isAccessibleForFree: true,
        mainEntityOfPage: {
          '@type': 'WebPage',
          '@id': canonicalUrl,
        },
        author: {
          '@type': 'Organization',
          name: 'Boundry UK',
          url: 'https://boundry.space',
        },
        publisher: {
          '@type': 'Organization',
          name: 'Boundry UK',
          url: 'https://boundry.space',
          logo: {
            '@type': 'ImageObject',
            url: defaultLogo,
          },
        },
        about: ['UK life sciences', 'UK biotech clusters', 'Life science salaries'],
      });
    } else {
      const indexDesc =
        'Weekly UK life science hiring notes, cluster charts, and compensation takeaways from Boundry UK.';
      document.title = 'Weekly Market Intelligence | Boundry UK';
      setCanonical('https://boundry.space/intelligence');
      setMetaTag('name', 'description', indexDesc);
      setMetaTag('property', 'og:type', 'website');
      setMetaTag('property', 'og:title', 'Weekly Market Intelligence | Boundry UK');
      setMetaTag('property', 'og:description', indexDesc);
      setMetaTag('property', 'og:url', 'https://boundry.space/intelligence');
      setMetaTag('property', 'og:image', defaultLogo);
      setMetaTag('name', 'twitter:title', 'Weekly Market Intelligence | Boundry UK');
      setMetaTag('name', 'twitter:description', indexDesc);
      setMetaTag('name', 'twitter:image', defaultLogo);

      upsertJsonLd({
        '@context': 'https://schema.org',
        '@type': 'Blog',
        name: 'Boundry UK Weekly Market Intelligence',
        description: indexDesc,
        url: 'https://boundry.space/intelligence',
        inLanguage: 'en-GB',
        publisher: {
          '@type': 'Organization',
          name: 'Boundry UK',
          url: 'https://boundry.space',
        },
        blogPost: posts.slice(0, 20).map((p) => ({
          '@type': 'BlogPosting',
          headline: p.title,
          url: `https://boundry.space/intelligence/${p.slug}`,
          datePublished: p.publishedAt,
          dateModified: p.updatedAt || p.publishedAt,
        })),
      });
    }

    return () => {
      const script = document.getElementById('boundry-intelligence-jsonld');
      if (script) script.remove();
      setMetaTag('property', 'og:type', 'website');
      setMetaTag('property', 'og:image', defaultLogo);
      setMetaTag('name', 'twitter:image', defaultLogo);
    };
  }, [initialSlug, activePost, posts]);

  const handleSelectPost = (post: IntelligencePost) => {
    setActivePostId(post.id);
    if (onNavigateRoute) {
      onNavigateRoute(`/intelligence/${post.slug}`);
    }
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const isSingleArticleRoute = Boolean(initialSlug && activePost);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="border-b border-[#E5E3DC] pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <div className="text-xs font-mono text-[#1E40AF]">Weekly Market Intelligence</div>
          {isSingleArticleRoute ? (
            <div className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight text-[#1C1B18]">
              UK Life Science Dispatch &amp; Charts
            </div>
          ) : (
            <h1 className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight text-[#1C1B18]">
              UK Life Science Dispatch &amp; Charts
            </h1>
          )}
          <p className="mt-1 text-sm text-[#57544D] max-w-2xl">
            Weekly data notes, cluster hiring shifts, and visual benchmarks from the Boundry UK corpus
          </p>
        </div>
        {posts.length > 0 && (
          <div className="text-xs font-mono tabular-nums text-[#78756E] shrink-0">
            {posts.length} {posts.length === 1 ? 'edition' : 'editions'} published
          </div>
        )}
      </div>

      {loading ? (
        <div className="bg-white border border-[#E5E3DC] rounded-lg p-8 text-xs font-mono text-[#78756E]">
          Loading weekly intelligence archive...
        </div>
      ) : posts.length === 0 ? (
        <div className="bg-white border border-[#E5E3DC] rounded-lg p-8 max-w-2xl space-y-4">
          <div className="inline-flex items-center gap-2 text-xs font-mono text-[#78756E]">
            <BookOpen className="w-4 h-4 text-[#1E40AF]" />
            <span>Archive ready</span>
          </div>
          <h2 className="text-lg font-semibold text-[#1C1B18]">
            First weekly Intelligence note is on the way
          </h2>
          <p className="text-sm text-[#57544D] leading-relaxed">
            Weekly visual breakdowns of UK life science cluster demand, salary transparency, and hiring velocity will appear here as each edition is published. In the meantime, inspect live cluster openings or modelled 2026–2035 trends.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => onNavigateRoute?.('/cluster-map')}
              className="px-3.5 py-2 text-xs font-medium bg-[#1C1B18] text-white rounded-md hover:bg-[#3E3C37] transition-colors cursor-pointer"
            >
              Open Cluster Map
            </button>
            <button
              type="button"
              onClick={() => onNavigateRoute?.('/market-forecast')}
              className="px-3.5 py-2 text-xs font-medium border border-[#D6D3CB] text-[#1C1B18] rounded-md hover:bg-[#FAF9F6] transition-colors cursor-pointer"
            >
              View Market Forecast
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Active Weekly Article Reader (Full Width so Chart + Prose Breathe) */}
          {activePost && (
            <article className="bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
              <div className="px-5 sm:px-8 py-5 border-b border-[#E5E3DC] space-y-2">
                {initialSlug && posts.length > 1 && (
                  <a
                    href="/intelligence"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigateRoute?.('/intelligence');
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E40AF] hover:underline cursor-pointer mb-1"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    All editions
                  </a>
                )}
                <div className="flex items-center gap-2 text-xs font-mono text-[#78756E]">
                  <Calendar className="w-3.5 h-3.5" />
                  <time dateTime={activePost.publishedAt}>
                    {formatLongGmtDate(activePost.publishedAt)}
                  </time>
                </div>
                {isSingleArticleRoute ? (
                  <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#1C1B18]">
                    {activePost.title}
                  </h1>
                ) : (
                  <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#1C1B18]">
                    {activePost.title}
                  </h2>
                )}
                {activePost.summary && (
                  <p className="text-sm text-[#57544D] leading-relaxed max-w-3xl">
                    {activePost.summary}
                  </p>
                )}
              </div>

              {activePost.imageUrl ? (
                isLandscapeChart ? (
                  <div className="px-5 sm:px-8 py-6 space-y-6">
                    <figure className="m-0 space-y-2">
                      <img
                        src={activePost.imageUrl}
                        alt={`${activePost.title} visual chart`}
                        onClick={() => setZoomOpen(true)}
                        onLoad={(e) => {
                          const img = e.currentTarget;
                          setIsLandscapeChart(img.naturalWidth > img.naturalHeight * 1.15);
                        }}
                        className="block mx-auto w-auto max-w-full max-h-[700px] h-auto rounded-md cursor-zoom-in"
                      />
                      <figcaption className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => setZoomOpen(true)}
                          className="inline-flex items-center gap-1 text-[11px] font-mono text-[#78756E] hover:text-[#1C1B18] cursor-pointer"
                        >
                          <Maximize2 className="w-3 h-3" />
                          View full size
                        </button>
                      </figcaption>
                    </figure>
                    <div className="max-w-3xl space-y-6">
                      <PostBodyBlocks body={activePost.body} />
                      <div className="pt-4 border-t border-[#E5E3DC] text-xs text-[#78756E] font-mono">
                        Cite this edition: Boundry UK, &ldquo;{activePost.title}&rdquo;,{' '}
                        {formatLongGmtDate(activePost.publishedAt)}, https://boundry.space/intelligence/
                        {activePost.slug}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="px-5 sm:px-8 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-start">
                    <figure className="m-0 lg:col-span-7 lg:order-last lg:sticky lg:top-20 space-y-2">
                      <img
                        src={activePost.imageUrl}
                        alt={`${activePost.title} visual chart`}
                        onClick={() => setZoomOpen(true)}
                        onLoad={(e) => {
                          const img = e.currentTarget;
                          setIsLandscapeChart(img.naturalWidth > img.naturalHeight * 1.15);
                        }}
                        className="block w-full max-w-[680px] mx-auto lg:ml-auto h-auto rounded-md cursor-zoom-in"
                      />
                      <figcaption className="flex justify-end max-w-[680px] mx-auto lg:ml-auto">
                        <button
                          type="button"
                          onClick={() => setZoomOpen(true)}
                          className="inline-flex items-center gap-1 text-[11px] font-mono text-[#78756E] hover:text-[#1C1B18] cursor-pointer"
                        >
                          <Maximize2 className="w-3 h-3" />
                          View full size
                        </button>
                      </figcaption>
                    </figure>
                    <div className="lg:col-span-5 lg:order-first space-y-6">
                      <PostBodyBlocks body={activePost.body} />
                      <div className="pt-4 border-t border-[#E5E3DC] text-xs text-[#78756E] font-mono">
                        Cite this edition: Boundry UK, &ldquo;{activePost.title}&rdquo;,{' '}
                        {formatLongGmtDate(activePost.publishedAt)}, https://boundry.space/intelligence/
                        {activePost.slug}
                      </div>
                    </div>
                  </div>
                )
              ) : (
                <div className="px-5 sm:px-8 py-6 max-w-3xl space-y-6">
                  <PostBodyBlocks body={activePost.body} />
                  <div className="pt-4 border-t border-[#E5E3DC] text-xs text-[#78756E] font-mono">
                    Cite this edition: Boundry UK, &ldquo;{activePost.title}&rdquo;,{' '}
                    {formatLongGmtDate(activePost.publishedAt)}, https://boundry.space/intelligence/
                    {activePost.slug}
                  </div>
                </div>
              )}
            </article>
          )}

          {/* Weekly Archive Strip Below Article */}
          <section className="bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-[#E5E3DC] bg-[#F3F2EE] flex items-center justify-between">
              <h2 className="text-xs font-semibold text-[#1C1B18]">Weekly Archive</h2>
              <span className="text-[11px] font-mono tabular-nums text-[#78756E]">
                {posts.length} {posts.length === 1 ? 'edition' : 'editions'}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-px bg-[#E5E3DC]">
              {posts.map((post) => {
                const isSelected = activePost?.id === post.id;
                return (
                  <a
                    key={post.id}
                    href={`/intelligence/${post.slug}`}
                    onClick={(e) => {
                      e.preventDefault();
                      handleSelectPost(post);
                    }}
                    className={`text-left p-4 transition-colors cursor-pointer flex items-start gap-3 ${
                      isSelected ? 'bg-[#EFF6FF]/70' : 'bg-white hover:bg-[#FAF9F6]'
                    }`}
                  >
                    {post.imageUrl && (
                      <img
                        src={post.imageUrl}
                        alt=""
                        className="w-16 h-12 object-cover rounded border border-[#E5E3DC] bg-[#FAF9F6] shrink-0 mt-0.5"
                      />
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-[11px] font-mono text-[#78756E]">
                        {formatLongGmtDate(post.publishedAt)}
                      </div>
                      <div
                        className={`text-xs font-semibold leading-snug line-clamp-2 ${
                          isSelected ? 'text-[#1E40AF]' : 'text-[#1C1B18]'
                        }`}
                      >
                        {post.title}
                      </div>
                      <div className="text-[11px] text-[#57544D] line-clamp-2">
                        {post.summary || post.body.slice(0, 120)}
                      </div>
                      <div className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E40AF] pt-0.5">
                        <span>{isSelected ? 'Reading' : 'Open note'}</span>
                        <ArrowRight className="w-3 h-3" />
                      </div>
                    </div>
                  </a>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* Full-Size Chart Modal */}
      {zoomOpen && activePost?.imageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${activePost.title} chart enlarged`}
          onClick={() => setZoomOpen(false)}
          className="fixed inset-0 z-50 bg-[#1C1B18]/75 p-4 sm:p-8 flex items-center justify-center overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl w-full bg-white border border-[#E5E3DC] rounded-lg p-3 sm:p-4"
          >
            <div className="flex items-center justify-between gap-3 pb-2.5 mb-3 border-b border-[#E5E3DC]">
              <span className="text-xs font-medium text-[#1C1B18] truncate">
                {activePost.title}
              </span>
              <button
                type="button"
                onClick={() => setZoomOpen(false)}
                aria-label="Close expanded chart"
                className="p-1 text-[#57544D] hover:text-[#1C1B18] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={activePost.imageUrl}
              alt={`${activePost.title} full size chart`}
              className="block mx-auto w-auto max-w-full max-h-[82vh] h-auto rounded"
            />
          </div>
        </div>
      )}
    </div>
  );
};
