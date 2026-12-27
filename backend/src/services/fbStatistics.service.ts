import type { PipelineStage } from 'mongoose';
import { FacebookAdReport } from '../models/facebookAdReport.model.js';
import { FacebookConversion } from '../models/facebookConversion.model.js';
import { FacebookProvider } from '../models/facebookProvider.model.js';
import type { DateRangeKey } from '../types/facebook.js';
import { dayExpr } from '../utils/bingDate.js';
import { DATE_RANGE_OPTIONS, isoDay, resolveRange } from '../utils/dateRange.js';
import { type CategoryOverrides, loadCategoryOverrides, NO_OVERRIDES } from './categoryOverrides.service.js';
import { ensureMergedData } from './mergedData.service.js';
import { MergedData } from '../models/mergedData.model.js';
import { env } from '../config/env.js';

export interface FbStatisticsQuery {
  range: DateRangeKey;
  /** Explicit bounds (YYYY-MM-DD) take precedence over `range`. */
  from?: string | undefined;
  to?: string | undefined;
  /** One ad name, or several (any of them). */
  ad?: string | string[] | undefined;
  /** One offer, or several (any of them). */
  offer?: string | string[] | undefined;
  /** "ED" / "GLP" / "Other" — one or several (see categoryExpr). */
  category?: string | string[] | undefined;
  /** Ad platform provider(s) (see reportBaseMatch / providerScope). */
  provider?: string | string[] | undefined;
  /**
   * Single ad accounts within a provider, as "Provider||Account" (see ACCOUNT_SEP); the account
   * part is NO_ACCOUNT for that provider's rows without an account_name. "Provider||Account||ID"
   * narrows it to the rows of one Meta ad account ID (account_id). Combined with `provider` as
   * "any of": a whole provider, or just some of its accounts / account IDs.
   */
  account?: string | string[] | undefined;
  /** Ad names that ever spent under `provider` / `account` (set by providerScope); their partner events count for it. */
  providerAds?: string[] | undefined;
  /** Ad names the caller may see (from facebookScope); null / undefined means every ad. */
  allowedAds?: string[] | null | undefined;
  /**
   * Groups the caller may see (from facebookScope). Rows with their own `access_group`
   * are matched by it; rows without one by `allowedAds`. Only used when allowedAds is set.
   */
  allowedGroups?: string[] | null | undefined;
}

export interface FbStatistics {
  total_revenue: number; // Σ revenue_usd
  total_amount_spend: number; // Σ total_spend_usd (spend grossed up by provider fees)
  net_profit: number; // total_revenue − total_amount_spend
  landing_page_views: number; // Σ landing_page_views
  link_clicks: number; // Σ link_clicks
  cpc: number | null; // total_amount_spend ÷ Σ link_clicks (incl. provider fees), null without clicks
  ctr: number | null; // Σ link_clicks ÷ Σ impressions × 100, null without impressions
  leads: number; // Σ add_to_carts (partner "Add to Cart" events)
  cpl: number | null; // total_amount_spend ÷ leads (cost per lead, incl. provider fees)
  cpm: number | null; // total_amount_spend ÷ Σ impressions × 1000 (incl. provider fees)
  purchases: number; // Σ purchase_events
  cr: number | null; // purchases ÷ link_clicks × 100 (click → purchase conversion rate)
  cac: number | null; // total_amount_spend ÷ purchases (incl. provider fees)
}

/** "Ad platform provider fees" card: one provider's spend and fee over the selection. */
export interface ProviderFeeStat {
  provider_name: string;
  fee_pct: number | null; // the provider table's fee %, else the rate actually applied; null without either
  amount_spent: number; // Σ spend_usd (before fee)
  provider_fee: number; // Σ provider_fee_usd
  total_with_fee: number; // Σ total_spend_usd
  share_pct: number; // amount_spent ÷ all providers' amount_spent × 100
  is_default: boolean; // marked default in the provider table (informational)
  no_provider?: boolean; // the line for spend that has no provider (no fee)
  rows: number;
  revenue: number; // partner revenue matched to this provider's accounts (see accountStats)
  gross_profit: number; // revenue − amount_spent (before fee), as in the daily trend chart
}

/** One Meta ad account (provider + account name + account ID) over the selection. */
export interface AccountStat {
  provider_name: string;
  account_name: string; // "(no account)" when the rows have none; a trailing " - <id>" is dropped
  account_id: string | null;
  from: string | null; // first / last day with spend in the selection
  to: string | null;
  amount_spent: number; // before fee
  provider_fee: number;
  revenue: number;
  gross_profit: number; // revenue − amount_spent
}

/** One product line's money for the selection (see categoryExpr). */
export interface CategoryProfit {
  category: (typeof CATEGORIES)[number];
  total_revenue: number;
  total_amount_spend: number; // incl. provider fees
  provider_fees: number;
  net_profit: number;
  roas: number | null; // net_profit ÷ total_amount_spend, null without spend
}

