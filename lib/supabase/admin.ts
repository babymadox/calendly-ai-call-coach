import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { requireEnv } from '@/lib/env';

let cached: SupabaseClient | null = null;

/**
 * Service-role client. Bypasses RLS — only import from server code
 * (route handlers, server components, lib/*). Never from a client component.
 */
export function createAdminClient(): SupabaseClient {
  if (!cached) {
    cached = createClient(requireEnv('NEXT_PUBLIC_SUPABASE_URL'), requireEnv('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cached;
}
