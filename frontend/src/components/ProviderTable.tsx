import { useState } from 'react';
import { formatCompactCurrency, formatCurrency, formatNumber } from '@/lib/format';
import type { AccountStat, ProviderFeeStat } from '@/types/fbStatistics';

interface Props {
  providers: ProviderFeeStat[];
  /** Per Meta ad account ID (Account IDs view). Missing on older APIs: the switch is hidden. */
  accounts?: AccountStat[];
  /** Revenue no account could take (no ad name / ad without spend that day). */
  unmatchedRevenue?: number;
  busy?: boolean;
  /** Small text on the right of the title, e.g. "All ads · this month". */
  caption?: string;
}

type View = 'providers' | 'accounts';
const VIEW_KEY = 'providerTable.view';
/** Account IDs shown before "Show all". */
const TOP_ACCOUNTS = 9;

const pct = (v: number | null | undefined, digits = 2) => (v === null || v === undefined ? '—' : `${formatNumber(v, digits)}%`);
const gpClass = (v: number) => (v < 0 ? 'text-loss' : 'text-revenue');

/** Pill colours per provider, in the order providers appear (largest spend first). */
const PILL = ['bg-violet/20 text-violet', 'bg-spend/20 text-spend', 'bg-azure/20 text-azure', 'bg-revenue/20 text-revenue'];