export interface FbStatisticsResult {
  range: { key: DateRangeKey; label: string; from: string | null; to: string | null };
  filters: { ad: string | null; offer: string | null };
  statistics: FbStatistics;
  /** Every provider seen in the whole collection, with its totals for this selection (zeros if none). */
  providers: ProviderFeeStat[];
  /** The Profit card split by product line (ED, GLP, then Other if any), same selection. */
  by_category: CategoryProfit[];
  /** Spend, fee, revenue and gross profit per Meta ad account ID (Ad Platform Providers card). */
  accounts: AccountStat[];
  /** Partner revenue that no account could take: no ad name, or the ad had no spend that day. */
  unmatched_revenue: number;
  meta: { rows: number; ads: number; impressions: number; spend_before_fees: number; provider_fees: number };
}

/** Loose match object: filters may hold `$in` with mixed string/number values (see textMatch). */
export type ReportFilter = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Money expressions. Fees and totals are computed from the base numbers inside
// the pipeline rather than summed from the stored derived columns, so results
// are right even for rows imported with a ×100 fee percentage (753 = 7.53 %)
// or with derived columns stored as text. Mirrors deriveFields() in the model.
// ---------------------------------------------------------------------------

/** A numeric field read defensively: text / missing / null → 0. */
export const num = (field: string) => ({ $convert: { input: `$${field}`, to: 'double', onError: 0, onNull: 0 } });

/** provider_fee_pct as a real percentage: 7.53 stays 7.53, 753 becomes 7.53. */
export const FEE_PCT = {
  $let: {
    vars: { p: num('provider_fee_pct') },
    in: { $cond: [{ $gt: ['$$p', 100] }, { $divide: [{ $round: ['$$p', 0] }, 100] }, { $max: ['$$p', 0] }] },
  },
};
/** Fee in USD for the row, rounded to cents like the model does. */
export const FEE_USD = { $round: [{ $divide: [{ $multiply: [num('spend_usd'), FEE_PCT] }, 100] }, 2] };
/** Spend grossed up by the provider fee. */
export const TOTAL_SPEND = { $add: [num('spend_usd'), FEE_USD] };

/**
 * report_date as a real Date. Imports store it either as a Date or as sheet
 * text "DD/MM/YYYY" ("05/08/2026" = 5 Aug 2026); ISO text ("2026-08-05") is
 * accepted too. Anything unreadable becomes null and is excluded by dateMatch.
 */
export const REPORT_DATE = {
  $switch: {
    branches: [
      { case: { $eq: [{ $type: '$report_date' }, 'date'] }, then: '$report_date' },
      {
        case: { $eq: [{ $type: '$report_date' }, 'string'] },
        then: {
          $dateFromString: {
            dateString: { $trim: { input: '$report_date' } },
            format: '%d/%m/%Y',
            timezone: 'UTC',
            onError: {
              $dateFromString: { dateString: { $trim: { input: '$report_date' } }, timezone: 'UTC', onError: null },
            },
          },
        },
      },
    ],
    default: null,
  },
};

/** The row's provider: `provider_name`, or the sheet's `Provider` column when imported as-is. */
export const PROVIDER_NAME = { $ifNull: ['$provider_name', '$Provider', null] };

/**
 * facebook_ad_reports funnel column → the partner event stages that count toward it.
 * Besides the standard stage names, the spellings some imports stored are accepted
 * ("base", "start_quiz", "lead", …), so such rows are never silently left out.
 */
const STAGE_COLUMN: Record<string, string[]> = {
  presell_visits: ['presell_visit'],
  first_page_views: ['first_page_view', 'base'],
  questionnaire_starts: ['questionnaire_start', 'start_quiz'],
  questionnaire_completed: ['questionnaire_completed', 'lead', 'quiz_completion', 'quiz_completed'],
  add_to_carts: ['add_to_cart'],
};
const PURCHASE_STAGES = ['purchase'];
const countIf = (stages: string[]) => ({
  $cond: [{ $in: [{ $toLower: { $ifNull: ['$event_stage', ''] } }, stages] }, num('event_count'), 0],
});

/**
 * facebook_conversions (partner events) reshaped as report rows: no spend or delivery,
 * just the funnel counts and revenue on that day and ad. Unioned into every report
 * aggregation, so totals, charts and tables add Facebook spend and partner results
 * together — the live blend, joined on day + ad name.
 */
const PARTNER_ROWS: PipelineStage[] = [
  {
    $project: {
      _source: { $literal: 'partner' },
      report_date: dayExpr('event_date'),
      ad_name: 1,
      offer_name: 1,
      sub_id: 1,
      access_group: 1,
      age: { $literal: 'unknown' },
      gender: { $literal: 'unknown' },
      region: 1,
      device: 1,
      provider_fee_pct: { $literal: 0 },
      spend_usd: { $literal: 0 },
      impressions: { $literal: 0 },
      clicks_all: { $literal: 0 },
      link_clicks: { $literal: 0 },
      landing_page_views: { $literal: 0 },
      ...Object.fromEntries(Object.entries(STAGE_COLUMN).map(([column, stages]) => [column, countIf(stages)])),
      purchase_events: countIf(PURCHASE_STAGES),
      conversions: countIf(PURCHASE_STAGES), // verified purchases drive CAC
      revenue_usd: { $ifNull: ['$revenue_usd', 0] },
    },
  },
];

