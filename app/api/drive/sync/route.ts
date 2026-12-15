// Dashboard alias for the "Sync Drive now" button (same handler, session auth).
import { POST as syncRecordings } from '../../cron/sync-recordings/route';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(req: Request) {
  return syncRecordings(req);
}
