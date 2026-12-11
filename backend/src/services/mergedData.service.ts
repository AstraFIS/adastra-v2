/**
 * merged_data: the Facebook export + partner events already blended into one collection.
 *
 * The live dashboard blends facebook_ad_reports + facebook_conversions + provider fees on
 * every request (see reportAggregate). With DATA_SOURCE=merged that blend is done once and
 * saved here; every request then reads this one collection, and only what can change from
 * the admin pages (ED / GLP category, access groups) is applied at read time.
 *
 * It rebuilds by itself when its source changes: rows added or removed in either collection,
 * a provider fee edited, or a group set on rows without an ad name. The rebuild runs in the
 * BACKGROUND: requests keep reading the current merged_data (nobody waits ~10 s) and switch
 * to the new one as soon as it is ready. Only the very first build, when merged_data does not
 * exist yet, is waited for. A row edited in place (same count) is not noticed: run
 * `npm run merged:build` or POST /api/ad-access/merged-data/rebuild.
 */
import { createHash } from 'node:crypto';
import mongoose, { type PipelineStage } from 'mongoose';
import { waitUntil } from '@vercel/functions';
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
  /** A rebuild is running right now (in this or another instance). */
  building: boolean;
}

interface MetaDoc {
  _id: string;
  source?: string;
  built_at?: Date;
  rows?: number;
  ms?: number;
  /** Lock: a rebuild started and is not finished; other instances leave it alone until then. */
  building_until?: Date;
  v?: number;
}

const metaColl = () => mongoose.connection.collection<MetaDoc>('app_meta');
const mergedColl = () => mongoose.connection.collection(MERGED_COLLECTION);

/** How long a started rebuild keeps others from starting one (a build takes ~10 s). */
const BUILD_LOCK_MS = 90_000;
const MEMO_MS = 5_000;

let sourceMemo: { value: string; at: number } | null = null;
let metaMemo: { value: MetaDoc | null; at: number } | null = null;
let building: Promise<void> | null = null;

/**
 * Fingerprint of what merged_data is built from: row counts, provider fees, and the
 * merged_src counter (bumped when the app edits source rows, e.g. a group on unnamed rows).
 * Saves on the Ad groups / ED-GLP pages do NOT change it: those are applied at read time.
 */
async function sourceVersion(): Promise<string> {
  if (sourceMemo && Date.now() - sourceMemo.at < MEMO_MS) return sourceMemo.value;
  const [reports, conversions, providers, src] = await Promise.all([
    FacebookAdReport.collection.estimatedDocumentCount(),
    FacebookConversion.collection.estimatedDocumentCount(),
    FacebookProvider.collection.find({}, { projection: { _id: 0, provider_name: 1, fee_pct: 1 } }).toArray(),
    metaColl().findOne({ _id: 'merged_src' }),
  ]);
  const fees = createHash('sha1')
    .update(JSON.stringify(providers.map((p) => [p.provider_name, p.fee_pct]).sort()))
    .digest('hex')
    .slice(0, 10);
  const value = `${reports}.${conversions}.${fees}.s${src?.v ?? 0}`;
  sourceMemo = { value, at: Date.now() };
  return value;
}

async function readMeta(): Promise<MetaDoc | null> {
  if (metaMemo && Date.now() - metaMemo.at < MEMO_MS) return metaMemo.value;
  const value = await metaColl().findOne({ _id: 'merged_data' });
  metaMemo = { value, at: Date.now() };
  return value;
}

/**
 * Which build of merged_data requests are reading now. Part of the response-cache key in
 * merged mode, so answers computed from the previous build are not served after a rebuild.
 */
export async function mergedBuildTag(): Promise<string> {
  const meta = await readMeta();
  return meta?.built_at ? String(meta.built_at.getTime()) : 'none';
}

