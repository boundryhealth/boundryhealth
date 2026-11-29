import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { runLiveSync } from '../server/dataSync.ts';

async function main() {
  const outDir = path.resolve(process.cwd(), 'public', 'data');
  const outFile = path.join(outDir, 'live-snapshot.json');

  const hasExistingSnapshot = fs.existsSync(outFile);
  const existingSnapshot = hasExistingSnapshot
    ? (JSON.parse(fs.readFileSync(outFile, 'utf-8')) as {
        lastSyncAt?: string;
        vacancies?: unknown[];
      })
    : null;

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
      return;
    }

    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(snapshot, null, 2), 'utf-8');
    console.log(
      `Static GitHub Pages snapshot written to ${outFile} (${snapshot.vacancies.length} vacancies, synced ${snapshot.lastSyncAt})`
    );
  } catch (err) {
    if (existingSnapshot && Array.isArray(existingSnapshot.vacancies) && existingSnapshot.vacancies.length >= 25) {
      console.warn(
        `Sync failed (${err instanceof Error ? err.message : String(err)}). Preserving previous snapshot from ${existingSnapshot.lastSyncAt}.`
      );
      return;
    }
    throw err;
  }
}

main().catch((err) => {
  console.error('Failed to build static snapshot:', err);
  process.exit(1);
});
