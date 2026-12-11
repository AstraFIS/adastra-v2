import { useEffect, useMemo, useState } from 'react';
import { adAccessApi, type CategoryRow, type CategorySource, type ProductCategory } from '@/lib/adAccess';
import { formatCurrency } from '@/lib/format';

/** '' = Auto (decided from the names). */
type Choice = ProductCategory | '';
type View = 'offer' | 'ad';
type Show = 'other' | 'mixed' | 'all';

const keyOf = (r: Pick<CategoryRow, 'kind' | 'name'>) => `${r.kind}|${r.name}`;
const CHOICES: ProductCategory[] = ['ED', 'GLP'];
const NO_OFFER = '(no offer)';

const TAG: Record<string, string> = {
  ED: 'border-azure/50 bg-azure/10 text-azure',
  GLP: 'border-revenue/50 bg-revenue/10 text-revenue',
  Other: 'border-loss/50 bg-loss/10 text-loss',
};

function Tag({ value }: { value: string }) {
  return <span className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${TAG[value] ?? TAG.Other}`}>{value}</span>;
}

const SOURCE_LABEL: Record<CategorySource, string> = { meta: 'Meta', partner: 'partner data' };

/**
 * ED / GLP per offer or per ad of one source (Meta export or partner data), for the
 * dashboards' ED / GLP filter. Auto decides from the offer and ad names; a choice here wins
 * (an ad's choice over its offer's) for that source's rows only.
 */
export default function CategoriesPanel({ source }: { source: CategorySource }) {
  const [rows, setRows] = useState<CategoryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Map<string, Choice>>(new Map());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [view, setView] = useState<View>('offer');
  const [show, setShow] = useState<Show>('all');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    setRows(null);
    setError(null);
    setDraft(new Map());
    setSelected(new Set());
    setNotice(null);
    adAccessApi
      .categories(source)
      .then((r) => setRows(r.rows))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load categories'));
  }, [source]);

  const current = (r: CategoryRow): Choice => (draft.has(keyOf(r)) ? draft.get(keyOf(r))! : (r.chosen ?? ''));
  /** The category it will have once saved (a pending choice, else what the dashboards use now). */
  const shown = (r: CategoryRow): string[] => {
    const c = current(r);
    if (c) return [c];
    if (draft.has(keyOf(r))) return [r.auto]; // set back to Auto
    return r.effective.length ? r.effective : [r.auto];
  };

  const counts = useMemo(() => {
    const c = { offer: 0, ad: 0, otherSpend: 0 };
    rows?.forEach((r) => {
      const s = shown(r);
      if (s.includes('Other')) {
        c[r.kind] += 1;
        if (r.kind === 'offer') c.otherSpend += r.spendUsd + r.revenueUsd;
      }
    });
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, draft]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? []).filter((r) => {
      if (r.kind !== view) return false;
      if (q && !r.name.toLowerCase().includes(q) && !r.offers.some((o) => o.toLowerCase().includes(q))) return false;
      const s = shown(r);
      if (show === 'other') return s.includes('Other');
      if (show === 'mixed') return s.length > 1;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, draft, view, show, search]);

  function choose(targets: CategoryRow[], value: Choice) {
    setNotice(null);
    setDraft((prev) => {
      const next = new Map(prev);
      for (const r of targets) {
        if (r.kind === 'offer' && r.name === NO_OFFER) continue;
        if ((r.chosen ?? '') === value) next.delete(keyOf(r));
        else next.set(keyOf(r), value);
      }
      return next;
    });
  }

  const allSelected = visible.length > 0 && visible.every((r) => selected.has(keyOf(r)));
  function toggleAll() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allSelected) visible.forEach((r) => next.delete(keyOf(r)));
      else visible.forEach((r) => next.add(keyOf(r)));
      return next;
    });
  }
  function toggleOne(r: CategoryRow) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(keyOf(r))) next.delete(keyOf(r));
      else next.add(keyOf(r));
      return next;
    });
  }
  function applyToSelected(value: Choice) {
    choose((rows ?? []).filter((r) => selected.has(keyOf(r))), value);
    setSelected(new Set());
  }

  async function save() {
    if (!rows || draft.size === 0) return;
    setSaving(true);
    setNotice(null);
    try {
      const items = rows
        .filter((r) => draft.has(keyOf(r)))
        .map((r) => ({ source, kind: r.kind, name: r.name, category: (draft.get(keyOf(r)) || null) as ProductCategory | null }));
      const res = await adAccessApi.saveCategories(source, items);
      setRows(res.rows);
      setDraft(new Map());
      setNotice({ tone: 'ok', text: `Saved ${items.length} change${items.length === 1 ? '' : 's'}. The ED / GLP filter uses them now.` });
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof Error ? e.message : 'Saving failed' });
    } finally {
      setSaving(false);
    }
  }

  const btn = (active: boolean) =>
    `rounded-md px-3 py-1 text-sm font-medium ${active ? 'bg-surface-2 text-ink' : 'text-ink-2 hover:text-ink'}`;

  return (
    <section aria-labelledby="categories-heading" className="rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="text-left">
          <h2 id="categories-heading" className="text-base font-bold text-ink">
            {open ? '▾' : '▸'} ED / GLP — {source === 'meta' ? 'Meta' : 'Partner data'}
          </h2>
          <p className="mt-0.5 max-w-3xl text-xs text-ink-3">
            Offers and ads as they appear in the {source === 'meta' ? 'Meta export (spend)' : 'partner data (events and revenue)'}.{' '}
            <b>Auto</b> decides from the offer and ad names; anything it can't place is <b>Other</b> and drops out when you
            filter on ED or GLP. A choice here applies to {SOURCE_LABEL[source]} rows only — an ad's choice wins over its
            offer's.
          </p>
        </button>
        <div className="flex items-center gap-3">
          {rows && (
            <span className={`text-xs ${counts.offer + counts.ad ? 'text-loss' : 'text-ink-3'}`}>
              {counts.offer + counts.ad
                ? `${counts.offer} offer${counts.offer === 1 ? '' : 's'} · ${counts.ad} ad${counts.ad === 1 ? '' : 's'} in Other`
                : 'Everything is ED or GLP'}
            </span>
          )}
          <button
            type="button"
            onClick={save}
            disabled={saving || draft.size === 0}
            className="rounded-lg bg-revenue px-4 py-1.5 text-sm font-bold text-canvas hover:brightness-110 disabled:opacity-50"
          >
            {saving ? 'Saving…' : draft.size ? `Save ${draft.size} change${draft.size === 1 ? '' : 's'}` : 'Saved'}
          </button>
        </div>
      </div>
      {notice && <p className={`mt-2 text-sm ${notice.tone === 'ok' ? 'text-revenue' : 'text-loss'}`}>{notice.text}</p>}
      {error && <p className="mt-3 text-sm text-loss">{error}</p>}
      {open && rows && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <div className="flex gap-1 rounded-lg border border-line bg-surface-2/40 p-1" role="group" aria-label="Offers or ads">
              <button type="button" className={btn(view === 'offer')} aria-pressed={view === 'offer'} onClick={() => { setView('offer'); setSelected(new Set()); }}>
                By offer
              </button>
              <button type="button" className={btn(view === 'ad')} aria-pressed={view === 'ad'} onClick={() => { setView('ad'); setSelected(new Set()); }}>
                By ad
              </button>
            </div>
            <div className="flex gap-1 rounded-lg border border-line bg-surface-2/40 p-1" role="group" aria-label="Show">
              <button type="button" className={btn(show === 'all')} aria-pressed={show === 'all'} onClick={() => setShow('all')}>
                All
              </button>
              <button type="button" className={btn(show === 'other')} aria-pressed={show === 'other'} onClick={() => setShow('other')}>
                Other only
              </button>
              <button type="button" className={btn(show === 'mixed')} aria-pressed={show === 'mixed'} onClick={() => setShow('mixed')}>
                Mixed
              </button>
            </div>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={view === 'offer' ? 'Search offer…' : 'Search ad or offer…'}
              aria-label="Search"
              className="w-full rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-sm text-ink placeholder:text-ink-3 sm:w-64"
            />
            {selected.size > 0 && (
              <div className="flex items-center gap-2 text-sm">
                <span className="text-ink-2">{selected.size} selected →</span>
                {CHOICES.map((c) => (
                  <button key={c} type="button" onClick={() => applyToSelected(c)} className={`rounded-md border px-2.5 py-1 font-semibold ${TAG[c]}`}>
                    {c}
                  </button>
                ))}
                <button type="button" onClick={() => applyToSelected('')} className="rounded-md border border-line px-2.5 py-1 text-ink-2">
                  Auto
                </button>
              </div>
            )}
            <span className="text-xs text-ink-3">Showing {visible.length}</span>
          </div>

          <div className="mt-3 max-h-[480px] overflow-auto">
            <table className="w-full min-w-[760px] border-collapse text-sm">
              <thead className="sticky top-0 bg-surface">
                <tr className="text-left text-[11px] uppercase tracking-[0.06em] text-ink-3">
                  <th className="w-8 py-2 pr-2">
                    <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select all shown" />
                  </th>
                  <th className="py-2 pr-3 font-medium">{view === 'offer' ? 'Offer' : 'Ad'}</th>
                  {view === 'ad' && <th className="py-2 pr-3 font-medium">Offer(s)</th>}
                  {source === 'meta' && <th className="py-2 pr-3 text-right font-medium">Spend</th>}
                  {source === 'partner' && <th className="py-2 pr-3 text-right font-medium">Rows</th>}
                  <th className="py-2 pr-3 text-right font-medium">Revenue</th>
                  <th className="py-2 pr-3 font-medium">Now</th>
                  <th className="py-2 font-medium">Category</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const k = keyOf(r);
                  const c = current(r);
                  const locked = r.kind === 'offer' && r.name === NO_OFFER;
                  return (
                    <tr key={k} className={`border-t border-line ${draft.has(k) ? 'bg-spend/5' : ''}`}>
                      <td className="py-1.5 pr-2">
                        <input type="checkbox" checked={selected.has(k)} onChange={() => toggleOne(r)} disabled={locked} aria-label={`Select ${r.name}`} />
                      </td>
                      <td className="max-w-[360px] truncate py-1.5 pr-3 text-ink" title={r.name}>
                        {r.name}
                        {r.rows === 0 && <span className="ml-2 text-[11px] text-ink-3">(no data)</span>}
                      </td>
                      {view === 'ad' && (
                        <td className="max-w-[280px] truncate py-1.5 pr-3 text-xs text-ink-2" title={r.offers.join(', ')}>
                          {r.offers.join(', ')}
                        </td>
                      )}
                      <td className="py-1.5 pr-3 text-right tabular-nums text-ink-2">
                        {source === 'meta' ? formatCurrency(r.spendUsd) : r.rows.toLocaleString()}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums text-ink-2">{formatCurrency(r.revenueUsd)}</td>
                      <td className="py-1.5 pr-3">
                        <span className="flex gap-1">
                          {shown(r).map((v) => (
                            <Tag key={v} value={v} />
                          ))}
                        </span>
                      </td>
                      <td className="py-1.5">
                        <select
                          value={c}
                          disabled={locked}
                          onChange={(e) => choose([r], e.target.value as Choice)}
                          aria-label={`Category for ${r.name}`}
                          title={locked ? 'Rows without an offer: set them per ad instead' : undefined}
                          className={`rounded-md border bg-surface-2 px-2 py-1 text-sm text-ink ${c ? 'border-line' : 'border-line/60 text-ink-2'}`}
                        >
                          <option value="">Auto ({r.auto})</option>
                          {CHOICES.map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-4 text-center text-sm text-ink-3">
                      Nothing to show.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