/** How rows without an ad name are shown and filtered. */
export const NO_AD_NAME = '(no ad name)';
const MISSING_AD_NAMES = ['', '<NA>', 'nan', 'NaN', 'None', 'null', 'undefined'];
/** Unfilled Facebook URL macro, e.g. "{{ad.name}}" — the real ad name never reached the partner. */
const AD_NAME_PLACEHOLDER = '\\{\\{[^}]*\\}\\}';
const IS_MISSING_AD_NAME = {
  $or: [
    { $in: [{ $trim: { input: { $toString: { $ifNull: ['$ad_name', ''] } } } }, MISSING_AD_NAMES] },
    { $regexMatch: { input: { $toString: { $ifNull: ['$ad_name', ''] } }, regex: AD_NAME_PLACEHOLDER } },
  ],
};

/**
 * Product category of a row, from its names (used when no ED / GLP was chosen on the Ad
 * groups page): the offer name decides first ("GLP" in any case → GLP, else "ED" in
 * capitals → ED — capitals only, so "Meds" is not ED), then the ad name by the same rule.
 * TrimRX (a GLP-1 weight-loss brand) is GLP, as on the Insights page; anything else is "Other".
 */
const nameText = (field: string) => ({ $toString: { $ifNull: [field, ''] } });
const has = (field: string, regex: string, options = '') => ({ $regexMatch: { input: nameText(field), regex, options } });
export const AUTO_CATEGORY = {
  $switch: {
    branches: [
      { case: has('$offer_name', 'glp|trimrx', 'i'), then: 'GLP' },
      { case: has('$offer_name', 'ED'), then: 'ED' },
      { case: has('$ad_name', 'glp|trimrx', 'i'), then: 'GLP' },
      { case: has('$ad_name', 'ED'), then: 'ED' },
    ],
    default: 'Other',
  },
};

/**
 * The category every endpoint filters on: an ED / GLP chosen on the Ad groups page for the
 * ad, else for its offer — Meta rows and partner rows each by their own choices — else
 * AUTO_CATEGORY.
 */
export function categoryExpr(o: CategoryOverrides = NO_OVERRIDES) {
  const ad = nameText('$ad_name');
  const offer = nameText('$offer_name');
  const isPartner = { $eq: ['$_source', 'partner'] };
  const branches = (['meta', 'partner'] as const).flatMap((src) => {
    const own = src === 'partner' ? isPartner : { $not: [isPartner] };
    const v = o[src];
    return (
      [
        [ad, v.edAds, 'ED'],
        [ad, v.glpAds, 'GLP'],
        [offer, v.edOffers, 'ED'],
        [offer, v.glpOffers, 'GLP'],
      ] as const
    )
      .filter(([, list]) => list.length > 0)
      .map(([input, list, then]) => ({ case: { $and: [own, { $in: [input, list] }] }, then }));
  });
  return branches.length ? { $switch: { branches, default: AUTO_CATEGORY } } : AUTO_CATEGORY;
}
export const CATEGORIES = ['ED', 'GLP', 'Other'] as const;

/** First element of an array field, or null. */
const first = (field: string) => ({ $arrayElemAt: [field, 0] });

/** Provider fee % from facebook_providers; rows without a provider keep their spend with no fee. */
const PROVIDER_FEE_STAGES: PipelineStage[] = [
  { $lookup: { from: 'facebook_providers', localField: 'provider_name', foreignField: 'provider_name', as: '_provider' } },
  { $addFields: { _hasProvider: { $gt: [{ $strLenCP: { $ifNull: [{ $toString: '$provider_name' }, ''] } }, 0] } } },
  {
    $addFields: {
      // rows without a provider still count as spend, with no provider fee
      provider_name: { $cond: ['$_hasProvider', '$provider_name', null] },
      provider_fee_pct: { $cond: ['$_hasProvider', { $ifNull: [first('$_provider.fee_pct'), '$provider_fee_pct'] }, 0] },
    },
  },
  { $project: { _provider: 0, _hasProvider: 0 } },
];

/**
 * Report rows as every endpoint sees them:
 *  1. facebook_ad_reports (the Facebook Ads export) with report_date normalised to a Date
 *     (stored as a Date or as "DD/MM/YYYY" text) and the provider fee % taken from
 *     facebook_providers — rows without a provider count as spend with no fee;
 *  2. plus facebook_conversions (partner events: funnel + revenue, see PARTNER_ROWS),
 *     joined to the Facebook rows on day + ad name by the grouping of each endpoint.
 */
export const BLENDED_REPORT_ROWS: PipelineStage[] = blendStages(undefined, NO_OVERRIDES);