/** (Re)builds merged_data from the blend stages; replaces the collection in one step ($out). */
export async function rebuildMergedData(stages: PipelineStage[], version?: string): Promise<MergedStatus> {
  const source = version ?? (await sourceVersion());
  const started = Date.now();
  try {
    await FacebookAdReport.aggregate([...stages, { $out: MERGED_COLLECTION }]).option({ allowDiskUse: true });
    // $out keeps the indexes of the collection it replaces, so after the first build this is instant
    await mergedColl().createIndexes([
      { key: { report_date: 1 }, name: 'report_date' },
      { key: { ad_name: 1, report_date: 1 }, name: 'ad_date' },
      { key: { offer_name: 1 }, name: 'offer' },
      { key: { provider_name: 1, account_name: 1 }, name: 'provider_account' },
      { key: { _source: 1 }, name: 'source' },
    ]);
    const rows = await mergedColl().estimatedDocumentCount();
    const ms = Date.now() - started;
    const builtAt = new Date();
    await metaColl().updateOne(
      { _id: 'merged_data' },
      { $set: { source, built_at: builtAt, rows, ms }, $unset: { building_until: '' } },
      { upsert: true },
    );
    metaMemo = null;
    console.log(`[merged_data] built ${rows} rows in ${ms} ms`);
    return { collection: MERGED_COLLECTION, rows, built_at: builtAt.toISOString(), build_ms: ms, fresh: true, building: false };
  } catch (err) {
    // free the lock so the next request can try again
    await metaColl()
      .updateOne({ _id: 'merged_data' }, { $unset: { building_until: '' } })
      .catch(() => undefined);
    metaMemo = null;
    throw err;
  }
}

/** Takes the rebuild lock if nobody else holds it (across serverless instances). */
async function takeBuildLock(): Promise<boolean> {
  const now = new Date();
  try {
    const r = await metaColl().updateOne(
      { _id: 'merged_data', $or: [{ building_until: { $exists: false } }, { building_until: { $lt: now } }] },
      { $set: { building_until: new Date(now.getTime() + BUILD_LOCK_MS) } },
      { upsert: true },
    );
    return r.modifiedCount + r.upsertedCount > 0;
  } catch (err) {
    // upsert raced with another instance's: it holds the lock
    if ((err as { code?: number }).code === 11000) return false;
    throw err;
  }
}

function startRebuild(stages: () => PipelineStage[], version: string): Promise<void> {
  building ??= (async () => {
    try {
      if (await takeBuildLock()) await rebuildMergedData(stages(), version);
    } catch (err) {
      console.warn('[merged_data] rebuild failed:', err instanceof Error ? err.message : err);
    } finally {
      building = null;
      sourceMemo = null;
    }
  })();
  return building;
}

/**
 * Makes sure there is a merged_data to read. When it is out of date a rebuild starts in the
 * background (kept alive on Vercel with waitUntil) and this returns at once; requests read the
 * current build until the new one replaces it. Only a missing merged_data is built in-line.
 */
export async function ensureMergedData(stages: () => PipelineStage[]): Promise<void> {
  const [version, meta] = await Promise.all([sourceVersion(), readMeta()]);
  if (meta?.source === version) return;
  const job = startRebuild(stages, version);
  if (!meta?.built_at) {
    await job; // nothing to read yet
    if (!(await readMeta())?.built_at) {
      // another instance holds the lock and is building: wait for it (bounded)
      for (let i = 0; i < 30 && !(await metaColl().findOne({ _id: 'merged_data', built_at: { $exists: true } })); i += 1) {
        await new Promise((r) => setTimeout(r, 1000));
      }
      metaMemo = null;
    }
    return;
  }
  waitUntil(job);
}

export async function mergedStatus(): Promise<MergedStatus> {
  metaMemo = null;
  const [version, meta] = await Promise.all([sourceVersion(), readMeta()]);
  return {
    collection: MERGED_COLLECTION,
    rows: meta?.rows ?? 0,
    built_at: meta?.built_at ? meta.built_at.toISOString() : null,
    build_ms: meta?.ms ?? null,
    fresh: meta?.source === version,
    building: Boolean(meta?.building_until && meta.building_until > new Date()),
  };
}

/** Call after the app changes source rows in place (count unchanged), so merged_data follows. */
export async function bumpMergedSource(): Promise<void> {
  await metaColl().updateOne({ _id: 'merged_src' }, { $inc: { v: 1 } }, { upsert: true });
  sourceMemo = null;
}

/** Forget the memos, so the next request checks again (after a save in this instance). */
export function resetMergedMemo(): void {
  sourceMemo = null;
  metaMemo = null;
}
