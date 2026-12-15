import Link from 'next/link';
import { EmptyState, PipelineBadge, ScoreBadge, StatusBadge } from '@/components/dashboard/ui';
import { formatDateTimeShort } from '@/lib/scheduling/timezone';
import { getSessionProfile } from '@/lib/supabase/server';
import { one, type Booking, type MeetingArtifact } from '@/lib/types';

type Row = Booking & {
  event_types: { title: string } | null;
  meeting_artifacts: Pick<MeetingArtifact, 'processing_status' | 'goal_achievement_score' | 'goal_verdict'> | null;
};

const FILTERS = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
  { key: 'cancelled', label: 'Cancelled' },
] as const;

export default async function MeetingsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view: rawView } = await searchParams;
  const view = FILTERS.some((f) => f.key === rawView) ? (rawView as (typeof FILTERS)[number]['key']) : 'upcoming';
  const { supabase, profile } = await getSessionProfile();
  if (!profile) return null;

  const now = new Date().toISOString();
  let query = supabase
    .from('bookings')
    .select('*, event_types(title), meeting_artifacts(processing_status, goal_achievement_score, goal_verdict)')
    .limit(100);
  if (view === 'upcoming') query = query.neq('status', 'cancelled').gte('end_time_utc', now).order('start_time_utc');
  else if (view === 'past') query = query.neq('status', 'cancelled').lt('end_time_utc', now).order('start_time_utc', { ascending: false });
  else query = query.eq('status', 'cancelled').order('start_time_utc', { ascending: false });

  const { data } = await query;
  const rows = (data ?? []) as unknown as Row[];

  return (
    <div className="space-y-6">
      <h1 className="page-title">Meetings</h1>
      <nav className="flex gap-1" aria-label="Meeting filters">
        {FILTERS.map((filter) => (
          <Link
            key={filter.key}
            href={`/dashboard/meetings?view=${filter.key}`}
            aria-current={view === filter.key ? 'page' : undefined}
            className={`rounded-lg px-3 py-1.5 text-sm ${view === filter.key ? 'bg-brand-50 font-semibold text-brand-700' : 'text-slate-600 hover:bg-slate-100'}`}
          >
            {filter.label}
          </Link>
        ))}
      </nav>

      {rows.length ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">Invitee</th>
                <th className="px-4 py-2 font-medium">Event</th>
                <th className="px-4 py-2 font-medium">When</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Call coach</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {rows.map((row) => {
                const artifact = one(row.meeting_artifacts);
                return (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link href={`/dashboard/meetings/${row.id}`} className="font-medium text-brand-700 hover:underline">
                        {row.invitee_name}
                      </Link>
                      <div className="text-xs text-slate-500">{row.invitee_email}</div>
                    </td>
                    <td className="px-4 py-3">{row.event_types?.title}</td>
                    <td className="whitespace-nowrap px-4 py-3">{formatDateTimeShort(row.start_time_utc, profile.timezone)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={row.status} />
                    </td>
                    <td className="px-4 py-3">
                      {artifact?.processing_status === 'completed' ? (
                        <ScoreBadge score={artifact.goal_achievement_score} verdict={artifact.goal_verdict} />
                      ) : artifact ? (
                        <PipelineBadge status={artifact.processing_status} />
                      ) : (
                        <span className="text-xs text-slate-400">No recording</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title={`No ${view} meetings`} />
      )}
    </div>
  );
}
