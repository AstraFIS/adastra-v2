import { AdCategoryChoice, type AdCategory, type CategoryKind, type CategorySource } from '../models/adCategory.model.js';
import { resetCategoryOverrides } from './categoryOverrides.service.js';
import { AUTO_CATEGORY, NO_AD_NAME, num, reportAggregate, TOTAL_SPEND } from './fbStatistics.service.js';

type Category = AdCategory | 'Other';

/** One offer or one ad on the Ad groups page → "ED / GLP". */
export interface CategoryRow {
  kind: CategoryKind;
  name: string;
  /** For an ad: the offers its rows carry. */
  offers: string[];
  /** Decided from the names alone (the biggest share of its rows when they differ). */
  auto: Category;
  /** Chosen by hand (null = Auto). */
  chosen: AdCategory | null;
  /** What the dashboard uses now, after every choice; several when its rows still differ. */
  effective: Category[];
  spendUsd: number;
  revenueUsd: number;
  rows: number;
}

export interface CategoryInput {
  source: CategorySource;
  kind: CategoryKind;
  name: string;
  /** null = back to Auto */
  category: AdCategory | null;
}

const clean = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v).trim();
  return s === '' || s === 'null' ? '' : s;
};
const round2 = (n: number) => Math.round(n * 100) / 100;
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/**
 * Every offer and every named ad in one source's rows — the Meta export or partner data —
 * with its auto / chosen / effective category.
 */
export async function listCategories(source: CategorySource): Promise<CategoryRow[]> {
  const [groups, saved] = await Promise.all([
    reportAggregate<{
      _id: { ad: unknown; offer: unknown; auto: Category; cat: Category };
      spend: number;
      revenue: number;
      rows: number;
    }>([
      { $match: { _source: source === 'partner' ? 'partner' : { $ne: 'partner' } } },
      { $addFields: { _auto: AUTO_CATEGORY } },
      {
        $group: {
          _id: { ad: '$ad_name', offer: '$offer_name', auto: '$_auto', cat: '$category' },
          spend: { $sum: TOTAL_SPEND },
          revenue: { $sum: num('revenue_usd') },
          rows: { $sum: 1 },
        },
      },
    ]),
    AdCategoryChoice.find({ source }, { kind: 1, name: 1, category: 1, _id: 0 }).lean(),
  ]);
  const chosen = new Map(saved.map((s) => [`${s.kind}|${s.name}`, s.category]));

  interface Acc {
    offers: Set<string>;
    autoWeight: Map<Category, number>;
    effective: Set<Category>;
    spend: number;
    revenue: number;
    rows: number;
  }
  const accs = new Map<string, Acc>();
  const acc = (key: string) => {
    let a = accs.get(key);
    if (!a) accs.set(key, (a = { offers: new Set(), autoWeight: new Map(), effective: new Set(), spend: 0, revenue: 0, rows: 0 }));
    return a;
  };
  for (const g of groups) {
    const ad = clean(g._id.ad);
    const offer = clean(g._id.offer) || '(no offer)';
    // weight by money, so a few stray rows don't decide; rows break ties
    const weight = g.spend + g.revenue + g.rows * 1e-6;
    const keys = [`offer|${offer}`, ...(ad && ad !== NO_AD_NAME ? [`ad|${ad}`] : [])];
    for (const key of keys) {
      const a = acc(key);
      a.offers.add(offer);
      a.autoWeight.set(g._id.auto, (a.autoWeight.get(g._id.auto) ?? 0) + weight);
      a.effective.add(g._id.cat);
      a.spend += g.spend;
      a.revenue += g.revenue;
      a.rows += g.rows;
    }
  }
  // choices saved for names that have no rows (any more) stay visible, so they can be cleared
  for (const s of saved) acc(`${s.kind}|${s.name}`);

  const rows: CategoryRow[] = [...accs].map(([key, a]) => {
    const [kind, ...rest] = key.split('|');
    const name = rest.join('|');
    const auto = ([...a.autoWeight].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'Other') as Category;
    return {
      kind: kind as CategoryKind,
      name,
      offers: kind === 'ad' ? [...a.offers].sort(byName) : [],
      auto,
      chosen: chosen.get(key) ?? null,
      effective: [...a.effective].sort(),
      spendUsd: round2(a.spend),
      revenueUsd: round2(a.revenue),
      rows: a.rows,
    };
  });
  return rows.sort((x, y) => x.kind.localeCompare(y.kind) || y.spendUsd - x.spendUsd || byName(x.name, y.name));
}

let indexesSynced = false;

/** Saves ED / GLP choices; category null removes the choice (back to Auto). */
export async function saveCategories(items: CategoryInput[]): Promise<number> {
  const latest = new Map<string, CategoryInput>();
  for (const it of items) latest.set(`${it.source}|${it.kind}|${it.name.trim()}`, { ...it, name: it.name.trim() });
  if (latest.size === 0) return 0;
  if (!indexesSynced) {
    // drops the first version's unique { kind, name } index, which would refuse the same
    // name chosen for both Meta and partner rows
    await AdCategoryChoice.syncIndexes();
    indexesSynced = true;
  }
  await AdCategoryChoice.bulkWrite(
    [...latest.values()].map((it) => {
      const filter = { source: it.source, kind: it.kind, name: it.name };
      return it.category
        ? { updateOne: { filter, update: { $set: { category: it.category } }, upsert: true } }
        : { deleteOne: { filter } };
    }),
    { ordered: false },
  );
  resetCategoryOverrides();
  return latest.size;
}
