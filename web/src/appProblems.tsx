import { useQuery } from '@tanstack/react-query';
import { get } from './api';
import { DataTable } from './table';
import { Chip, fmtDate, fmtTime } from './ui';

const role = (r: string) => (r ? r[0].toUpperCase() + r.slice(1).replaceAll('_', ' ') : '');
const what = (r: any) => (r.kind === 'slow' ? `Slow: ${r.message}${r.slowestMs ? ` (up to ${(r.slowestMs / 1000).toFixed(1)} s)` : ''}` : r.message);

/** Screens that broke or crawled in someone's browser, one line per problem. For the audit page (owner and admin). */
export function AppProblems() {
  const q = useQuery({ queryKey: ['client-errors'], queryFn: () => get('/client-errors') });
  return (
    <div className="space-y-2">
      <p className="text-[13px] text-muted">Screens that failed or were very slow. These records hold no patient details and are kept for 30 days.</p>
      <DataTable
        id="app-problems" label="App problems" rows={q.data?.rows ?? []} rowKey={(r: any) => `${r.kind}|${r.page}|${r.message}`} sort={{ key: 'last', dir: -1 }} pageSize={10} exportable={false}
        loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} empty={{ title: 'No app problems recorded' }}
        columns={[
          { key: 'last', label: 'Last seen', fixed: true, sort: (r: any) => r.lastAt, cell: (r: any) => <span className="whitespace-nowrap">{fmtDate(r.lastAt)}, {fmtTime(r.lastAt)}</span> },
          { key: 'screen', label: 'Screen', sort: (r: any) => r.page, cell: (r: any) => r.page },
          { key: 'what', label: 'What happened', cell: (r: any) => <div className="flex max-w-[420px] items-center gap-2"><Chip tone={r.kind === 'crash' ? 'rose' : 'amber'}>{r.kind === 'crash' ? 'Crash' : 'Slow'}</Chip><span className="truncate" title={what(r)}>{what(r)}</span></div> },
          { key: 'times', label: 'Times', align: 'right', sort: (r: any) => r.times, cell: (r: any) => r.times },
          { key: 'who', label: 'Who, by role', cell: (r: any) => <span className="text-muted">{(r.roles ?? []).map(role).filter(Boolean).join(', ') || '—'}</span> },
        ]}
      />
    </div>
  );
}
