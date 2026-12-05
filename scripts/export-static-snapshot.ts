import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { runLiveSync, type SyncedMarketSnapshot } from '../server/dataSync.ts';
import { runMonthlyForecastSync } from '../server/forecastEngine.ts';
import { pushDailyHistoryToSupabase, runDailyHistoryRollup } from '../server/historyEngine.ts';

const REMOTE_SNAPSHOT_URL = 'https://boundry.space/data/live-snapshot.json';

async function fetchRemoteSnapshot(): Promise<SyncedMarketSnapshot | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${REMOTE_SNAPSHOT_URL}?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const parsed = (await res.json()) as SyncedMarketSnapshot;
    if (parsed && Array.isArray(parsed.vacancies) && parsed.vacancies.length >= 25) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function pickNewerSnapshot(
  a: SyncedMarketSnapshot | null,
  b: SyncedMarketSnapshot | null
): SyncedMarketSnapshot | null {
  if (!a) return b;
  if (!b) return a;
  const ta = Date.parse(a.lastSyncAt || '') || 0;
  const tb = Date.parse(b.lastSyncAt || '') || 0;
  return tb > ta ? b : a;
}

async function main() {
  const outDir = path.resolve(process.cwd(), 'public', 'data');
  const outFile = path.join(outDir, 'live-snapshot.json');
  const forecastOutFile = path.join(outDir, 'live-forecast.json');
  const cacheDir = path.resolve(process.cwd(), '.data');
  const cacheFile = path.join(cacheDir, 'live-market-cache.json');

  const hasExistingSnapshot = fs.existsSync(outFile);
  const localSnapshot = hasExistingSnapshot
    ? (JSON.parse(fs.readFileSync(outFile, 'utf-8')) as SyncedMarketSnapshot)
    : null;
  const remoteSnapshot = await fetchRemoteSnapshot();
  const existingSnapshot = pickNewerSnapshot(localSnapshot, remoteSnapshot);

  // Seed .data/live-market-cache.json on ephemeral CI runners so Jooble 18h/48h, SerpAPI 48h, and Apify 72h guards preserve roles
  if (existingSnapshot && Array.isArray(existingSnapshot.vacancies) && existingSnapshot.vacancies.length >= 25) {
    let localCacheTime = 0;
    try {
      if (fs.existsSync(cacheFile)) {
        const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf-8')) as Partial<SyncedMarketSnapshot>;
        localCacheTime = Date.parse(cached.lastSyncAt || '') || 0;
      }
    } catch {
      localCacheTime = 0;
    }
    const priorTime = Date.parse(existingSnapshot.lastSyncAt || '') || 0;
    if (!fs.existsSync(cacheFile) || priorTime > localCacheTime) {
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify(existingSnapshot, null, 2), 'utf-8');
    }
  }

  let activeSnapshot: SyncedMarketSnapshot | null = null;

  try {
    const forceFullQuotaRefresh = process.env.FORCE_LIVE_SYNC === 'true';
    const snapshot = await runLiveSync(forceFullQuotaRefresh);
    const liveFeedCount = snapshot.feeds.filter((f) => f.status === 'live').length;

    if (
      (snapshot.vacancies.length < 25 || liveFeedCount === 0) &&
      existingSnapshot &&
      Array.isArray(existingSnapshot.vacancies) &&
      existingSnapshot.vacancies.length >= 25
    ) {
      console.warn(
        `Sync returned insufficient live data (${snapshot.vacancies.length} roles, ${liveFeedCount} live feeds). Preserving previous snapshot from ${existingSnapshot.lastSyncAt}.`
      );
      activeSnapshot = existingSnapshot;
    } else {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(outFile, JSON.stringify(snapshot, null, 2), 'utf-8');
      console.log(
        `Static GitHub Pages snapshot written to ${outFile} (${snapshot.vacancies.length} vacancies, synced ${snapshot.lastSyncAt})`
      );
      activeSnapshot = snapshot;
    }
  } catch (err) {
    if (existingSnapshot && Array.isArray(existingSnapshot.vacancies) && existingSnapshot.vacancies.length >= 25) {
      console.warn(
        `Sync failed (${err instanceof Error ? err.message : String(err)}). Preserving previous snapshot from ${existingSnapshot.lastSyncAt}.`
      );
      activeSnapshot = existingSnapshot;
    } else {
      throw err;
    }
  }

  if (activeSnapshot) {
    const forecast = await runMonthlyForecastSync(activeSnapshot, false);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(forecastOutFile, JSON.stringify(forecast, null, 2), 'utf-8');
    console.log(
      `Monthly market forecast written to ${forecastOutFile} (${forecast.generatedMonth}, updated ${forecast.generatedAt})`
    );

    const history = await runDailyHistoryRollup(activeSnapshot, true);
    console.log(
      `Rolling market history written to public/data/live-history.json (${history.days.length} days retained)`
    );

    const pushRes = await pushDailyHistoryToSupabase(activeSnapshot);
    if (pushRes.ok) {
      console.log('Daily market history synced to Supabase.');
    } else if (!pushRes.skipped) {
      console.warn(`Supabase history sync warning: ${pushRes.reason}`);
    }
  }
}

main().catch((err) => {
  console.error('Failed to build static snapshot:', err);
  process.exit(1);
});

