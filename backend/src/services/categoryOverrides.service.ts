import { AdCategoryChoice, type CategorySource } from '../models/adCategory.model.js';
import { dataVersion } from './reportCache.service.js';

/** ED / GLP chosen by hand for one source's rows, as name lists for the aggregation. */
export interface SourceOverrides {
  edAds: string[];
  glpAds: string[];
  edOffers: string[];
  glpOffers: string[];
}

/** Choices for Meta rows and for partner rows (each applies only to its own rows). */
export type CategoryOverrides = Record<CategorySource, SourceOverrides>;

const empty = (): SourceOverrides => ({ edAds: [], glpAds: [], edOffers: [], glpOffers: [] });
export const NO_OVERRIDES: CategoryOverrides = { meta: empty(), partner: empty() };

let memo: { version: string; value: CategoryOverrides } | null = null;

/**
 * The saved choices, re-read whenever the data version changes (every Ad groups save bumps
 * it), so every serverless instance picks up a change on its next request.
 */
export async function loadCategoryOverrides(): Promise<CategoryOverrides> {
  const version = await dataVersion();
  if (memo && memo.version === version) return memo.value;
  const rows = await AdCategoryChoice.find({}, { source: 1, kind: 1, name: 1, category: 1, _id: 0 }).lean();
  const value: CategoryOverrides = { meta: empty(), partner: empty() };
  for (const r of rows) {
    const key = `${r.category === 'ED' ? 'ed' : 'glp'}${r.kind === 'ad' ? 'Ads' : 'Offers'}` as keyof SourceOverrides;
    // a row without a source (none are written that way) would count for both
    for (const src of r.source ? [r.source] : (['meta', 'partner'] as const)) value[src][key].push(r.name);
  }
  memo = { version, value };
  return value;
}

/** Forget the memo (after a save in this instance). */
export function resetCategoryOverrides(): void {
  memo = null;
}
