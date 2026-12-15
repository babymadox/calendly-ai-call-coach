/**
 * Kicks off /api/meetings/analyze for an artifact without the caller waiting
 * on the result. Call it inside `after()` so the invocation outlives the
 * response on Vercel.
 */
import { getAppUrl } from '@/lib/env';
import { analyzeArtifact } from './analyze';

export async function triggerAnalysis(artifactId: string, req?: Request): Promise<void> {
  const secret = process.env.CRON_SECRET;
  try {
    if (secret) {
      // A separate invocation gets its own full time budget for long recordings.
      const res = await fetch(`${getAppUrl(req)}/api/meetings/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
        body: JSON.stringify({ artifact_id: artifactId }),
      });
      if (res.ok || res.status === 409 || res.status === 422) return;
      console.error(`[trigger] analyze route returned ${res.status}; running inline instead`);
    }
    await analyzeArtifact(artifactId);
  } catch (err) {
    console.error('[trigger] analysis trigger failed', err);
  }
}
