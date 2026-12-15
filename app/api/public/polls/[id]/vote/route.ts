import { NextResponse } from 'next/server';
import { isUuid, readJson } from '@/lib/api/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Poll } from '@/lib/types';

const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

/** Sign-in-free voting. Re-submitting with the same email replaces that voter's choices. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Poll not found.' }, { status: 404 });

  const body = await readJson(req);
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 120) : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const optionIds = Array.isArray(body?.option_ids) ? body.option_ids.filter((v): v is string => typeof v === 'string') : [];
  if (!name || !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: 'Your name and a valid email are required.' }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data } = await admin.from('polls').select('*').eq('id', id).maybeSingle();
  const poll = data as Poll | null;
  if (!poll) return NextResponse.json({ error: 'Poll not found.' }, { status: 404 });
  if (poll.status !== 'open') return NextResponse.json({ error: 'This poll is closed.' }, { status: 409 });

  const valid = new Set(poll.options.map((option) => option.id));
  const chosen = [...new Set(optionIds)].filter((optionId) => valid.has(optionId));
  if (!chosen.length) return NextResponse.json({ error: 'Pick at least one time that works for you.' }, { status: 400 });

  const { error: deleteError } = await admin.from('poll_votes').delete().eq('poll_id', id).eq('voter_email', email);
  if (deleteError) return NextResponse.json({ error: 'Could not save your vote.' }, { status: 500 });
  const { error } = await admin
    .from('poll_votes')
    .insert(chosen.map((optionId) => ({ poll_id: id, option_id: optionId, voter_name: name, voter_email: email })));
  if (error) return NextResponse.json({ error: 'Could not save your vote.' }, { status: 500 });

  return NextResponse.json({ ok: true, votes: chosen.length });
}
