import Link from 'next/link';
import CopyButton from '@/components/dashboard/CopyButton';
import { EmptyState, PipelineBadge, ScoreBadge, StatusBadge } from '@/components/dashboard/ui';
import { getAppUrl } from '@/lib/env';
import { formatDateTimeShort } from '@/lib/scheduling/timezone';
import { getSessionProfile } from '@/lib/supabase/server';
import { ACTIVE_BOOKING_STATUSES, one, type Booking, type MeetingArtifact } from '@/lib/types';

type Row = Booking & {
  event_types: { title: string } | null;
  meeting_artifacts: Pick<MeetingArtifact, 'processing_status' | 'goal_achievement_score' | 'goal_verdict'> | null;
};

const SELECT = '*, event_types(title), meeting_artifacts(processing_status, goal_achievement_score, goal_verdict)';

export default async function DashboardHome() {
  const { supabase, profile } = await getSessionProfile();
  if (!profile) return null;
  const now = new Date().toISOString();

  const [upcomingRes, recentRes, eventTypesRes] = await Promise.all([
    supabase
      .from('bookings')
      .select(SELECT)
      .in('status', ACTIVE_BOOKING_STATUSES)
      .gte('end_time_utc', now)
      .order('start_time_utc')
      .limit(8),
    supabase.from('bookings').select(SELECT).lt('end_time_utc', now).neq('status', 'cancelled').order('start_time_utc', { ascending: false }).limit(6),
    supabase.from('event_types').select('id, title, slug, duration_minutes, is_active').order('created_at'),
  ]);
  const upcoming = (upcomingRes.data ?? []) as unknown as Row[];
  const recent = (recentRes.data ?? []) as unknown as Row[];
  const eventTypes = eventTypesRes.data ?? [];
  const publicUrl = `${getAppUrl()}/${profile.username}`;

  const renderRow = (row: Row) => {
    const artifact = one(row.meeting_artifacts);
    return (
    <li key={row.id}>
      <Link href={`/dashboard/meetings/${row.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{row.invitee_name}</div>
          <div className="truncate text-xs text-slate-500">
            {row.event_types?.title} · {formatDateTimeShort(row.start_time_utc, profile.timezone)}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {artifact?.processing_status === 'completed' ? (
            <ScoreBadge score={artifact.goal_achievement_score} verdict={artifact.goal_verdict} />
          ) : artifact ? (
            <PipelineBadge status={artifact.processing_status} />
          ) : (
            <StatusBadge status={row.status} />
          )}
        </div>
      </Link>
    </li>
    );
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="page-title">Welcome{profile.full_name ? `, ${profile.full_name.split(' ')[0]}` : ''}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <span>Your booking page:</span>
          <a href={publicUrl} target="_blank" className="font-medium text-brand-600 hover:underline">
            {publicUrl}
          </a>
          <CopyButton text={publicUrl} />
        </div>
      </div>

      {!eventTypes.length && (
        <EmptyState title="Create your first event type">
          Define a meeting, its call goals and must-ask questions.{' '}
          <Link className="font-medium text-brand-600 underline" href="/dashboard/event-types">
            Create an event type
          </Link>
        </EmptyState>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <h2 className="section-title mb-3">Upcoming meetings</h2>
          {upcoming.length ? (
            <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">{upcoming.map(renderRow)}</ul>
          ) : (
            <EmptyState title="Nothing scheduled">Share your booking link to get meetings on the calendar.</EmptyState>
          )}
        </section>
        <section>
          <h2 className="section-title mb-3">Recent calls</h2>
          {recent.length ? (
            <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">{recent.map(renderRow)}</ul>
          ) : (
            <EmptyState title="No past calls yet">Record a call to get your first scorecard.</EmptyState>
          )}
        </section>
      </div>
    </div>
  );
}
