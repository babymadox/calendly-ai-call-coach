import Link from 'next/link';
import { EmptyState, ScoreBadge, scoreTone } from '@/components/dashboard/ui';
import { formatDateTimeShort } from '@/lib/scheduling/timezone';
import { getSessionProfile } from '@/lib/supabase/server';
import { one, type MeetingArtifact } from '@/lib/types';

type Row = Pick<
  MeetingArtifact,
  | 'id'
  | 'booking_id'
  | 'goal_achievement_score'
  | 'goal_verdict'
  | 'where_you_went_wrong'
  | 'must_ask_coverage'
  | 'mistake_categories'
  | 'created_at'
> & {
  bookings: { invitee_name: string; start_time_utc: string; event_type_id: string; event_types: { title: string } | null } | null;
};

/** A plain proportional bar; the value is always printed next to it. */
function Bar({ fraction, className }: { fraction: number; className: string }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden>
      <div className={`h-full rounded-full ${className}`} style={{ width: `${Math.max(2, Math.round(fraction * 100))}%` }} />
    </div>
  );
}

const barTone = (score: number) => (score >= 85 ? 'bg-emerald-500' : score >= 50 ? 'bg-amber-500' : 'bg-red-500');

/** Cross-call insights: goal score by event type, recurring mistakes, skipped must-asks. */
export default async function InsightsPage() {
  const { supabase, profile } = await getSessionProfile();
  if (!profile) return null;

  const { data } = await supabase
    .from('meeting_artifacts')
    .select(
      'id, booking_id, goal_achievement_score, goal_verdict, where_you_went_wrong, must_ask_coverage, mistake_categories, created_at, bookings(invitee_name, start_time_utc, event_type_id, event_types(title))',
    )
    .eq('processing_status', 'completed')
    .order('created_at', { ascending: false })
    .limit(300);

  const rows = ((data ?? []) as unknown as Row[]).map((row) => {
    const booking = one(row.bookings);
    return { ...row, booking, eventTitle: one(booking?.event_types)?.title ?? 'Unknown event type' };
  });

  if (!rows.length) {
    return (
      <div className="space-y-6">
        <h1 className="page-title">Insights</h1>
        <EmptyState title="No analyzed calls yet">
          Record or upload a call from any meeting page. Trends appear here once the first scorecard is ready.
        </EmptyState>
      </div>
    );
  }

  const scores = rows.map((r) => r.goal_achievement_score ?? 0);
  const average = Math.round(scores.reduce((sum, s) => sum + s, 0) / scores.length);
  const verdicts = { Achieved: 0, 'Partially Achieved': 0, Missed: 0 };
  for (const row of rows) if (row.goal_verdict) verdicts[row.goal_verdict]++;

  // Average goal score by event type
  const byType = new Map<string, { title: string; total: number; count: number }>();
  for (const row of rows) {
    const key = row.booking?.event_type_id ?? 'unknown';
    const entry = byType.get(key) ?? { title: row.eventTitle, total: 0, count: 0 };
    entry.total += row.goal_achievement_score ?? 0;
    entry.count++;
    byType.set(key, entry);
  }
  const typeStats = [...byType.values()]
    .map((entry) => ({ ...entry, average: Math.round(entry.total / entry.count) }))
    .sort((a, b) => b.count - a.count);

  // Top recurring mistakes (model-assigned categories), with the latest concrete example
  const mistakes = new Map<string, { count: number; example: string; bookingId: string }>();
  for (const row of rows) {
    for (const category of new Set(row.mistake_categories ?? [])) {
      const entry = mistakes.get(category);
      if (entry) entry.count++;
      else mistakes.set(category, { count: 1, example: row.where_you_went_wrong?.[0] ?? '', bookingId: row.booking_id });
    }
  }
  const mistakeStats = [...mistakes.entries()].map(([category, v]) => ({ category, ...v })).sort((a, b) => b.count - a.count);

  // Most frequently skipped must-ask questions
  const mustAsk = new Map<string, { evaluated: number; skipped: number }>();
  for (const row of rows) {
    for (const item of row.must_ask_coverage ?? []) {
      const entry = mustAsk.get(item.question) ?? { evaluated: 0, skipped: 0 };
      entry.evaluated++;
      if (!item.asked) entry.skipped++;
      mustAsk.set(item.question, entry);
    }
  }
  const skippedStats = [...mustAsk.entries()]
    .map(([question, v]) => ({ question, ...v, rate: v.skipped / v.evaluated }))
    .filter((entry) => entry.skipped > 0)
    .sort((a, b) => b.skipped - a.skipped || b.rate - a.rate);

  const stat = (label: string, value: React.ReactNode, tone = '') => (
    <div className={`rounded-xl border p-4 ${tone || 'border-slate-200 bg-white'}`}>
      <div className="text-xs uppercase tracking-wide opacity-70">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Insights</h1>
        <p className="mt-1 text-sm text-slate-600">Across your {rows.length} most recent analyzed calls.</p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stat('Average goal score', `${average}/100`, scoreTone(average))}
        {stat('Achieved', verdicts.Achieved)}
        {stat('Partially achieved', verdicts['Partially Achieved'])}
        {stat('Missed', verdicts.Missed)}
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="card">
          <h2 className="section-title">Average goal score by event type</h2>
          <ul className="mt-4 space-y-4">
            {typeStats.map((entry) => (
              <li key={entry.title}>
                <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate font-medium">{entry.title}</span>
                  <span className="shrink-0 tabular-nums text-slate-600">
                    <span className="font-semibold text-slate-900">{entry.average}</span>/100 · {entry.count} call{entry.count === 1 ? '' : 's'}
                  </span>
                </div>
                <Bar fraction={entry.average / 100} className={barTone(entry.average)} />
              </li>
            ))}
          </ul>
        </section>

        <section className="card">
          <h2 className="section-title">Most frequently skipped must-ask questions</h2>
          {skippedStats.length ? (
            <ul className="mt-4 space-y-4">
              {skippedStats.slice(0, 8).map((entry) => (
                <li key={entry.question}>
                  <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-medium">{entry.question}</span>
                    <span className="shrink-0 tabular-nums text-slate-600">
                      skipped <span className="font-semibold text-slate-900">{entry.skipped}</span> of {entry.evaluated} ({Math.round(entry.rate * 100)}%)
                    </span>
                  </div>
                  <Bar fraction={entry.rate} className="bg-red-500" />
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-slate-600">
              {mustAsk.size ? 'You covered every must-ask question on every analyzed call.' : 'Add must-ask questions to an event type to track them here.'}
            </p>
          )}
        </section>

        <section className="card xl:col-span-2">
          <h2 className="section-title">Top recurring mistakes</h2>
          {mistakeStats.length ? (
            <ul className="mt-4 grid gap-x-8 gap-y-4 lg:grid-cols-2">
              {mistakeStats.map((entry) => (
                <li key={entry.category}>
                  <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-medium">{entry.category}</span>
                    <span className="shrink-0 tabular-nums text-slate-600">
                      <span className="font-semibold text-slate-900">{entry.count}</span> of {rows.length} calls
                    </span>
                  </div>
                  <Bar fraction={entry.count / rows.length} className="bg-slate-500" />
                  {entry.example && (
                    <p className="mt-1 line-clamp-2 text-xs text-slate-600">
                      Latest:{' '}
                      <Link className="hover:underline" href={`/dashboard/meetings/${entry.bookingId}`}>
                        {entry.example}
                      </Link>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-slate-600">No recurring mistakes flagged yet.</p>
          )}
        </section>
      </div>

      <section className="card">
        <h2 className="section-title">Recent scorecards</h2>
        <ul className="mt-3 divide-y divide-slate-200">
          {rows.slice(0, 12).map((row) => (
            <li key={row.id}>
              <Link href={`/dashboard/meetings/${row.booking_id}`} className="flex items-center justify-between gap-3 py-2 text-sm hover:bg-slate-50">
                <span className="min-w-0 truncate">
                  <span className="font-medium">{row.booking?.invitee_name ?? 'Unknown'}</span>
                  <span className="text-slate-500">
                    {' '}
                    · {row.eventTitle}
                    {row.booking ? ` · ${formatDateTimeShort(row.booking.start_time_utc, profile.timezone)}` : ''}
                  </span>
                </span>
                <ScoreBadge score={row.goal_achievement_score} verdict={row.goal_verdict} />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
