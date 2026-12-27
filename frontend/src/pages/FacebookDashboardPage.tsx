import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import AdRevenueSpendBars from '@/components/AdRevenueSpendBars';
import AudienceCard from '@/components/AudienceCard';
import CampaignTable from '@/components/CampaignTable';
import ChartLegend from '@/components/ChartLegend';
import CustomDateRange from '@/components/CustomDateRange';
import ErrorBoundary from '@/components/ErrorBoundary';
import FacebookViewSwitch from '@/components/FacebookViewSwitch';
import FilterSelect from '@/components/FilterSelect';
import MultiSearchSelect from '@/components/MultiSearchSelect';
import ProviderAccountSelect from '@/components/ProviderAccountSelect';
import FunnelTable from '@/components/FunnelTable';
import GeoDeviceSection from '@/components/GeoDeviceSection';
import KpiPanel from '@/components/KpiPanel';
import LineChart from '@/components/LineChart';
import ProviderTable from '@/components/ProviderTable';
import { hidesFinancials } from '@/lib/access';
import { api } from '@/lib/api';
import {
  formatCompactCurrency,
  formatCurrency,
  formatDate,
  formatDayMonth,
} from '@/lib/format';
import { FACEBOOK_ACCESS_GROUPS } from '@/types/auth';
import type { FacebookDashboard } from '@/types/facebook';
import type { FbChartsResult } from '@/types/fbCharts';
import type { FbDailyTrendResult } from '@/types/fbDailyTrend';
import type { FbFunnelResult } from '@/types/fbFunnel';
import type { FbGeoDeviceResult } from '@/types/fbGeoDevice';
import type { FbOptionsResult, FbStatisticsResult } from '@/types/fbStatistics';

type State =
  | { kind: 'loading'; previous: FacebookDashboard | null }
  | { kind: 'ok'; data: FacebookDashboard }
  | { kind: 'error'; message: string };

type StatsState =
  | { kind: 'loading'; previous: FbStatisticsResult | null }
  | { kind: 'ok'; data: FbStatisticsResult }
  | { kind: 'error'; message: string };

type ChartsState =
  | { kind: 'loading'; previous: FbChartsResult | null }
  | { kind: 'ok'; data: FbChartsResult }
  | { kind: 'error'; message: string };

type TrendState =
  | { kind: 'loading'; previous: FbDailyTrendResult | null }
  | { kind: 'ok'; data: FbDailyTrendResult }
  | { kind: 'error'; message: string };

type FunnelState =
  | { kind: 'loading'; previous: FbFunnelResult | null }
  | { kind: 'ok'; data: FbFunnelResult }
  | { kind: 'error'; message: string };

type GeoDeviceState =
  | { kind: 'loading'; previous: FbGeoDeviceResult | null }
  | { kind: 'ok'; data: FbGeoDeviceResult }
  | { kind: 'error'; message: string };

const CUSTOM = 'custom';
const TOP_ADS = 10;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayParam = (value: string | null) => (value && ISO_DAY.test(value) ? value : '');
const isGroup = (value: string) => (FACEBOOK_ACCESS_GROUPS as readonly string[]).includes(value);
const CATEGORY_OPTIONS = ['ED', 'GLP'];
type MultiKey = 'ad' | 'offer' | 'group' | 'category' | 'provider' | 'account';
/** Every multi-value filter, as repeated query parameters (?ad=a&ad=b). */
function appendFilters(qs: URLSearchParams, f: Record<MultiKey, string[]>) {
  for (const [key, values] of Object.entries(f)) values.forEach((v) => qs.append(key, v));
  return qs;
}

type TableView = 'ad' | 'campaign';
const TABLE_VIEW_KEY = 'adastra.fb.tableView';
function readTableView(): TableView {
  try {
    return window.localStorage.getItem(TABLE_VIEW_KEY) === 'campaign' ? 'campaign' : 'ad';
  } catch {
    return 'ad';
  }
}

