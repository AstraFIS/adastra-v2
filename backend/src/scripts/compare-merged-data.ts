/**
 * Compares the live blend with merged_data: the same totals grouped several ways, read both
 * ways, with the time each took. Every line should say OK; any difference is listed.
 * Read only (rebuilds merged_data first only with --rebuild).
 *
 *   npm run merged:compare -w backend
 *   npm run merged:compare -w backend -- --rebuild
 */
import 'dotenv/config';
import type { PipelineStage } from 'mongoose';
import { connectDb, disconnectDb } from '../config/db.js';
import { liveAggregate, mergedAggregate, mergedDataStages, num, TOTAL_SPEND, FEE_USD } from '../services/fbStatistics.service.js';
import { mergedStatus, rebuildMergedData } from '../services/mergedData.service.js';

const SUMS = {
  rows: { $sum: 1 },
  spend: { $sum: num('spend_usd') },
  fees: { $sum: FEE_USD },
  total_spend: { $sum: TOTAL_SPEND },
  revenue: { $sum: num('revenue_usd') },
  impressions: { $sum: num('impressions') },
  link_clicks: { $sum: num('link_clicks') },
  lp_views: { $sum: num('landing_page_views') },
  first_page_views: { $sum: num('first_page_views') },
  quiz_starts: { $sum: num('questionnaire_starts') },
  leads: { $sum: num('add_to_carts') },
  purchases: { $sum: num('purchase_events') },
};

const day = { $dateToString: { format: '%Y-%m-%d', date: '$report_date', timezone: 'UTC' } };
const CHECKS: { name: string; pipeline: PipelineStage[] }[] = [
  { name: 'All time totals', pipeline: [{ $group: { _id: null, ...SUMS } }] },
  { name: 'By source (Meta / partner)', pipeline: [{ $group: { _id: { $ifNull: ['$_source', 'meta'] }, ...SUMS } }] },
  { name: 'By category (ED / GLP)', pipeline: [{ $group: { _id: '$category', ...SUMS } }] },
  { name: 'By day', pipeline: [{ $group: { _id: day, ...SUMS } }] },
  { name: 'By offer', pipeline: [{ $group: { _id: '$offer_name', ...SUMS } }] },
  { name: 'By provider + account', pipeline: [{ $group: { _id: { p: '$provider_name', a: '$account_name' }, ...SUMS } }] },
  { name: 'By ad', pipeline: [{ $group: { _id: '$ad_name', ...SUMS } }] },
  {
    name: 'This month (date-filtered)',
    pipeline: [
      {
        $match: {
          report_date: {
            $gte: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)),
            $lte: new Date(),
          },
        },
      },
      { $group: { _id: '$category', ...SUMS } },
    ],
  },
];

type Row = Record<string, unknown> & { _id: unknown };
const key = (r: Row) => JSON.stringify(r._id ?? null);
const round = (v: unknown) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const t = Date.now();
  const v = await fn();
  return [v, Date.now() - t];
}

await connectDb();
let failures = 0;
try {
  if (process.argv.includes('--rebuild')) await rebuildMergedData(mergedDataStages());
  const status = await mergedStatus();
  console.log(`merged_data: ${status.rows} rows, built ${status.built_at ?? 'never'}${status.fresh ? '' : '  (OUT OF DATE — run with --rebuild)'}\n`);
  for (const check of CHECKS) {
    const [[live, tLive], [merged, tMerged]] = await Promise.all([
      timed(() => liveAggregate<Row>(check.pipeline)),
      timed(() => mergedAggregate<Row>(check.pipeline)),
    ]);
    const a = new Map(live.map((r) => [key(r), r]));
    const b = new Map(merged.map((r) => [key(r), r]));
    const diffs: string[] = [];
    for (const k of new Set([...a.keys(), ...b.keys()])) {
      const x = a.get(k);
      const y = b.get(k);
      if (!x || !y) {
        diffs.push(`  ${k}: only in ${x ? 'live' : 'merged_data'}`);
        continue;
      }
      for (const f of Object.keys(SUMS)) {
        if (round(x[f]) !== round(y[f])) diffs.push(`  ${k} ${f}: live ${round(x[f])} vs merged ${round(y[f])}`);
      }
    }
    if (diffs.length) failures += 1;
    console.log(
      `${diffs.length ? 'DIFF' : 'OK  '}  ${check.name.padEnd(30)} ${String(live.length).padStart(5)} groups   live ${String(tLive).padStart(5)} ms   merged ${String(tMerged).padStart(5)} ms`,
    );
    diffs.slice(0, 20).forEach((d) => console.log(d));
    if (diffs.length > 20) console.log(`  … ${diffs.length - 20} more`);
  }
  console.log(failures ? `\n${failures} check(s) differ.` : '\nAll checks match.');
} finally {
  await disconnectDb();
}
process.exitCode = failures ? 1 : 0;
