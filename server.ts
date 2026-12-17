import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getAnalyticsSummary, recordAnalyticsEvent } from './server/analyticsStore.ts';
import {
  claimInitialOwnerPasscode,
  getOwnerAuthStatus,
  verifyOwnerLogin,
  verifyOwnerToken,
} from './server/authStore.ts';
import {
  getCachedSnapshot,
  isSnapshotStale,
  runLiveSync,
  syncCacheFromRemoteIfNewer,
} from './server/dataSync.ts';
import { getCachedForecast, runMonthlyForecastSync } from './server/forecastEngine.ts';
import {
  pushDailyHistoryToSupabase,
  queryLocalMarketHistory,
  runDailyHistoryRollup,
} from './server/historyEngine.ts';
import {
  deleteIntelligencePost,
  incrementIntelligencePostView,
  listAllIntelligencePosts,
  listPublicIntelligencePosts,
  publishIntelligencePost,
  resolveSafeIntelligenceImage,
  updateIntelligencePostDate,
} from './server/intelligenceStore.ts';
import {
  deleteNewsletterSubscriber,
  getNewsletterSummary,
  setNewsletterRole,
  subscribeNewsletter,
} from './server/newsletterStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function requireOwnerAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  if (!verifyOwnerToken(req.headers.authorization)) {
    res.status(401).json({ ok: false, error: 'Owner authentication required' });
    return;
  }
  next();
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  let backgroundSyncPending = false;
  const triggerBackgroundRefreshIfStale = () => {
    if (backgroundSyncPending) return;
    const snap = getCachedSnapshot();
    if (!isSnapshotStale(snap, 20)) return;
    backgroundSyncPending = true;
    void (async () => {
      try {
        await syncCacheFromRemoteIfNewer();
        const latest = await runLiveSync(false);
        await runMonthlyForecastSync(latest, false);
        await runDailyHistoryRollup(latest, false);
      } catch (err) {
        console.error('Background stale-cache refresh failed:', err);
      } finally {
        backgroundSyncPending = false;
      }
    })();
  };

  app.get('/api/health', (_req, res) => {
    const snap = getCachedSnapshot();
    triggerBackgroundRefreshIfStale();
    res.json({
      ok: true,
      lastSyncAt: snap.lastSyncAt,
      nextScheduledSyncAt: snap.nextScheduledSyncAt,
      feeds: snap.feeds,
    });
  });

  // Public read of market snapshot (self-heals in background if cached data > 20h old)
  app.get('/api/market-data', (_req, res) => {
    const snap = getCachedSnapshot();
    triggerBackgroundRefreshIfStale();
    res.json(snap);
  });

  // Public read of monthly/daily calibrated market forecast
  app.get('/api/forecast-data', (_req, res) => {
    triggerBackgroundRefreshIfStale();
    res.json(getCachedForecast());
  });

  // Public read of published weekly Intelligence posts & view counter
  app.get('/api/intelligence/posts', (_req, res) => {
    res.json({ ok: true, posts: listPublicIntelligencePosts() });
  });

  app.post('/api/intelligence/posts/:id/view', (req, res) => {
    const result = incrementIntelligencePostView(req.params.id);
    if (!result.ok) {
      res.status(404).json({ ok: false, error: 'Post not found' });
      return;
    }
    res.json({ ok: true, views: result.views });
  });

  app.get('/api/intelligence/images/:filename', (req, res) => {
    const resolved = resolveSafeIntelligenceImage(req.params.filename);
    if (!resolved) {
      res.status(404).send('Not found');
      return;
    }
    res.setHeader('Content-Type', resolved.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(resolved.filePath);
  });

  // Public write of anonymous non-PII analytics events
  app.post('/api/analytics/event', (req, res) => {
    const { type, target, sessionId, meta } = req.body ?? {};
    const result = recordAnalyticsEvent({ type, target, sessionId, meta });
    if (!result.ok) {
      res.status(400).json({ ok: false, error: 'Invalid analytics event payload' });
      return;
    }
    res.json({ ok: true });
  });

  // Public newsletter subscription endpoint
  app.post('/api/newsletter/subscribe', (req, res) => {
    const result = subscribeNewsletter(req.body?.email, req.body?.track);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, alreadySubscribed: result.alreadySubscribed });
  });

  app.post('/api/newsletter/role', (req, res) => {
    const result = setNewsletterRole(req.body?.email, req.body?.roleTag);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, roleTag: result.roleTag });
  });

  // Owner-only authentication endpoints for hidden analytics page
  app.get('/api/owner/auth-status', (_req, res) => {
    res.json(getOwnerAuthStatus());
  });

  app.post('/api/owner/setup', (req, res) => {
    const result = claimInitialOwnerPasscode(req.body?.passcode);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, token: result.token });
  });

  app.post('/api/owner/login', (req, res) => {
    const result = verifyOwnerLogin(req.body?.passcode);
    if (!result.ok) {
      res.status(401).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, token: result.token });
  });

  // Protected owner-only routes
  app.get('/api/analytics/summary', requireOwnerAuth, (_req, res) => {
    res.json(getAnalyticsSummary());
  });

  app.get('/api/analytics/history', requireOwnerAuth, (req, res) => {
    const daysRaw = Number(req.query.days);
    const days = [30, 90, 180].includes(daysRaw) ? daysRaw : 90;
    const roleFamily =
      typeof req.query.roleFamily === 'string' ? req.query.roleFamily.slice(0, 80) : 'All';
    const clusterId =
      typeof req.query.clusterId === 'string' ? req.query.clusterId.slice(0, 80) : 'All';
    res.json(queryLocalMarketHistory({ days, roleFamily, clusterId }));
  });

  app.get('/api/newsletter/subscribers', requireOwnerAuth, (_req, res) => {
    res.json(getNewsletterSummary());
  });

  app.delete('/api/newsletter/subscribers/:email', requireOwnerAuth, (req, res) => {
    const email = decodeURIComponent(String(req.params.email || ''));
    const result = deleteNewsletterSubscriber(email);
    if (!result.ok) {
      res.status(404).json({ ok: false, error: result.error || 'Subscriber not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/owner/intelligence', requireOwnerAuth, (_req, res) => {
    res.json({ ok: true, posts: listAllIntelligencePosts() });
  });

  app.post(
    '/api/owner/intelligence',
    express.json({ limit: '7mb' }),
    requireOwnerAuth,
    (req, res) => {
      const result = publishIntelligencePost(req.body ?? {});
      if (!result.ok || !result.post) {
        res.status(400).json({ ok: false, error: result.error || 'Could not publish post' });
        return;
      }
      res.json({ ok: true, post: result.post });
    }
  );

  app.patch(
    '/api/owner/intelligence/:id',
    express.json(),
    requireOwnerAuth,
    (req, res) => {
      const publishedAt =
        typeof req.body?.publishedAt === 'string' ? req.body.publishedAt : '';
      const result = updateIntelligencePostDate(req.params.id, publishedAt);
      if (!result.ok || !result.post) {
        res.status(result.error === 'Post not found.' ? 404 : 400).json({
          ok: false,
          error: result.error || 'Could not update post date',
        });
        return;
      }
      res.json({ ok: true, post: result.post });
    }
  );

  app.delete('/api/owner/intelligence/:id', requireOwnerAuth, (req, res) => {
    const result = deleteIntelligencePost(req.params.id);
    if (!result.ok) {
      res.status(404).json({ ok: false, error: result.error || 'Post not found' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/sync/refresh', requireOwnerAuth, async (_req, res) => {
    try {
      const snap = await runLiveSync(false);
      await runMonthlyForecastSync(snap, false);
      await runDailyHistoryRollup(snap, false);
      void pushDailyHistoryToSupabase(snap);
      res.json({ ok: true, snapshot: snap });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Sync failed',
      });
    }
  });

  app.post('/api/forecast/refresh', requireOwnerAuth, async (_req, res) => {
    try {
      const snap = getCachedSnapshot();
      const forecast = await runMonthlyForecastSync(snap, true);
      res.json({ ok: true, forecast });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Forecast sync failed',
      });
    }
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Boundry UK server listening on http://0.0.0.0:${PORT}`);
    const runAllSyncTasks = async () => {
      try {
        await syncCacheFromRemoteIfNewer();
        const snap = await runLiveSync(false);
        await runMonthlyForecastSync(snap, false);
        await runDailyHistoryRollup(snap, false);
      } catch (err) {
        console.error('Scheduled sync task failed cleanly:', err);
      }
    };
    void runAllSyncTasks();
    const ONE_HOUR_MS = 60 * 60 * 1000;
    setInterval(() => {
      if (isSnapshotStale(getCachedSnapshot(), 20)) {
        void runAllSyncTasks();
      }
    }, ONE_HOUR_MS);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
