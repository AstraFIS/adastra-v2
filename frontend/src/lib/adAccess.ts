import { api } from '@/lib/api';
import type { CreativeOverride } from '@/lib/creatives';
import type { TaxonomyData, TaxonomySource } from '@/lib/creativeTaxonomy';

export type AdGroup = 'Meta1' | 'Meta2';

export interface AdAssignment {
  adName: string;
  group: AdGroup | null;
  hasReports: boolean;
  /** Saved overrides only (null = none); merged over creatives.json by the page. */
  links: CreativeOverride;
  /** Taxonomy saved from the Ad groups page (null = none; data.json is used). */
  taxonomy: (TaxonomyData & { source: TaxonomySource }) | null;
  /** Amount spent incl. provider fee, all time (missing on older backends). */
  spendUsd?: number;
  /** Partner funnel events, all time (missing on older backends). */
  partnerEvents?: number;
  revenueUsd?: number;
  /** Last day (YYYY-MM-DD) with spend. */
  lastSpendDate?: string | null;
}

export interface AdAssignmentInput {
  adName: string;
  group: AdGroup | null;
}

export interface AdLinksInput extends CreativeOverride {
  adName: string;
}

/** taxonomy: null removes the saved taxonomy, so the ad falls back to data.json. */
export interface AdTaxonomyInput {
  adName: string;
  taxonomy: TaxonomyData | null;
  source: TaxonomySource;
}

export interface ClassifyResult {
  adName: string;
  taxonomy: TaxonomyData | null;
  error: string | null;
}

/** A day's rows without an ad name (or rows given their own group), from one source. */
export interface UnnamedRowBucket {
  key: string;
  source: 'facebook' | 'partner';
  date: string | null;
  adName: string;
  offer: string | null;
  subIds: string[];
  group: AdGroup | null;
  ids: string[];
  rows: number;
  spend: number;
  revenue: number;
  events: number;
  purchases: number;
}

export interface RowGroupInput {
  source: UnnamedRowBucket['source'];
  ids: string[];
  group: AdGroup | null;
}

/** An offer and the partner / partner login it runs under (Ad groups page → Partners). */
export interface PartnerOfferRow {
  platform: 'facebook' | 'bing';
  offer_name: string;
  partner_name: string | null;
  partner_login: string | null;
  in_data: boolean;
}

export type ProductCategory = 'ED' | 'GLP';

/** An offer or an ad and its ED / GLP category (Ad groups page → ED / GLP). */
export interface CategoryRow {
  kind: 'offer' | 'ad';
  name: string;
  /** For an ad: the offers its rows carry. */
  offers: string[];
  /** Decided from the names alone. */
  auto: ProductCategory | 'Other';
  /** Chosen by hand (null = Auto). */
  chosen: ProductCategory | null;
  /** What the dashboards use now; several when its rows still differ. */
  effective: (ProductCategory | 'Other')[];
  spendUsd: number;
  revenueUsd: number;
  rows: number;
}

/** Whose rows: the Meta export or partner data (facebook_conversions). */
export type CategorySource = 'meta' | 'partner';

export interface CategoryInput {
  source: CategorySource;
  kind: CategoryRow['kind'];
  name: string;
  category: ProductCategory | null;
}

export const adAccessApi = {
  list: () => api.get<{ groups: AdGroup[]; ads: AdAssignment[] }>('/ad-access'),
  save: (body: { assignments: AdAssignmentInput[]; links: AdLinksInput[]; taxonomies: AdTaxonomyInput[] }) =>
    api.put<{ groupsSaved: number; linksSaved: number; taxonomiesSaved: number; ads: AdAssignment[] }>('/ad-access', body),
  rows: () => api.get<{ groups: AdGroup[]; rows: UnnamedRowBucket[] }>('/ad-access/rows'),
  saveRows: (items: RowGroupInput[]) =>
    api.put<{ changed: number; rows: UnnamedRowBucket[] }>('/ad-access/rows', { items }),
  partners: () => api.get<{ offers: PartnerOfferRow[] }>('/ad-access/partners'),
  savePartners: (items: Omit<PartnerOfferRow, 'in_data'>[]) =>
    api.put<{ saved: number; offers: PartnerOfferRow[] }>('/ad-access/partners', { items }),
  categories: (source: CategorySource) =>
    api.get<{ categories: ProductCategory[]; rows: CategoryRow[] }>(`/ad-access/categories?source=${source}`),
  saveCategories: (source: CategorySource, items: CategoryInput[]) =>
    api.put<{ saved: number; rows: CategoryRow[] }>(`/ad-access/categories?source=${source}`, { items }),
  aiStatus: () => api.get<{ enabled: boolean }>('/ad-access/ai-status'),
  classify: (ads: { adName: string; imageUrl: string; landingUrl?: string | null }[]) =>
    api.post<{ results: ClassifyResult[] }>('/ad-access/classify', { ads }),
};

/** Taxonomy saved from the Ad groups page for one ad (null = none; data.json is used). */
export const fetchTaxonomyOverride = (adName: string) =>
  api.get<{ taxonomy: TaxonomyData | null }>(`/platforms/facebook/ads/${encodeURIComponent(adName)}/taxonomy`);

/** Saved link overrides for one ad (any signed-in user who may see the ad). */
export const fetchCreativeOverride = (adName: string) =>
  api.get<CreativeOverride>(`/platforms/facebook/ads/${encodeURIComponent(adName)}/creative`);
