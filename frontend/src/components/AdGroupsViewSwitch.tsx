import { Link } from 'react-router-dom';

const VIEWS = [
  { path: '/ad-access', label: 'Ad groups', key: 'groups' },
  { path: '/ad-access/categories', label: 'ED / GLP', key: 'categories' },
] as const;

/** Switch between the Ad groups page and the ED / GLP page (same look as the Facebook view switch). */
export default function AdGroupsViewSwitch({ current }: { current: (typeof VIEWS)[number]['key'] }) {
  return (
    <nav aria-label="Ad groups view" className="inline-flex rounded-xl border border-line bg-surface p-1">
      {VIEWS.map((v) => {
        const active = v.key === current;
        return (
          <Link
            key={v.path}
            to={v.path}
            aria-current={active ? 'page' : undefined}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              active ? 'bg-surface-2 text-ink shadow-sm ring-1 ring-line-strong' : 'text-ink-3 hover:text-ink'
            }`}
          >
            {v.label}
          </Link>
        );
      })}
    </nav>
  );
}