const REVENUE_COLOR = 'var(--color-revenue)';
const SPEND_COLOR = 'var(--color-spend)';
const PROFIT_COLOR = 'var(--color-violet)';
const LOSS_COLOR = 'var(--color-loss)';

export default function FacebookDashboardPage() {
  const [params, setParams] = useSearchParams();
  const range = params.get('range') ?? 'this_month';
  // a custom range lives in the URL as from / to (YYYY-MM-DD) and takes precedence over the named range
  const from = dayParam(params.get('from'));
  const to = dayParam(params.get('to'));
  const custom = from !== '' || to !== '';
  // every filter but the dates can hold several values (empty = all)
  const ads = params.getAll('ad').filter(Boolean);
  const offers = params.getAll('offer').filter(Boolean);
  // ED / GLP (from the offer and ad names) and ad platform provider: narrow every number on the page
  const categories = params.getAll('category').filter(Boolean);
  const providers = params.getAll('provider').filter(Boolean);
  // single ad accounts within a provider ("Provider||Account")
  const accounts = params.getAll('account').filter(Boolean);
  // Meta1 / Meta2 (ad_access groups): admins can narrow the whole page to one group's ads
  const { user } = useAuth();
  // money is hidden for this user: no revenue / spend / profit cards, charts or columns
  const hideMoney = hidesFinancials(user);
  const canFilterGroup = user?.role === 'admin';
  const groups = canFilterGroup ? params.getAll('group').filter(isGroup) : [];
  const picked: Record<MultiKey, string[]> = {
    ad: ads,
    offer: offers,
    group: groups,
    category: categories,
    provider: providers,
    account: accounts,
  };
  // one string per filter set for the effects' dependency lists
  const filterKey = JSON.stringify(picked);
  const optionsKey = JSON.stringify([groups, categories, providers, accounts]);

  const [state, setState] = useState<State>({ kind: 'loading', previous: null });
  const [stats, setStats] = useState<StatsState>({ kind: 'loading', previous: null });
  const [charts, setCharts] = useState<ChartsState>({ kind: 'loading', previous: null });
  const [trend, setTrend] = useState<TrendState>({ kind: 'loading', previous: null });
  const [funnel, setFunnel] = useState<FunnelState>({ kind: 'loading', previous: null });
  const [geo, setGeo] = useState<GeoDeviceState>({ kind: 'loading', previous: null });
  const [options, setOptions] = useState<FbOptionsResult | null>(null);

  // dropdown choices come from the report collection; reloaded only when the access group changes
  useEffect(() => {
    let cancelled = false;
    api
      .get<FbOptionsResult>(
        `/platforms/facebook/options?${appendFilters(new URLSearchParams(), {
          ad: [],
          offer: [],
          group: groups,
          category: categories,
          provider: providers,
          account: accounts,
        }).toString()}`,
      )
      .then((o) => {
        if (!cancelled) setOptions(o);
      })
      .catch(() => {
        // fall back to the dashboard's own option list
      });
    return () => {
      cancelled = true;
    };
  }, [optionsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [reloadKey, setReloadKey] = useState(0);
  // bottom table: per ad & offer (default) or the campaign → ad set → ad tree; remembered per browser
  const [tableView, setTableView] = useState<TableView>(readTableView);
  const chooseTableView = (v: TableView) => {
    setTableView(v);
    try {
      window.localStorage.setItem(TABLE_VIEW_KEY, v);
    } catch {
      // storage unavailable: the choice just isn't remembered
    }
  };
  const [showAllAds, setShowAllAds] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ kind: 'loading', previous: s.kind === 'ok' ? s.data : s.kind === 'loading' ? s.previous : null }));

    const qs = new URLSearchParams(custom ? {} : { range });
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    appendFilters(qs, picked);

    api
      .get<FacebookDashboard>(`/platforms/facebook/dashboard?${qs.toString()}`)
      .then((data) => {
        if (!cancelled) setState({ kind: 'ok', data });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({ kind: 'error', message: err instanceof Error ? err.message : 'Unknown error' });
        }
      });

    // KPI tiles come from the statistics API (facebook_ad_reports collection), same filters
    setStats((s) => ({ kind: 'loading', previous: s.kind === 'ok' ? s.data : s.kind === 'loading' ? s.previous : null }));
    api
      .get<FbStatisticsResult>(`/platforms/facebook/statistics?${qs.toString()}`)
      .then((data) => {
        if (!cancelled) setStats({ kind: 'ok', data });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setStats({ kind: 'error', message: err instanceof Error ? err.message : 'Unknown error' });
        }
      });

    // the by-ad and audience charts come from the charts API (report collections), same filters
    setCharts((s) => ({ kind: 'loading', previous: s.kind === 'ok' ? s.data : s.kind === 'loading' ? s.previous : null }));
    api
      .get<FbChartsResult>(`/platforms/facebook/charts?${qs.toString()}`)
      .then((data) => {
        if (!cancelled) setCharts({ kind: 'ok', data });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setCharts({ kind: 'error', message: err instanceof Error ? err.message : 'Unknown error' });
        }
      });

    // the daily trend comes from the daily-trend API (report collection), same filters
    setTrend((s) => ({ kind: 'loading', previous: s.kind === 'ok' ? s.data : s.kind === 'loading' ? s.previous : null }));
    api
      .get<FbDailyTrendResult>(`/platforms/facebook/daily-trend?${qs.toString()}`)
      .then((data) => {
        if (!cancelled) setTrend({ kind: 'ok', data });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setTrend({ kind: 'error', message: err instanceof Error ? err.message : 'Unknown error' });
        }
      });

    // the funnel table comes from the funnel API (report collection), same filters
    setFunnel((s) => ({ kind: 'loading', previous: s.kind === 'ok' ? s.data : s.kind === 'loading' ? s.previous : null }));
    api
      .get<FbFunnelResult>(`/platforms/facebook/funnel?${qs.toString()}`)
      .then((data) => {
        if (!cancelled) setFunnel({ kind: 'ok', data });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setFunnel({ kind: 'error', message: err instanceof Error ? err.message : 'Unknown error' });
        }
      });

    // country / region and device breakdowns come from the geo-device API (report collection), same filters
    setGeo((s) => ({ kind: 'loading', previous: s.kind === 'ok' ? s.data : s.kind === 'loading' ? s.previous : null }));
    api
      .get<FbGeoDeviceResult>(`/platforms/facebook/geo-device?${qs.toString()}`)
      .then((data) => {
        if (!cancelled) setGeo({ kind: 'ok', data });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setGeo({ kind: 'error', message: err instanceof Error ? err.message : 'Unknown error' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [range, from, to, custom, filterKey, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  function setFilter(key: MultiKey, values: string[]) {
    const next = new URLSearchParams(params);
    next.delete(key);
    values.forEach((v) => next.append(key, v));
    // the selected ad (and offer) may not belong to the new group / category / provider
    if (key === 'group' || key === 'category' || key === 'provider') next.delete('ad');
    if (key === 'category') next.delete('offer');
    setParams(next, { replace: true });
  }

  /** Provider filter: whole providers and / or single accounts of a provider. */
  function setProviderFilter(nextProviders: string[], nextAccounts: string[]) {
    const next = new URLSearchParams(params);
    next.delete('provider');
    next.delete('account');
    nextProviders.forEach((v) => next.append('provider', v));
    nextAccounts.forEach((v) => next.append('account', v));
    next.delete('ad');
    setParams(next, { replace: true });
  }

  /** The day window currently on screen: where a custom range starts, so nothing jumps until a date is edited. */
  function shownWindow(): [string, string] {
    const shown = stats.kind === 'ok' ? stats.data.range : null;
    if (shown?.from && shown.to) return [shown.from, shown.to];
    const days = trend.kind === 'ok' ? trend.data.daily : [];
    const first = days[0];
    const last = days[days.length - 1];
    if (first && last) return [first.date, last.date];
    const end = options?.dataThrough ?? new Date().toISOString().slice(0, 10);
    return [`${end.slice(0, 8)}01`, end];
  }

  function setDates(nextRange: string, bounds: [string, string] | null) {
    const next = new URLSearchParams(params);
    next.delete('range');
    next.delete('from');
    next.delete('to');
    if (bounds) {
      next.set('from', bounds[0]);
      next.set('to', bounds[1]);
    } else if (nextRange !== 'this_month') {
      next.set('range', nextRange);
    }
    setParams(next, { replace: true });
  }

  if (state.kind === 'error') {
    return (
      <div className="rounded-xl border border-loss/40 bg-surface p-6">
        <p className="font-semibold text-loss">Could not load the Facebook dashboard</p>
        <p className="mt-1 text-sm text-ink-2">{state.message}</p>
        <button
          type="button"
          onClick={() => setReloadKey((k) => k + 1)}
          className="mt-4 rounded-lg border border-line bg-surface-2 px-4 py-2 text-sm font-semibold text-ink hover:bg-line"
        >
          Retry
        </button>
      </div>
    );
  }

  // While refetching after a filter change, keep showing the previous data (dimmed).
  const data = state.kind === 'ok' ? state.data : state.previous;
  if (!data) return <FacebookSkeleton />;

  const { filters } = data;
  const busy = state.kind === 'loading';

  const statsData = stats.kind === 'ok' ? stats.data : stats.kind === 'loading' ? stats.previous : null;
  const statsBusy = stats.kind === 'loading';
  const kpi = statsData?.statistics ?? null;

  const namedLabel = filters.options.dateRanges.find((r) => r.key === filters.dateRange)?.label;
  const customLabel =
    from && to
      ? from === to
        ? formatDate(from, 'medium')
        : `${formatDate(from, from.slice(0, 4) === to.slice(0, 4) ? 'short' : 'medium')} – ${formatDate(to, 'medium')}`
      : from
        ? `from ${formatDate(from, 'medium')}`
        : `up to ${formatDate(to, 'medium')}`;
  const periodLabel = custom ? customLabel : (namedLabel?.toLowerCase() ?? 'selected period');
  const adsLabel = ads.length === 0 ? null : ads.length === 1 ? ads[0] : `${ads.length} ads`;
  const audienceCaption = `${adsLabel ?? 'All ads'} · ${periodLabel}`;
  const trendCaption = `${custom ? customLabel : (namedLabel ?? 'Selected period')} · ${adsLabel ?? 'all ads'}`;

  const chartsData = charts.kind === 'ok' ? charts.data : charts.kind === 'loading' ? charts.previous : null;
  const chartsBusy = charts.kind === 'loading';
  const adsChart = chartsData?.revenue_vs_spend_by_ad ?? [];
  const visibleAds = showAllAds ? adsChart : adsChart.slice(0, TOP_ADS);
  const ageBuckets = (chartsData?.audience_by_age ?? []).map((b) => ({ label: b.label, value: b.link_clicks }));
  const genderBuckets = (chartsData?.audience_by_gender ?? []).map((b) => ({ label: b.label, value: b.link_clicks }));
  const chartsEmpty = chartsData !== null && chartsData.meta.report_rows === 0;

  const geoData = geo.kind === 'ok' ? geo.data : geo.kind === 'loading' ? geo.previous : null;
  const geoBusy = geo.kind === 'loading';

  const trendData = trend.kind === 'ok' ? trend.data : trend.kind === 'loading' ? trend.previous : null;
  const trendBusy = trend.kind === 'loading';
  const daily = trendData?.daily ?? [];
  const trendTotals = daily.reduce(
    (t, d) => ({
      revenue: t.revenue + d.revenue_usd,
      gross: t.gross + d.gross_profit_usd,
      upDays: t.upDays + (d.gross_profit_usd > 0 ? 1 : 0),
    }),
    { revenue: 0, gross: 0, upDays: 0 },
  );

  const funnelData = funnel.kind === 'ok' ? funnel.data : funnel.kind === 'loading' ? funnel.previous : null;
  const funnelBusy = funnel.kind === 'loading';

  // same filters as every other Facebook request on the page
  const tableQuery = (() => {
    const qs = new URLSearchParams(custom ? {} : { range });
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    appendFilters(qs, picked);
    return qs.toString();
  })();

  // prefer the database's ad / offer lists; keep the current selection selectable even if it's not listed
  // once the real options have loaded they are authoritative, even when empty (e.g. a group with no rows yet)
  const adOptions = options ? options.ads : filters.options.ads;
  const offerOptions = options ? options.offers : filters.options.offers;

  return (
    <div className={`space-y-8 transition-opacity ${busy ? 'opacity-60' : ''}`} aria-busy={busy}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
        <p className="text-sm font-medium uppercase tracking-[0.12em] text-ink-3">
          <Link to="/" className="hover:text-ink-2">
            {data.client}
          </Link>{' '}
          · {data.portfolio} · {data.sourceLabel}
        </p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-ink md:text-4xl">
          {data.title}
          <span className="text-spend"> — {data.subtitle}</span>
        </h1>
        </div>
        <FacebookViewSwitch current="dashboard" />
      </header>

      <section aria-label="Filters" className="flex flex-wrap items-center gap-x-6 gap-y-4">
        <FilterSelect
          id="date-range"
          label="Date Range"
          value={custom ? CUSTOM : filters.dateRange}
          options={[
            ...filters.options.dateRanges.map((r) => ({ value: r.key, label: r.label })),
            { value: CUSTOM, label: 'Custom Range' },
          ]}
          onChange={(v) => setDates(v, v === CUSTOM ? shownWindow() : null)}
          className="w-full sm:w-auto sm:min-w-[300px]"
        />
        {custom && (
          <CustomDateRange
            key={`${from}|${to}`}
            from={from}
            to={to}
            onApply={(start, end) => setDates(CUSTOM, [start, end])}
          />
        )}
        {canFilterGroup && (
          <MultiSearchSelect
            id="access-group"
            label="Access Group"
            values={groups}
            options={[...FACEBOOK_ACCESS_GROUPS]}
            allLabel="All Groups"
            noun="groups"
            onChange={(v) => setFilter('group', v)}
            className="w-full sm:w-auto sm:min-w-[200px]"
          />
        )}
        <MultiSearchSelect
          id="category"
          label="Category"
          values={categories}
          options={CATEGORY_OPTIONS}
          allLabel="ED + GLP"
          noun="categories"
          onChange={(v) => setFilter('category', v)}
          className="w-full sm:w-auto sm:min-w-[180px]"
        />
        <ProviderAccountSelect
          id="provider"
          label="Provider"
          providers={providers}
          accounts={accounts}
          options={
            options?.providerAccounts ?? (options?.providers ?? []).map((provider) => ({ provider, accounts: [] }))
          }
          allLabel="All Providers"
          onChange={setProviderFilter}
          className="w-full sm:w-auto sm:min-w-[220px]"
        />
        <MultiSearchSelect
          id="ad-name"
          label="Filter by Ad Name"
          values={ads}
          options={adOptions}
          allLabel="All Ads"
          noun="ads"
          onChange={(v) => setFilter('ad', v)}
          className="w-full sm:w-auto sm:min-w-[360px]"
        />
        <MultiSearchSelect
          id="offer"
          label="Filter by Offer"
          values={offers}
          options={offerOptions}
          allLabel="All Offers"
          noun="offers"
          onChange={(v) => setFilter('offer', v)}
          className="w-full flex-1 sm:min-w-[360px]"
        />
        <div className="flex gap-3">
          <ActionButton icon="🎨" label="Creatives" />
        </div>
      </section>

      <KpiPanel
        kpi={kpi}
        fees={statsData ? statsData.meta.provider_fees : null}
        impressions={statsData ? statsData.meta.impressions : null}
        caption={periodLabel}
        busy={statsBusy}
        byCategory={statsData?.by_category ?? null}
        hideMoney={hideMoney}
      />

      {stats.kind === 'error' && (
        <p role="alert" className="-mt-4 text-sm text-loss">
          Statistics unavailable: {stats.message}
        </p>
      )}
      {stats.kind === 'ok' && stats.data.meta.rows === 0 && (
        <p className="-mt-4 text-sm text-ink-3">
          No report rows in the database for this selection yet — the tiles show zero until Facebook data is
          imported.
        </p>
      )}

      {!hideMoney && (
      <div
        className={`grid items-stretch gap-6 ${
          hideMoney ? '' : 'lg:grid-cols-[minmax(320px,1fr)_minmax(0,1.9fr)] xl:grid-cols-[minmax(340px,1fr)_minmax(0,2.2fr)]'
        }`}
      >
      {!hideMoney && <ProviderTable
          providers={statsData?.providers ?? []}
          accounts={statsData?.accounts}
          unmatchedRevenue={statsData?.unmatched_revenue ?? 0}
          busy={statsBusy}
          caption={periodLabel}
        />}

      <ErrorBoundary label="The daily trend chart">
      <section
        aria-labelledby="trend-heading"
        aria-busy={trendBusy}
        className={`flex min-w-0 flex-col rounded-xl border border-line bg-surface p-5 transition-opacity ${trendBusy ? 'opacity-70' : ''}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h2 id="trend-heading" className="text-base font-bold text-ink">
              {hideMoney ? 'Revenue — Daily Trend' : 'Revenue vs. Gross Profit — Daily Trend'}
            </h2>
            <p className="mt-0.5 text-xs text-ink-3">
              {trendCaption}
              {hideMoney ? '' : ' · gross profit = revenue − spend'}
            </p>
          </div>
          {daily.length > 0 && trend.kind !== 'error' && (
            <dl className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs">
              <div className="flex items-baseline gap-2">
                <dt className="text-ink-3">Revenue</dt>
                <dd className="text-sm font-bold tabular-nums text-revenue">{formatCurrency(trendTotals.revenue)}</dd>
              </div>
              {!hideMoney && (<>
              <div className="flex items-baseline gap-2">
                <dt className="text-ink-3">Gross profit</dt>
                <dd className={`text-sm font-bold tabular-nums ${trendTotals.gross < 0 ? 'text-loss' : 'text-violet'}`}>
                  {formatCurrency(trendTotals.gross)}
                </dd>
              </div>
              <div className="flex items-baseline gap-2">
                <dt className="text-ink-3">Profitable days</dt>
                <dd className="text-sm font-bold tabular-nums text-ink">
                  {trendTotals.upDays} / {daily.length}
                </dd>
              </div>
              </>)}
            </dl>
          )}
          <ChartLegend
            items={[
              { label: 'Revenue', color: REVENUE_COLOR },
              ...(hideMoney ? [] : [{ label: 'Gross Profit', color: PROFIT_COLOR }]),
            ]}
          />
        </div>

        {trend.kind === 'error' ? (
          <div className="flex items-center justify-center py-14 text-sm text-loss">
            Trend data unavailable: {trend.message}
          </div>
        ) : daily.length === 0 ? (
          <div className="flex items-center justify-center py-14 text-sm text-ink-3">
            {trendData ? 'No report rows in the database for this selection yet.' : 'Loading…'}
          </div>
        ) : (
          <LineChart
            className="mt-3"
            height={260}
            ariaLabel={hideMoney ? 'Daily revenue' : 'Daily revenue and gross profit'}
            labels={daily.map((d) => formatDayMonth(d.date))}
            tooltipLabels={daily.map((d) => formatDate(d.date, 'medium'))}
            series={[
              {
                key: 'revenue',
                label: 'Revenue',
                color: REVENUE_COLOR,
                values: daily.map((d) => d.revenue_usd),
                labelSide: 'above',
                area: true,
              },
              ...(hideMoney
                ? []
                : [
                    {
                      key: 'grossProfit',
                      label: 'Gross Profit',
                      color: PROFIT_COLOR,
                      values: daily.map((d) => d.gross_profit_usd),
                      labelSide: 'below' as const,
                      labelColor: (v: number) => (v < 0 ? LOSS_COLOR : PROFIT_COLOR),
                    },
                  ]),
            ]}
            tooltipExtras={
              hideMoney
                ? []
                : [
                    { label: 'Spend (before fees)', values: daily.map((d) => d.spend_usd) },
                    { label: 'Spend (with fees)', values: daily.map((d) => d.total_spend_usd) },
                    { label: 'Net profit', values: daily.map((d) => d.net_profit_usd) },
                  ]
            }
            formatValue={(v) => formatCurrency(v, { whole: true })}
            formatTick={formatCompactCurrency}
            intervals={3}
            headroom={1.15}
            fallbackMax={100}
            labelMinSpacing={52}
          />
        )}
      </section>
      </ErrorBoundary>
      </div>
      )}

      <ErrorBoundary label="The by-ad and audience charts">
      <section
        aria-label="Breakdowns"
        className={`grid gap-6 md:grid-cols-2 ${hideMoney ? '' : 'xl:grid-cols-[1.35fr_1.1fr_0.8fr]'}`}
      >
        {!hideMoney && (
        <div
          aria-busy={chartsBusy}
          className={`flex flex-col rounded-xl md:col-span-2 xl:col-span-1 border border-line bg-surface p-5 transition-opacity ${chartsBusy ? 'opacity-70' : ''}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-ink">Revenue vs. Amount Spent by Ad Name</h2>
              <p className="mt-0.5 text-xs text-ink-3">
                {showAllAds || adsChart.length <= TOP_ADS
                  ? `All ${adsChart.length} ads`
                  : `Top ${TOP_ADS} of ${adsChart.length} ads`}{' '}
                · net = revenue − spent
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <ChartLegend
                items={[
                  { label: 'Revenue', color: REVENUE_COLOR },
                  { label: 'Spent', color: SPEND_COLOR },
                ]}
              />
              {adsChart.length > TOP_ADS && (
                <button
                  type="button"
                  onClick={() => setShowAllAds((v) => !v)}
                  className="rounded-full bg-surface-2 px-3 py-1 text-xs font-bold text-revenue transition-colors hover:bg-line"
                >
                  {showAllAds ? `Top ${TOP_ADS}` : `All ${adsChart.length} →`}
                </button>
              )}
            </div>
          </div>

          {charts.kind === 'error' ? (
            <div className="flex flex-1 items-center justify-center py-16 text-sm text-loss">
              Chart data unavailable: {charts.message}
            </div>
          ) : adsChart.length === 0 ? (
            <div className="flex flex-1 items-center justify-center py-16 text-sm text-ink-3">
              {chartsData ? 'No report rows in the database for this selection yet.' : 'Loading…'}
            </div>
          ) : (
            <AdRevenueSpendBars
              className={`mt-4 ${showAllAds ? 'max-h-[420px] overflow-y-auto pr-1' : ''}`}
              ads={visibleAds}
              revenueColor={REVENUE_COLOR}
              spendColor={SPEND_COLOR}
            />
          )}
        </div>
        )}

        <div className={`transition-opacity ${chartsBusy ? 'opacity-70' : ''}`} aria-busy={chartsBusy}>
          <AudienceCard
            compact
            title="Audience by Age"
            caption={audienceCaption}
            buckets={ageBuckets}
            color={REVENUE_COLOR}
            empty={chartsEmpty}
          />
        </div>
        <div className={`transition-opacity ${chartsBusy ? 'opacity-70' : ''}`} aria-busy={chartsBusy}>
          <AudienceCard
            compact
            title="Audience by Gender"
            caption={audienceCaption}
            buckets={genderBuckets}
            color={SPEND_COLOR}
            empty={chartsEmpty}
          />
        </div>
      </section>
      </ErrorBoundary>

      <ErrorBoundary label="The country and device breakdowns">
        <GeoDeviceSection
          data={geoData}
          busy={geoBusy}
          error={geo.kind === 'error' ? geo.message : null}
          caption={audienceCaption}
        />
      </ErrorBoundary>

      <ErrorBoundary label="The funnel table">
      <section
        aria-labelledby="funnel-heading"
        aria-busy={tableView === 'ad' && funnelBusy}
        className={`rounded-xl border border-line bg-surface p-7 transition-opacity ${tableView === 'ad' && funnelBusy ? 'opacity-70' : ''}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 id="funnel-heading" className="text-lg font-bold text-ink">
            {tableView === 'ad' ? <>Funnel Performance by Ad Name &amp; Offer</> : 'Performance by Campaign / Ad Set / Ad'}
          </h2>
          <div role="tablist" aria-label="Table view" className="inline-flex rounded-lg border border-line bg-surface-2 p-0.5 text-sm">
            {(
              [
                ['ad', 'By ad & offer'],
                ['campaign', 'By campaign'],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={tableView === v}
                onClick={() => chooseTableView(v)}
                className={`rounded-md px-3 py-1.5 font-semibold ${tableView === v ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {tableView === 'ad' ? (
          <>
            <p className="mt-1 text-sm leading-relaxed text-ink-2">
              Every column follows the filters above
              {hideMoney ? '' : ' · Total Ad Spend = Original Ad Spend + Provider Fee, and CPC, CAC and ROAS are always on Total Ad Spend'}
              {' '}· funnel % is step-over-step (each stage ÷ the one before;
              &quot;—&quot; when the previous stage is 0) · the Total row sums the rows shown · click a column to sort
            </p>
            {funnel.kind === 'error' ? (
              <p className="mt-6 text-sm text-loss">Funnel data unavailable: {funnel.message}</p>
            ) : (
              <FunnelTable rows={funnelData?.rows ?? []} activeWindowDays={funnelData?.meta.active_window_days} />
            )}
          </>
        ) : (
          <>
            <p className="mt-1 text-sm leading-relaxed text-ink-2">
              Each campaign with its ad sets and ads, for the filters above · click a campaign or ad set to fold it ·
              untick &quot;Show ad names&quot; to see campaigns and ad sets only · click a column to sort
            </p>
            <CampaignTable query={tableQuery} reloadKey={reloadKey} />
          </>
        )}
      </section>
      </ErrorBoundary>
    </div>
  );
}

function ActionButton({ icon, label }: { icon: string; label: string }) {
  return (
    <button
      type="button"
      disabled
      title="Coming soon"
      className="inline-flex items-center gap-2 rounded-lg border border-line bg-surface-2 px-5 py-2.5 text-base font-semibold text-ink disabled:cursor-not-allowed"
    >
      <span aria-hidden="true">{icon}</span>
      {label}
    </button>
  );
}

function FacebookSkeleton() {
  const block = 'animate-pulse rounded-xl border border-line bg-surface';
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading Facebook dashboard">
      <div className="space-y-3">
        <div className="h-4 w-[30rem] max-w-full rounded bg-surface-2" />
        <div className="h-9 w-[36rem] max-w-full rounded bg-surface-2" />
        <div className="h-4 w-full max-w-4xl rounded bg-surface-2" />
      </div>
      <div className="flex flex-wrap gap-6">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-11 w-72 rounded-lg bg-surface-2" />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className={`${block} h-[88px]`} />
        ))}
      </div>
      <div className="mx-auto grid max-w-[820px] gap-6 md:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className={`${block} h-52`} />
        ))}
      </div>
      <div className={`${block} h-[340px]`} />
      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-[1.35fr_1.1fr_0.8fr]">
        <div className={`${block} h-[480px] md:col-span-2 xl:col-span-1`} />
        <div className={`${block} h-[480px]`} />
        <div className={`${block} h-[480px]`} />
      </div>
      <div className={`${block} h-[640px]`} />
    </div>
  );
}
