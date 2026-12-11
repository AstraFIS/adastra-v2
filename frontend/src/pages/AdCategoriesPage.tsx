import { useSearchParams } from 'react-router-dom';
import AdGroupsViewSwitch from '@/components/AdGroupsViewSwitch';
import CategoriesPanel from '@/components/CategoriesPanel';
import type { CategorySource } from '@/lib/adAccess';

const SOURCES: { value: CategorySource; label: string }[] = [
  { value: 'meta', label: 'Meta' },
  { value: 'partner', label: 'Partner data' },
];

/**
 * ED / GLP per offer or ad, separately for the Meta export and for partner data, so every
 * row lands under ED or GLP on the dashboards' Category filter.
 */
export default function AdCategoriesPage() {
  const [params, setParams] = useSearchParams();
  const source: CategorySource = params.get('source') === 'partner' ? 'partner' : 'meta';

  return (
    <div className="space-y-6 pb-24">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.12em] text-ink-3">Administration</p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-ink md:text-4xl">ED / GLP</h1>
          <p className="mt-2 max-w-3xl text-base text-ink-2">
            Choose whether each offer or ad is ED or GLP. The dashboards' Category filter uses this, so nothing drops out
            when you pick ED, GLP or both. Meta rows (spend) and partner rows (events and revenue) are set separately.
          </p>
        </div>
        <AdGroupsViewSwitch current="categories" />
      </header>

      <nav aria-label="Data source" className="inline-flex rounded-xl border border-line bg-surface p-1">
        {SOURCES.map((s) => {
          const active = s.value === source;
          return (
            <button
              key={s.value}
              type="button"
              aria-pressed={active}
              onClick={() => setParams(s.value === 'meta' ? {} : { source: s.value })}
              className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                active ? 'bg-surface-2 text-ink shadow-sm ring-1 ring-line-strong' : 'text-ink-3 hover:text-ink'
              }`}
            >
              {s.label}
            </button>
          );
        })}
      </nav>

      <CategoriesPanel source={source} />
    </div>
  );
}
