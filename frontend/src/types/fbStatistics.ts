import type { DateRangeKey } from './facebook';

export interface FbStatistics {
  total_revenue: number;
  total_amount_spend: number;
  net_profit: number;
  landing_page_views: number;
  link_clicks: number;
  cpc: number | null;
  /** Percentage, e.g. 3.4 for 3.4 % */
  ctr: number | null;
  /** Leads = partner "Add to Cart" events (missing on an older backend). */
  leads?: number;
  /** Amount spent (incl. fees) ÷ leads */
  cpl?: number | null;
  /** Spend before fees ÷ impressions × 1000 */
  cpm?: number | null;
  purchases?: number;
  /** Percentage: purchases ÷ link clicks × 100 */
  cr?: number | null;
  /** Amount spent (incl. fees) ÷ purchases */
  cac?: number | null;
}

export interface ProviderFeeStat {
  provider_name: string;
  /** Percentage number, e.g. 6.38 */
  fee_pct: number | null;
  amount_spent: number;
  provider_fee: number;
  total_with_fee: number;
  /** Share of all providers' spend in the selection, % (e.g. 58.1). */
  share_pct?: number;
  /** Marked default in the provider table (informational). */
  is_default?: boolean;
  /** The line for spend that has no provider (no fee). */
  no_provider?: boolean;
  rows: number;
  /** Partner revenue matched to the provider's accounts. Missing on older APIs. */
  revenue?: number;
  /** revenue − amount_spent (before fee). Missing on older APIs. */
  gross_profit?: number;
}

/** One product line's money for the selection. */
export interface CategoryProfit {
  category: 'ED' | 'GLP' | 'Other';
  total_revenue: number;
  total_amount_spend: number;
  provider_fees: number;
  net_profit: number;
  roas: number | null;
}

/** One Meta ad account (provider + account name + ID) over the selection. */
export interface AccountStat {
  provider_name: string;
  account_name: string;
  account_id: string | null;
  from: string | null;
  to: string | null;
  amount_spent: number;
  provider_fee: number;
  revenue: number;
  gross_profit: number;
}

export interface FbStatisticsResult {
  range: { key: DateRangeKey; label: string; from: string | null; to: string | null };
  filters: { ad: string | null; offer: string | null };
  statistics: FbStatistics;
  providers: ProviderFeeStat[];
  /** Missing on older backends. */
  by_category?: CategoryProfit[];
  /** Per Meta ad account ID. Missing on older backends. */
  accounts?: AccountStat[];
  /** Revenue no account could take (no ad name / ad without spend that day). */
  unmatched_revenue?: number;
  meta: { rows: number; ads: number; impressions: number; spend_before_fees: number; provider_fees: number };
}

export interface FbOptionsResult {
  dateRanges: { key: DateRangeKey; label: string }[];
  ads: string[];
  offers: string[];
  providers: string[];
  /** Each provider with its ad accounts; "(no account)" = rows without one. Missing on older APIs. */
  providerAccounts?: { provider: string; accounts: string[]; ids?: Record<string, { id: string; from: string; to: string }[]> }[];
  dataThrough: string | null;
  rows: number;
}
