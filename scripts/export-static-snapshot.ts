import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { runLiveSync, type SyncedMarketSnapshot } from '../server/dataSync.ts';
import { runMonthlyForecastSync } from '../server/forecastEngine.ts';
import { pushDailyHistoryToSupabase, runDailyHistoryRollup } from '../server/historyEngine.ts';

async function main() {
  const outDir = path.resolve(process.cwd(), 'public', 'data');
  const outFile = path.join(outDir, 'live-snapshot.json');
  const forecastOutFile = path.join(outDir, 'live-forecast.json');

  const hasExistingSnapshot = fs.existsSync(outFile);
  const existingSnapshot = hasExistingSnapshot
    ? (JSON.parse(fs.readFileSync(outFile, 'utf-8')) as SyncedMarketSnapshot)
    : null;

  let activeSnapshot: SyncedMarketSnapshot | null = null;

  try {
    const snapshot = await runLiveSync(true);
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