/** The blended rows without the ED / GLP category (what merged_data stores). */
function rowStages(pre?: { reports: PipelineStage.Match; conversions: PipelineStage.Match }): PipelineStage[] {
  return [
    ...(pre ? [pre.reports] : []),
    { $addFields: { report_date: REPORT_DATE, provider_name: PROVIDER_NAME } },
    ...PROVIDER_FEE_STAGES,
    { $unionWith: { coll: 'facebook_conversions', pipeline: [...(pre ? [pre.conversions] : []), ...PARTNER_ROWS] as never } },
    // one spelling for "no ad name": empty, missing, "<NA>" / "nan" left by a spreadsheet, or a
    // tracking placeholder the ad link never filled in ("{{ad.name}}", "{{ad.id}}_{{ad.name}}") —
    // so those rows show under "Rows without an ad name" on the Ad groups page and get a group per day
    { $addFields: { ad_name: { $cond: [IS_MISSING_AD_NAME, NO_AD_NAME, '$ad_name'] } } },
  ];
}

/** The pipeline that builds merged_data (every row, no category). */
export const mergedDataStages = (): PipelineStage[] => rowStages();

/** The blend, optionally reading only some days of each collection (see datePrefilter). */
function blendStages(
  pre: { reports: PipelineStage.Match; conversions: PipelineStage.Match } | undefined,
  overrides: CategoryOverrides,
): PipelineStage[] {
  return [...rowStages(pre), { $addFields: { category: categoryExpr(overrides) } }];
}

/**
 * Aggregate over the blended report rows (facebook_ad_reports + partner events, provider
 * fees from the provider table). Use this instead of a model's own aggregate().
 * A leading date-range $match is also applied to each collection before the blend.
 *
 * With DATA_SOURCE=merged the rows come from merged_data (the same blend, saved once; see
 * mergedData.service) and only the category is added here.
 */
export async function reportAggregate<T>(pipeline: PipelineStage[]): Promise<T[]> {
  const overrides = await loadCategoryOverrides();
  if (env.dataSource === 'merged') {
    await ensureMergedData(mergedDataStages);
    // MongoDB moves a leading $match that doesn't use `category` ahead of this stage, so the
    // date / ad indexes on merged_data still apply
    return MergedData.aggregate<T>([{ $addFields: { category: categoryExpr(overrides) } }, ...pipeline]);
  }
  const pre = datePrefilter(pipeline) ?? undefined;
  return FacebookAdReport.aggregate<T>([...blendStages(pre, overrides), ...pipeline]);
}

/** Always the live blend (DATA_SOURCE ignored): for comparing against merged_data. */
export async function liveAggregate<T>(pipeline: PipelineStage[]): Promise<T[]> {
  const overrides = await loadCategoryOverrides();
  const pre = datePrefilter(pipeline) ?? undefined;
  return FacebookAdReport.aggregate<T>([...blendStages(pre, overrides), ...pipeline]);
}

/** Always merged_data as it is now (no rebuild check): for comparing against the live blend. */
export async function mergedAggregate<T>(pipeline: PipelineStage[]): Promise<T[]> {
  const overrides = await loadCategoryOverrides();
  return MergedData.aggregate<T>([{ $addFields: { category: categoryExpr(overrides) } }, ...pipeline]);
}

/**
 * When a pipeline starts with a date-range $match (dateMatch), filter each collection by
 * that range before the blend, so MongoDB reads only those days through the date index.
 * Rows whose day is still stored as text pass through and are filtered after the blend as
 * before, so the result is always the same; see ensureDatesNormalized in reportCache.service.
 */
function datePrefilter(pipeline: PipelineStage[]): { reports: PipelineStage.Match; conversions: PipelineStage.Match } | null {
  const first = pipeline[0] as { $match?: Record<string, unknown> } | undefined;
  const rd = first?.$match?.report_date as { $gte?: unknown; $lte?: unknown } | undefined;
  if (!rd || typeof rd !== 'object') return null;
  const range: Record<string, Date> = {};
  if (rd.$gte instanceof Date) range.$gte = rd.$gte;
  if (rd.$lte instanceof Date) range.$lte = rd.$lte;
  if (!range.$gte && !range.$lte) return null;
  const on = (field: string): PipelineStage.Match => ({
    $match: { $or: [{ [field]: range }, { [field]: { $type: 'string' } }] },
  });
  return { reports: on('report_date'), conversions: on('event_date') };
}

/**
 * Newest report_date matching a filter. Uses the aggregation pipeline rather
 * than findOne because Mongoose casts query values to the schema type, which
 * would turn `{ $in: ['3.1', 3.1] }` into two strings and miss rows imported
 * with a numeric ad_name. Pipelines are not cast.
 */
export async function latestReportDate(match: ReportFilter): Promise<Date | null> {
  if (Object.keys(match).length === 0) return latestOverall();
  const [row] = await reportAggregate<{ report_date: Date }>([
    { $match: { ...match, report_date: { $type: 'date' } } },
    { $sort: { report_date: -1 } },
    { $limit: 1 },
    { $project: { _id: 0, report_date: 1 } },
  ]);
  return row?.report_date ?? null;
}

let latestMemo: { at: number; value: Date | null } | null = null;

/**
 * Newest day in either collection. With every day stored as a Date this is two indexed
 * look-ups instead of a pass over all rows; if any day is still text it falls back to that pass.
 */
