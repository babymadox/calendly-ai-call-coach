import AvailabilityEditor from '@/components/dashboard/AvailabilityEditor';
import { localDateString } from '@/lib/scheduling/timezone';
import { getSessionProfile } from '@/lib/supabase/server';
import type { AvailabilityRule, DateOverride } from '@/lib/types';

export default async function AvailabilityPage() {
  const { supabase, profile } = await getSessionProfile();
  if (!profile) return null;
  const today = localDateString(new Date(), profile.timezone);

  const [rules, overrides] = await Promise.all([
    supabase.from('availability_rules').select('*').order('day_of_week').order('start_time'),
    supabase.from('date_overrides').select('*').gte('override_date', today).order('override_date'),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Availability</h1>
        <p className="mt-1 text-sm text-slate-600">
          Times are in your timezone ({profile.timezone.replace(/_/g, ' ')}). Busy events on your Google Calendar are
          removed automatically.
        </p>
      </div>
      <AvailabilityEditor
        hostId={profile.id}
        today={today}
        initialRules={(rules.data ?? []) as AvailabilityRule[]}
        initialOverrides={(overrides.data ?? []) as DateOverride[]}
      />
    </div>
  );
}
