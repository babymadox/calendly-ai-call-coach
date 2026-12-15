import type { BookingStatus, GoalVerdict, ProcessingStatus } from '@/lib/types';

const STATUS_STYLE: Record<BookingStatus, string> = {
  confirmed: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  rescheduled: 'border-sky-200 bg-sky-50 text-sky-800',
  cancelled: 'border-red-200 bg-red-50 text-red-800',
  completed: 'border-slate-200 bg-slate-100 text-slate-700',
};

export function StatusBadge({ status }: { status: BookingStatus }) {
  return <span className={`badge capitalize ${STATUS_STYLE[status]}`}>{status}</span>;
}

export function scoreTone(score: number | null | undefined): string {
  if (score == null) return 'border-slate-200 bg-slate-100 text-slate-600';
  if (score >= 85) return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  if (score >= 50) return 'border-amber-200 bg-amber-50 text-amber-900';
  return 'border-red-200 bg-red-50 text-red-800';
}

export function ScoreBadge({ score, verdict }: { score: number | null; verdict?: GoalVerdict | null }) {
  if (score == null) return null;
  return (
    <span className={`badge ${scoreTone(score)}`}>
      {score}/100{verdict ? ` · ${verdict}` : ''}
    </span>
  );
}

const PIPELINE_LABEL: Record<ProcessingStatus, string> = {
  pending: 'Queued',
  uploading: 'Uploading',
  transcribing: 'Transcribing',
  analyzing: 'Coaching',
  completed: 'Analyzed',
  failed: 'Failed',
};

export function PipelineBadge({ status }: { status: ProcessingStatus }) {
  const tone =
    status === 'completed'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : status === 'failed'
        ? 'border-red-200 bg-red-50 text-red-800'
        : 'border-sky-200 bg-sky-50 text-sky-800';
  return <span className={`badge ${tone}`}>{PIPELINE_LABEL[status]}</span>;
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="card text-center">
      <p className="font-medium text-slate-800">{title}</p>
      {children && <div className="mt-1 text-sm text-slate-600">{children}</div>}
    </div>
  );
}