/** "DirectMax Revive 1" under Revive → "DMax 1"; keeps names short in the narrow card. */
function shortAccount(name: string, provider: string): string {
  const short = name
    .replace(new RegExp(`\\b${provider.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'), '')
    .replace(/\bDirectMax\b/i, 'DMax')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return short || name;
}

const dayLabel = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');

function readView(): View {
  try {
    return window.localStorage.getItem(VIEW_KEY) === 'accounts' ? 'accounts' : 'providers';
  } catch {
    return 'providers';
  }
}

/**
 * Ad platform provider card, beside the daily trend chart. Two views:
 *  - Providers: spend, fee, revenue and gross profit per provider, a total row and the total with fees.
 *  - Account IDs: the same per Meta ad account ID, largest spend first (top 9, then "Show all").
 * Gross profit = revenue − spend (before fee), as in the daily trend chart.
 */
export default function ProviderTable({ providers, accounts, unmatchedRevenue = 0, busy = false, caption }: Props) {
  const [view, setView] = useState<View>(readView);
  const [showAll, setShowAll] = useState(false);
  const hasAccounts = Array.isArray(accounts);
  const current: View = hasAccounts ? view : 'providers';

  const pick = (v: View) => {
    setView(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* storage unavailable: the choice lasts until reload */
    }
  };

  const totals = providers.reduce(
    (t, p) => ({
      spent: t.spent + p.amount_spent,
      fee: t.fee + p.provider_fee,
      total: t.total + p.total_with_fee,
      revenue: t.revenue + (p.revenue ?? 0),
    }),
    { spent: 0, fee: 0, total: 0, revenue: 0 },
  );
  const totalRevenue = totals.revenue + unmatchedRevenue;
  const blended = totals.spent > 0 ? (totals.fee / totals.spent) * 100 : null;

  const active = providers.filter((p) => p.amount_spent > 0);
  const idle = providers.filter((p) => p.amount_spent === 0 && !p.no_provider);
  const rows = active.length > 0 ? active : providers;

  const pillFor = new Map(rows.filter((p) => !p.no_provider).map((p, i) => [p.provider_name, PILL[i % PILL.length]]));
  const accountRows = accounts ?? [];
  const shownAccounts = showAll ? accountRows : accountRows.slice(0, TOP_ACCOUNTS);

  return (
    <section
      aria-labelledby="provider-fees-heading"
      aria-busy={busy}
      className={`flex h-full flex-col rounded-xl border border-line bg-surface p-5 transition-opacity ${busy ? 'opacity-70' : ''}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="provider-fees-heading" className="text-base font-bold text-ink">
            Ad Platform Providers
          </h2>
          <p className="mt-0.5 text-xs text-ink-3">
            {current === 'providers'
              ? 'Fee = Spend × Fee % · GP = Revenue − Spend'
              : 'Sorted by spend · hover a row for the full ID'}
          </p>
        </div>
        {hasAccounts ? (
          <div role="tablist" aria-label="Group by" className="flex shrink-0 rounded-lg border border-line bg-canvas p-0.5 text-xs">
            {(
              [
                ['providers', 'Providers'],
                ['accounts', 'Account IDs'],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={current === v}
                onClick={() => pick(v)}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  current === v ? 'bg-surface-2 font-semibold text-ink' : 'text-ink-2 hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          caption && <p className="text-xs text-ink-2">{caption}</p>
        )}
      </div>

      {providers.length === 0 ? (
        <p className="mt-4 text-sm text-ink-3">No providers recorded.</p>
      ) : current === 'providers' ? (
        <div className="mt-3 flex flex-1 flex-col">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-[0.06em] text-ink-3">
                <th scope="col" className="py-1.5 pr-2 font-medium">Provider</th>
                <th scope="col" className="py-1.5 pr-2 text-right font-medium">Spend</th>
                <th scope="col" className="py-1.5 pr-2 text-right font-medium">Fee</th>
                <th scope="col" className="py-1.5 pr-2 text-right font-medium">Revenue</th>
                <th scope="col" className="py-1.5 text-right font-medium">GP</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const zero = p.amount_spent === 0;
                const revenue = p.revenue ?? 0;
                const gp = p.gross_profit ?? revenue - p.amount_spent;
                return (
                  <tr
                    key={p.provider_name}
                    className={`border-t border-line align-top ${zero ? 'text-ink-3' : 'text-ink'}`}
                    title={`${p.provider_name}: total with fee ${formatCurrency(p.total_with_fee)} · share ${pct(p.share_pct, 1)}`}
                  >
                    <td className="py-2 pr-2">
                      <span className={`block truncate ${p.no_provider ? 'italic text-ink-2' : 'font-semibold'}`}>
                        {p.provider_name}
                      </span>
                      <span className="text-[11px] text-ink-3 tabular-nums">fee {pct(p.fee_pct)}</span>
                    </td>
                    <td className="py-2 pr-2 text-right tabular-nums whitespace-nowrap">{formatCurrency(p.amount_spent)}</td>
                    <td className="py-2 pr-2 text-right tabular-nums whitespace-nowrap">{formatCurrency(p.provider_fee)}</td>
                    <td className="py-2 pr-2 text-right tabular-nums whitespace-nowrap text-revenue">{formatCurrency(revenue)}</td>
                    <td className={`py-2 text-right tabular-nums whitespace-nowrap ${gpClass(gp)}`}>{formatCurrency(gp)}</td>
                  </tr>
                );
              })}
              {unmatchedRevenue > 0 && (
                <tr
                  className="border-t border-line align-top text-ink-2"
                  title="Purchases with no ad name, or whose ad had no spend in any account that day"
                >
                  <td className="py-2 pr-2 italic">
                    Not matched
                    <span className="block text-[11px] not-italic text-ink-3">no ad name / no spend that day</span>
                  </td>
                  <td className="py-2 pr-2 text-right text-ink-3">—</td>
                  <td className="py-2 pr-2 text-right text-ink-3">—</td>
                  <td className="py-2 pr-2 text-right tabular-nums whitespace-nowrap text-revenue">{formatCurrency(unmatchedRevenue)}</td>
                  <td className="py-2 text-right tabular-nums whitespace-nowrap text-revenue">{formatCurrency(unmatchedRevenue)}</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-line-strong font-bold text-ink">
                <td className="py-2 pr-2">
                  Total
                  <span className="block text-[11px] font-normal text-ink-3 tabular-nums" title="Blended fee rate">
                    fee {pct(blended)}
                  </span>
                </td>
                <td className="py-2 pr-2 text-right tabular-nums whitespace-nowrap">{formatCurrency(totals.spent)}</td>
                <td className="py-2 pr-2 text-right tabular-nums whitespace-nowrap">{formatCurrency(totals.fee)}</td>
                <td className="py-2 pr-2 text-right tabular-nums whitespace-nowrap text-revenue">{formatCurrency(totalRevenue)}</td>
                <td className={`py-2 text-right tabular-nums whitespace-nowrap ${gpClass(totalRevenue - totals.spent)}`}>
                  {formatCurrency(totalRevenue - totals.spent)}
                </td>
              </tr>
            </tfoot>
          </table>

          <div className="mt-auto flex items-baseline justify-between gap-3 rounded-lg bg-surface-2 px-3 py-2 text-sm">
            <span className="text-ink-2">Total spend with fees</span>
            <span className="font-bold tabular-nums text-ink">{formatCurrency(totals.total)}</span>
          </div>
          {active.length > 0 && idle.length > 0 && (
            <p className="mt-2 text-[11px] text-ink-3" title={idle.map((p) => `${p.provider_name} (${pct(p.fee_pct)})`).join(', ')}>
              +{idle.length} provider{idle.length === 1 ? '' : 's'} with no spend in this period:{' '}
              {idle.map((p) => p.provider_name).join(', ')}
            </p>
          )}
        </div>
      ) : (
        <div className="mt-3 flex flex-1 flex-col">
          {accountRows.length === 0 ? (
            <p className="text-sm text-ink-3">No account spend in this period.</p>
          ) : (
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-[0.06em] text-ink-3">
                  <th scope="col" className="py-1.5 pr-2 font-medium">Account · ID</th>
                  <th scope="col" className="py-1.5 pr-2 text-right font-medium">Spend</th>
                  <th scope="col" className="py-1.5 pr-2 text-right font-medium">Revenue</th>
                  <th scope="col" className="py-1.5 text-right font-medium">GP</th>
                </tr>
              </thead>
              <tbody>
                {shownAccounts.map((a) => {
                  const id = a.account_id;
                  const title = [
                    `${a.provider_name} · ${a.account_name}`,
                    id ? `ID ${id}` : 'no account ID',
                    a.from ? `active ${dayLabel(a.from)}${a.to && a.to !== a.from ? `–${dayLabel(a.to)}` : ''}` : '',
                    `spend ${formatCurrency(a.amount_spent)} + fee ${formatCurrency(a.provider_fee)}`,
                    `revenue ${formatCurrency(a.revenue)} · GP ${formatCurrency(a.gross_profit)}`,
                  ]
                    .filter(Boolean)
                    .join('\n');
                  return (
                    <tr key={`${a.provider_name}|${a.account_name}|${id ?? ''}`} className="border-t border-line text-ink" title={title}>
                      <td className="max-w-0 py-1.5 pr-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={`shrink-0 rounded px-1.5 text-[10px] font-bold leading-4 ${pillFor.get(a.provider_name) ?? PILL[0]}`}
                            aria-label={a.provider_name}
                          >
                            {a.provider_name.charAt(0).toUpperCase()}
                          </span>
                          <span className="truncate">{shortAccount(a.account_name, a.provider_name)}</span>
                          <span className="shrink-0 font-mono text-[11px] text-ink-3">{id ? `…${id.slice(-6)}` : '—'}</span>
                        </span>
                      </td>
                      <td className="py-1.5 pr-2 text-right tabular-nums whitespace-nowrap">{formatCompactCurrency(a.amount_spent)}</td>
                      <td className={`py-1.5 pr-2 text-right tabular-nums whitespace-nowrap ${a.revenue > 0 ? 'text-revenue' : 'text-ink-3'}`}>
                        {formatCompactCurrency(a.revenue)}
                      </td>
                      <td className={`py-1.5 text-right tabular-nums whitespace-nowrap ${gpClass(a.gross_profit)}`}>
                        {formatCompactCurrency(a.gross_profit)}
                      </td>
                    </tr>
                  );
                })}
                {(showAll || accountRows.length <= TOP_ACCOUNTS) && unmatchedRevenue > 0 && (
                  <tr
                    className="border-t border-line italic text-ink-2"
                    title="Purchases with no ad name, or whose ad had no spend in any account that day"
                  >
                    <td className="py-1.5 pr-2">Not matched</td>
                    <td className="py-1.5 pr-2 text-right not-italic text-ink-3">—</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums whitespace-nowrap text-revenue">{formatCompactCurrency(unmatchedRevenue)}</td>
                    <td className="py-1.5 text-right tabular-nums whitespace-nowrap text-revenue">{formatCompactCurrency(unmatchedRevenue)}</td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-line-strong font-bold text-ink">
                  <td className="py-2 pr-2">
                    Total · {accountRows.length} ID{accountRows.length === 1 ? '' : 's'}
                  </td>
                  <td className="py-2 pr-2 text-right tabular-nums whitespace-nowrap">{formatCompactCurrency(totals.spent)}</td>
                  <td className="py-2 pr-2 text-right tabular-nums whitespace-nowrap text-revenue">{formatCompactCurrency(totalRevenue)}</td>
                  <td className={`py-2 text-right tabular-nums whitespace-nowrap ${gpClass(totalRevenue - totals.spent)}`}>
                    {formatCompactCurrency(totalRevenue - totals.spent)}
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
          <p className="mt-2 text-[11px] text-ink-3">
            {accountRows.length > TOP_ACCOUNTS && (
              <button type="button" onClick={() => setShowAll((s) => !s)} className="font-semibold text-violet hover:underline">
                {showAll ? 'Show top 9 ▴' : `Show all ${accountRows.length} IDs ▾`}
              </button>
            )}
            {accountRows.length > TOP_ACCOUNTS && pillFor.size > 0 && ' · '}
            {[...pillFor.keys()].map((p) => `${p.charAt(0).toUpperCase()} = ${p}`).join(', ')}
          </p>
          <p className="mt-auto pt-2 text-[11px] text-ink-3">
            Revenue goes to the account that spent on the ad that day (split by spend if two did).
          </p>
        </div>
      )}
    </section>
  );
}
