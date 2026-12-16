import { Link } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { hidesFinancials } from '@/lib/access';
import { formatCurrency, formatDate, formatInteger } from '@/lib/format';
import { PLATFORM_ICONS, type PlatformSummary } from '@/types/platforms';

const CATEGORY_STYLE: Record<string, string> = {
  ED: 'border-azure/50 bg-azure/10 text-azure',
  GLP: 'border-revenue/50 bg-revenue/10 text-revenue',
  Other: 'border-loss/50 bg-loss/10 text-loss',
};

interface Props {
  platform: PlatformSummary;
}

export default function PlatformCard({ platform }: Props) {
  const hideMoney = hidesFinancials(useAuth().user);
  const icon = PLATFORM_ICONS[platform.id];

  if (!platform.connected || !platform.metrics) {
    return (
      <section className="flex flex-col rounded-xl border border-line bg-surface p-7">
        <div className="flex items-start justify-between gap-4">
          <h3 className="flex items-center gap-3 text-xl font-bold text-ink-3">
            <span aria-hidden="true" className="opacity-60">{icon}</span>
            {platform.name}
          </h3>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 py-1 text-xs font-medium text-ink-3">
            <span aria-hidden="true">🔒</span>
            Not yet connected
          </span>
        </div>

        <div className="hatch mt-7 flex h-40 items-center justify-center rounded-lg">
          <span className="rounded bg-surface/90 px-3 py-1 text-sm text-ink-3">
            No data connection yet
          </span>
        </div>

        <button
          type="button"
          disabled
          className="mt-6 w-full cursor-not-allowed rounded-lg border border-line bg-surface-2 py-3 text-base font-semibold text-ink-3"
        >
          Coming Soon
        </button>
      </section>
    );
  }

  const m = platform.metrics;
  const split = (m.byCategory ?? []).filter((c) => (c.spend ?? 0) !== 0 || c.revenue !== 0);
  const allRows: { label: string; value: string; tone?: string; money?: boolean }[] = [
    { label: 'Total Spend', value: formatCurrency(m.spend), money: true },
    { label: 'Total Revenue', value: formatCurrency(m.revenue), money: true },
    { label: 'Net Profit', value: formatCurrency(m.netProfit), tone: m.netProfit < 0 ? 'text-loss' : 'text-revenue', money: true },
    { label: 'Active Ads', value: formatInteger(m.activeAds) },
  ];
  const rows = hideMoney ? allRows.filter((r) => !r.money) : allRows;

  return (
    <section className="flex flex-col rounded-xl border border-line bg-surface p-7">
      <h3 className="flex items-center gap-3 text-xl font-bold text-ink">
        <span aria-hidden="true">{icon}</span>
        {platform.name}
      </h3>

      <p className="mt-1 text-xs text-ink-3">
        {m.dataThrough ? `Data through ${formatDate(m.dataThrough, 'medium')}` : 'No data for this month yet'}
      </p>

      <dl className="mt-5 flex-1 space-y-2 pb-8 text-base">
        {rows.map((row) => (
          <div key={row.label} className="flex gap-1.5">
            <dt className="text-ink-2">{row.label}:</dt>
            <dd className={`font-bold tabular-nums ${row.tone ?? 'text-ink'}`}>{row.value}</dd>
          </div>
        ))}
      </dl>

      {split.length > 0 && !hideMoney && (
        <table className="-mt-4 mb-6 w-full border-collapse text-sm" aria-label={`${platform.name} by ED and GLP`}>
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-[0.06em] text-ink-3">
              <th className="py-1 pr-2 font-medium">By category</th>
              {!hideMoney && <th className="py-1 pr-2 text-right font-medium">Spend</th>}
              <th className="py-1 pr-2 text-right font-medium">Revenue</th>
              {!hideMoney && <th className="py-1 text-right font-medium">Net profit</th>}
            </tr>
          </thead>
          <tbody>
            {split.map((c) => (
              <tr key={c.category} className="border-t border-line">
                <td className="py-1.5 pr-2">
                  <span className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${CATEGORY_STYLE[c.category] ?? CATEGORY_STYLE.Other}`}>
                    {c.category}
                  </span>
                </td>
                {!hideMoney && <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums text-ink">{formatCurrency(c.spend)}</td>}
                <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums text-ink">{formatCurrency(c.revenue)}</td>
                {!hideMoney && (
                  <td className={`whitespace-nowrap py-1.5 text-right font-semibold tabular-nums ${c.netProfit < 0 ? 'text-loss' : 'text-revenue'}`}>
                    {formatCurrency(c.netProfit)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Link
        to={`/platforms/${platform.id}`}
        className="block w-full rounded-lg bg-revenue py-3 text-center text-base font-bold text-canvas transition-colors hover:brightness-110"
      >
        Open Full {platform.name} Dashboard →
      </Link>
    </section>
  );
}