async function latestOverall(): Promise<Date | null> {
  if (latestMemo && Date.now() - latestMemo.at < 30_000) return latestMemo.value;
  const reports = FacebookAdReport.collection;
  const conversions = FacebookConversion.collection;
  const [textReport, textConversion] = await Promise.all([
    reports.findOne({ report_date: { $type: 'string' } }, { projection: { _id: 1 } }),
    conversions.findOne({ event_date: { $type: 'string' } }, { projection: { _id: 1 } }),
  ]);
  let value: Date | null;
  if (textReport || textConversion) {
    const [row] = await reportAggregate<{ report_date: Date }>([
      { $match: { report_date: { $type: 'date' } } },
      { $sort: { report_date: -1 } },
      { $limit: 1 },
      { $project: { _id: 0, report_date: 1 } },
    ]);
    value = row?.report_date ?? null;
  } else {
    const [a, b] = await Promise.all([
      reports.find({ report_date: { $type: 'date' } }, { projection: { report_date: 1 } }).sort({ report_date: -1 }).limit(1).next(),
      conversions.find({ event_date: { $type: 'date' } }, { projection: { event_date: 1 } }).sort({ event_date: -1 }).limit(1).next(),
    ]);
    const days = [a?.report_date, b?.event_date].filter((d): d is Date => d instanceof Date);
    value = days.length ? new Date(Math.max(...days.map((d) => d.getTime()))) : null;
  }
  latestMemo = { at: Date.now(), value };
  return value;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const toDate = (iso: string, endOfDay = false) => new Date(`${iso}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`);

const EMPTY: FbStatistics = {
  total_revenue: 0,
  total_amount_spend: 0,
  net_profit: 0,
  landing_page_views: 0,
  link_clicks: 0,
  cpc: null,
  ctr: null,
  leads: 0,
  cpl: null,
  cpm: null,
  purchases: 0,
  cr: null,
  cac: null,
};

export type ReportBounds = { from: string; to: string } | null;

/**
 * Match a text field against a query value. Rows imported outside Mongoose may
 * hold a number where we expect text (an ad literally named 3.1), so a numeric-
 * looking value matches both representations.
 */
export function textMatch(value: string): unknown {
  const values = textValues(value);
  return values.length > 1 ? { $in: values } : value;
}

/** The stored representations a text value may have: itself, plus the number when it looks like one. */
export function textValues(value: string): (string | number)[] {
  const asNumber = Number(value);
  return value.trim() !== '' && Number.isFinite(asNumber) ? [value, asNumber] : [value];
}

const asList = (value: string | string[]) => (Array.isArray(value) ? value : [value]);

/** Match one value or any of several (each also as a number when it looks like one). */
function anyOf(value: string | string[]): unknown {
  const list = asList(value);
  return list.length === 1 ? textMatch(list[0]!) : { $in: list.flatMap(textValues) };
}

/** How a single / multiple filter is echoed back in `filters` (display text, null = all). */
export function filterLabel(value: string | string[] | undefined): string | null {
  if (!value || (Array.isArray(value) && value.length === 0)) return null;
  return Array.isArray(value) ? value.join(', ') : value;
}

/** Mongo match for the ad / offer / access part of a query. */
export function reportBaseMatch(
  query: Pick<FbStatisticsQuery, 'ad' | 'offer' | 'category' | 'provider' | 'account' | 'providerAds' | 'allowedAds' | 'allowedGroups'>,
): ReportFilter {
  const baseMatch: ReportFilter = {};
  if (query.ad) baseMatch.ad_name = anyOf(query.ad);
  if (query.allowedAds) {
    // a row's own access_group (set by hand) wins; otherwise its ad name must be in the caller's groups
    baseMatch.$or = [
      { access_group: { $in: query.allowedGroups ?? [] } },
      { access_group: { $in: [null, ''] }, ad_name: { $in: query.allowedAds.flatMap(textValues) } },
    ];
  }
  if (query.offer) baseMatch.offer_name = anyOf(query.offer);
  if (query.category) baseMatch.category = { $in: asList(query.category) };
  const rowsOf = providerRows(query.provider, query.account);
  if (rowsOf) {
    // Facebook rows carry their provider (and account); partner events don't, so they count for a
    // provider / account through their ad name (the ads that spent under it)
    baseMatch.$and = [
      {
        $or: [...rowsOf, { provider_name: null, ad_name: { $in: (query.providerAds ?? []).flatMap(textValues) } }],
      },
    ];
  }
  return baseMatch;
}

/** "Provider||Account[||ID]" in the `account` filter; NO_ACCOUNT stands for a provider's rows without an account. */
export const ACCOUNT_SEP = '||';
export const NO_ACCOUNT = '(no account)';

/** Facebook-row conditions for the provider / account filter (null = no such filter). */
function providerRows(provider: string | string[] | undefined, account: string | string[] | undefined) {
  const whole = provider ? asList(provider) : [];
  const parts = (account ? asList(account) : [])
    .map((a) => {
      const [p, acc, id] = a.split(ACCOUNT_SEP);
      return p && acc !== undefined ? { p, a: acc, id: id || undefined } : null;
    })
    .filter((x): x is { p: string; a: string; id: string | undefined } => x !== null && !whole.includes(x.p));
  if (whole.length === 0 && parts.length === 0) return null;
  const rows: Record<string, unknown>[] = [];
  if (whole.length) rows.push({ provider_name: { $in: whole } });
  for (const { p, a, id } of parts) {
    rows.push({ provider_name: p, account_name: a === NO_ACCOUNT ? { $in: [null, ''] } : a, ...(id ? { account_id: id } : {}) });
  }
  return rows;
}

/** Provider / account filter → the ad names that ever spent under them (any date). */
export async function providerScope(
  provider: string | string[] | undefined,
  account?: string | string[] | undefined,
): Promise<Pick<FbStatisticsQuery, 'provider' | 'account' | 'providerAds'>> {
  const rowsOf = providerRows(provider, account);
  if (!rowsOf) return {};
  const rows = await reportAggregate<{ _id: unknown }>([
    { $match: { $or: rowsOf } },
    { $group: { _id: '$ad_name' } },
  ]);
  const providerAds = [...new Set(rows.map((r) => String(r._id ?? '').trim()).filter(Boolean))];
  return { provider, account, providerAds };
}

/**
 * Inclusive day bounds for a query. Named ranges are anchored on the latest
 * day in the whole collection, so "This Month" is the same window on every
 * page and for every ad / offer filter (not the server clock, and not the
 * filtered ad's own last day).
 */
export async function resolveReportBounds(query: FbStatisticsQuery): Promise<ReportBounds> {
  const latest = await latestReportDate({});
  if (query.from || query.to) {
    return {
      from: query.from ?? '0001-01-01',
      to: query.to ?? (latest ? isoDay(latest) : '9999-12-31'),
    };
  }
  return latest ? resolveRange(query.range, isoDay(latest)) : null;
}

/**
 * `report_date` condition for the bounds. Always requires a real Date, so an
 * empty / malformed imported row (no date) can never reach an aggregation —
 * "all time" therefore means "every row that has a date", not "every row".
 */
export function dateMatch(bounds: ReportBounds): Record<string, unknown> {
  return bounds
    ? { report_date: { $type: 'date', $gte: toDate(bounds.from), $lte: toDate(bounds.to, true) } }
    : { report_date: { $type: 'date' } };
}

export function describeRange(query: FbStatisticsQuery, bounds: ReportBounds) {
  const label = DATE_RANGE_OPTIONS.find((o) => o.key === query.range)?.label ?? query.range;
  return { key: query.range, label, from: bounds?.from ?? null, to: bounds?.to ?? null };
}

export async function getFbStatistics(query: FbStatisticsQuery): Promise<FbStatisticsResult> {
  const baseMatch = reportBaseMatch(query);
  const bounds = await resolveReportBounds(query);
  const match: ReportFilter = { ...baseMatch, ...dateMatch(bounds) }; // dateMatch always excludes rows without a date

  // one group per product line (ED / GLP / Other); the totals are their sum
  const byCat = await reportAggregate<{
    _id: string;
    total_revenue: number;
    total_amount_spend: number;
    spend_before_fees: number;
    provider_fees: number;
    landing_page_views: number;
    link_clicks: number;
    impressions: number;
    leads: number;
    purchases: number;
    rows: number;
    ads: string[];
  }>([
    { $match: match },
    {
      $group: {
        _id: '$category',
        total_revenue: { $sum: num('revenue_usd') },
        total_amount_spend: { $sum: TOTAL_SPEND },
        spend_before_fees: { $sum: num('spend_usd') },
        provider_fees: { $sum: FEE_USD },
        landing_page_views: { $sum: '$landing_page_views' },
        link_clicks: { $sum: '$link_clicks' },
        impressions: { $sum: '$impressions' },
        leads: { $sum: num('add_to_carts') },
        purchases: { $sum: num('purchase_events') },
        rows: { $sum: 1 },
        ads: { $addToSet: '$ad_name' },
      },
    },
  ]);

  const agg = byCat.length
    ? byCat.reduce((t, g) => ({
        total_revenue: t.total_revenue + g.total_revenue,
        total_amount_spend: t.total_amount_spend + g.total_amount_spend,
        spend_before_fees: t.spend_before_fees + g.spend_before_fees,
        provider_fees: t.provider_fees + g.provider_fees,
        landing_page_views: t.landing_page_views + g.landing_page_views,
        link_clicks: t.link_clicks + g.link_clicks,
        impressions: t.impressions + g.impressions,
        leads: t.leads + g.leads,
        purchases: t.purchases + g.purchases,
        rows: t.rows + g.rows,
        ads: [...new Set([...t.ads, ...g.ads])],
        _id: '',
      }))
    : undefined;
  const by_category: CategoryProfit[] = CATEGORIES.flatMap((category) => {
    const g = byCat.find((c) => c._id === category);
    // ED and GLP are always listed; Other only when some rows fall there
    if (!g && category === 'Other') return [];
    const revenue = round2(g?.total_revenue ?? 0);
    const spend = round2(g?.total_amount_spend ?? 0);
    return [
      {
        category,
        total_revenue: revenue,
        total_amount_spend: spend,
        provider_fees: round2(g?.provider_fees ?? 0),
        net_profit: round2(revenue - spend),
        roas: spend > 0 ? Math.round(((revenue - spend) / spend) * 10000) / 10000 : null,
      },
    ];
  });

  const range = describeRange(query, bounds);
  const filters = { ad: filterLabel(query.ad), offer: filterLabel(query.offer) };
  const [providerList, acc] = await Promise.all([providerFees(match), accountStats(match)]);
  const providers = providerList.map((p) => {
    const revenue = round2(acc.accounts.filter((a) => a.provider_name === p.provider_name).reduce((t, a) => t + a.revenue, 0));
    return { ...p, revenue, gross_profit: round2(revenue - p.amount_spent) };
  });
  const { accounts, unmatched_revenue } = acc;

  if (!agg) {
    return {
      range,
      filters,
      statistics: EMPTY,
      providers,
      by_category,
      accounts,
      unmatched_revenue,
      meta: { rows: 0, ads: 0, impressions: 0, spend_before_fees: 0, provider_fees: 0 },
    };
  }

  const total_revenue = round2(agg.total_revenue);
  const total_amount_spend = round2(agg.total_amount_spend);

  return {
    range,
    filters,
    providers,
    by_category,
    accounts,
    unmatched_revenue,
    statistics: {
      total_revenue,
      total_amount_spend,
      net_profit: round2(total_revenue - total_amount_spend),
      landing_page_views: agg.landing_page_views,
      link_clicks: agg.link_clicks,
      cpc: agg.link_clicks > 0 ? round2(total_amount_spend / agg.link_clicks) : null,
      ctr: agg.impressions > 0 ? round2((agg.link_clicks / agg.impressions) * 100) : null,
      leads: Math.round(agg.leads),
      cpl: agg.leads > 0 ? round2(total_amount_spend / agg.leads) : null,
      cpm: agg.impressions > 0 ? round2((total_amount_spend / agg.impressions) * 1000) : null,
      purchases: Math.round(agg.purchases),
      cr: agg.link_clicks > 0 ? round2((agg.purchases / agg.link_clicks) * 100) : null,
      cac: agg.purchases > 0 ? round2(total_amount_spend / agg.purchases) : null,
    },
    meta: {
      rows: agg.rows,
      ads: agg.ads.length,
      impressions: agg.impressions,
      spend_before_fees: round2(agg.spend_before_fees),
      provider_fees: round2(agg.provider_fees),
    },
  };
}

/**
 * Per-provider spend / fee totals for a selection, with each provider's share of spend.
 * Every provider in the provider table (and any other provider seen in the rows) is
 * listed, with zeros when it had no spend in the selected period.
 */
const NO_PROVIDER = 'No provider';

async function providerFees(match: ReportFilter): Promise<ProviderFeeStat[]> {
  const [table, known, inRange] = await Promise.all([
    FacebookProvider.find({}, { provider_name: 1, fee_pct: 1, is_default: 1, _id: 0 }).lean(),
    reportAggregate<{ _id: string | null }>([{ $group: { _id: { $toString: '$provider_name' } } }]),
    reportAggregate<{
      _id: string | null;
      spend_usd: number;
      provider_fee_usd: number;
      total_spend_usd: number;
      rows: number;
    }>([
      { $match: match },
      {
        $group: {
          _id: { $toString: '$provider_name' },
          spend_usd: { $sum: num('spend_usd') },
          provider_fee_usd: { $sum: FEE_USD },
          total_spend_usd: { $sum: TOTAL_SPEND },
          rows: { $sum: 1 },
        },
      },
    ]),
  ]);
  const isProvider = (v: string | null | undefined): v is string => typeof v === 'string' && v !== '' && v !== 'null';
  const byName = new Map(inRange.filter((p) => isProvider(p._id)).map((p) => [p._id as string, p]));
  const tableByName = new Map(table.map((t) => [t.provider_name, t]));
  const names = [...new Set([...table.map((t) => t.provider_name), ...known.map((p) => p._id).filter(isProvider)])];
  // share of ALL spend in the selection, including spend that has no provider
  const totalSpend = inRange.reduce((sum, p) => sum + p.spend_usd, 0);

  const unassigned = inRange.find((p) => !isProvider(p._id));
  const noProvider: ProviderFeeStat[] =
    unassigned && unassigned.spend_usd > 0
      ? [
          {
            provider_name: NO_PROVIDER,
            fee_pct: 0,
            amount_spent: round2(unassigned.spend_usd),
            provider_fee: 0,
            total_with_fee: round2(unassigned.spend_usd),
            share_pct: totalSpend > 0 ? round2((unassigned.spend_usd / totalSpend) * 100) : 0,
            is_default: false,
            no_provider: true,
            rows: unassigned.rows,
            revenue: 0,
            gross_profit: round2(-unassigned.spend_usd),
          },
        ]
      : [];

  return names
    .map((name) => {
      const p = byName.get(name);
      const t = tableByName.get(name);
      const amount_spent = round2(p?.spend_usd ?? 0);
      const provider_fee = round2(p?.provider_fee_usd ?? 0);
      return {
        provider_name: name,
        fee_pct: t ? round2(t.fee_pct) : amount_spent > 0 ? round2((provider_fee / amount_spent) * 100) : null,
        amount_spent,
        provider_fee,
        total_with_fee: round2(p?.total_spend_usd ?? 0),
        share_pct: totalSpend > 0 ? round2(((p?.spend_usd ?? 0) / totalSpend) * 100) : 0,
        is_default: t?.is_default === true,
        rows: p?.rows ?? 0,
        revenue: 0, // filled in from accountStats
        gross_profit: round2(-(p?.spend_usd ?? 0)),
      };
    })
    .sort((a, b) => b.amount_spent - a.amount_spent || a.provider_name.localeCompare(b.provider_name))
    .concat(noProvider);
}

/**
 * Spend, fee and revenue per Meta ad account for a selection.
 *
 * Revenue comes from the partner's conversion rows, which carry an ad name but no account.
 * Each day's revenue for an ad goes to the accounts that spent on that ad that day, split by
 * their spend (nearly always a single account). Revenue on a day when the ad had no spend
 * anywhere, or without an ad name, is returned as unmatched_revenue so the totals still add up.
 */
const NO_ACCOUNT_LABEL = '(no account)';
const cleanAccount = (name: unknown) =>
  typeof name === 'string' && name.trim() !== '' ? name.replace(/\s+-\s+\d{6,}$/, '').trim() : NO_ACCOUNT_LABEL;

async function accountStats(match: ReportFilter): Promise<{ accounts: AccountStat[]; unmatched_revenue: number }> {
  const groups = await reportAggregate<{
    _id: { d: Date | string | null; ad: string | null; p: string | null; a: string | null; id: unknown };
    spend: number;
    fee: number;
    revenue: number;
  }>([
    { $match: match },
    {
      $group: {
        _id: { d: '$report_date', ad: '$ad_name', p: '$provider_name', a: '$account_name', id: '$account_id' },
        spend: { $sum: num('spend_usd') },
        fee: { $sum: FEE_USD },
        revenue: { $sum: num('revenue_usd') },
      },
    },
  ]);

  const isProvider = (v: unknown): v is string => typeof v === 'string' && v !== '' && v !== 'null';
  const dayKey = (d: Date | string | null) => (d instanceof Date ? isoDay(d) : d ? String(d).slice(0, 10) : '');
  const byAccount = new Map<string, AccountStat>();
  // day + ad → the accounts that spent on it that day, with their spend
  const spenders = new Map<string, { key: string; spend: number }[]>();
  const revenueRows: { slot: string; revenue: number }[] = [];

  for (const g of groups) {
    const day = dayKey(g._id.d);
    const slot = `${day}|${g._id.ad ?? ''}`;
    if (!isProvider(g._id.p)) {
      // partner rows (and Meta rows without a provider, which carry no revenue)
      if (g.revenue) revenueRows.push({ slot, revenue: g.revenue });
      continue;
    }
    const id = g._id.id == null || g._id.id === '' ? null : String(g._id.id);
    const name = cleanAccount(g._id.a);
    const key = `${g._id.p}|${name}|${id ?? ''}`;
    let a = byAccount.get(key);
    if (!a) {
      a = { provider_name: g._id.p, account_name: name, account_id: id, from: null, to: null, amount_spent: 0, provider_fee: 0, revenue: 0, gross_profit: 0 };
      byAccount.set(key, a);
    }
    a.amount_spent += g.spend;
    a.provider_fee += g.fee;
    a.revenue += g.revenue; // normally 0: Meta rows hold no revenue
    if (g.spend > 0 && day) {
      if (!a.from || day < a.from) a.from = day;
      if (!a.to || day > a.to) a.to = day;
      const list = spenders.get(slot) ?? [];
      list.push({ key, spend: g.spend });
      spenders.set(slot, list);
    }
  }

  let unmatched = 0;
  for (const r of revenueRows) {
    const list = spenders.get(r.slot);
    const total = list?.reduce((t, x) => t + x.spend, 0) ?? 0;
    if (!list || total <= 0) {
      unmatched += r.revenue;
      continue;
    }
    for (const x of list) byAccount.get(x.key)!.revenue += (r.revenue * x.spend) / total;
  }

  const accounts = [...byAccount.values()]
    .filter((a) => a.amount_spent > 0 || a.revenue > 0)
    .map((a) => ({
      ...a,
      amount_spent: round2(a.amount_spent),
      provider_fee: round2(a.provider_fee),
      revenue: round2(a.revenue),
      gross_profit: round2(a.revenue - a.amount_spent),
    }))
    .sort((x, y) => y.amount_spent - x.amount_spent || x.account_name.localeCompare(y.account_name));
  return { accounts, unmatched_revenue: round2(unmatched) };
}
