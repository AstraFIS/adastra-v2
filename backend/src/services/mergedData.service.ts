/**
 * merged_data: the Facebook export + partner events already blended into one collection.
 *
 * The live dashboard blends facebook_ad_reports + facebook_conversions + provider fees on
 * every request (see reportAggregate). With DATA_SOURCE=merged that blend is done once and
 * saved here; every request then reads this one collection, and only the ED / GLP category
 * (which follows the Ad groups page live) is added at read time.
 *
 * It rebuilds by itself when the source changes: rows added or removed in either collection,
 * a provider fee edited, or a save on the Ad groups pages. A row edited in place (same count)
 * is not noticed: run `npm run merged:build` or POST /api/ad-access/merged-data/rebuild.
 */
import { createHash } from 'node:crypto';
import mongoose, { type PipelineStage } from 'mongoose';
import { FacebookAdReport } from '../models/facebookAdReport.model.js';
import { FacebookConversion } from '../models/facebookConversion.model.js';
import { FacebookProvider } from '../models/facebookProvider.model.js';

export const MERGED_COLLECTION = 'merged_data';

export interface MergedStatus {
  collection: string;
  rows: number;
  built_at: string | null;
  build_ms: number | null;
  /** The source it was built from matches the data now. */
  fresh: boolean;
}

interface MetaDoc {
  _id: string;
  source?: string;
  built_at?: Date;
  rows?: number;
  ms?: number;
}

const metaColl = () => mongoose.connection.collection<MetaDoc>('app_meta');
const mergedColl = () => mongoose.connection.collection(MERGED_COLLECTION);

const SOURCE_MEMO_MS = 5_000;
let sourceMemo: { value: string; at: number } | null = null;
let freshFor: string | null = null;
let building: Promise<void> | null = null;

/** Fingerprint of what merged_data is built from (row counts, provider fees, Ad groups saves). */
async function sourceVersion(): Promise<string> {
  if (sourceMemo && Date.now() - sourceMemo.at < SOURCE_MEMO_MS) return sourceMemo.value;
  const [reports, conversions, providers, cache] = await Promise.all([
    FacebookAdReport.collection.estimatedDocumentCount(),
    FacebookConversion.collection.estimatedDocumentCount(),
    FacebookProvider.collection.find({}, { projection: { _id: 0, provider_name: 1, fee_pct: 1 } }).toArray(),
    metaColl().findOne({ _id: 'fb_cache' }),
  ]);
  const fees = createHash('sha1')
    .update(JSON.stringify(providers.map((p) => [p.provider_name, p.fee_pct]).sort()))
    .digest('hex')
    .slice(0, 10);
  const value = `${reports}.${conversions}.${fees}.${(cache as { v?: number } | null)?.v ?? 0}`;
  sourceMemo = { value, at: Date.now() };
  return value;
}

/** (Re)builds merged_data from the blend stages; replaces the collection in one step ($out). */
export async function rebuildMergedData(stages: PipelineStage[], version?: string): Promise<MergedStatus> {
  const source = version ?? (await sourceVersion());
  const started = Date.now();
  await FacebookAdReport.aggregate([...stages, { $out: MERGED_COLLECTION }]).option({ allowDiskUse: true });
  await mergedColl().createIndexes([
    { key: { report_date: 1 }, name: 'report_date' },
    { key: { ad_name: 1, report_date: 1 }, name: 'ad_date' },
    { key: { offer_name: 1 }, name: 'offer' },
    { key: { provider_name: 1, account_name: 1 }, name: 'provider_account' },
    { key: { _source: 1 }, name: 'source' },
  ]);
  const rows = await mergedColl().estimatedDocumentCount();
  const ms = Date.now() - started;
  await metaColl().updateOne(
    { _id: 'merged_data' },
    { $set: { source, built_at: new Date(), rows, ms } },
    { upsert: true },
  );
  freshFor = source;
  console.log(`[merged_data] built ${rows} rows in ${ms} ms`);
  return { collection: MERGED_COLLECTION, rows, built_at: new Date().toISOString(), build_ms: ms, fresh: true };
}

/** Makes sure merged_data matches the source data, rebuilding it first when not (one build at a time). */
export async function ensureMergedData(stages: () => PipelineStage[]): Promise<void> {
  const version = await sourceVersion();
  if (freshFor === version) return;
  const meta = await metaColl().findOne({ _id: 'merged_data' });
  if (meta?.source === version) {
    freshFor = version;
    return;
  }
  building ??= rebuildMergedData(stages(), version)
    .then(() => undefined)
    .finally(() => {
      building = null;
    });
  await building;
}

export async function mergedStatus(): Promise<MergedStatus> {
  const [version, meta] = await Promise.all([sourceVersion(), metaColl().findOne({ _id: 'merged_data' })]);
  return {
    collection: MERGED_COLLECTION,
    rows: meta?.rows ?? 0,
    built_at: meta?.built_at ? meta.built_at.toISOString() : null,
    build_ms: meta?.ms ?? null,
    fresh: meta?.source === version,
  };
}

/** Forget the memo, so the next request checks the source again (after a save in this instance). */
export function resetMergedMemo(): void {
  sourceMemo = null;
  freshFor = null;
}
