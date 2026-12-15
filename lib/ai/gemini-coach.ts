/**
 * Gemini Call Coach & Planner (Google AI Studio free tier, @google/genai).
 *
 * Evaluates a call transcript against the event type's goals, must-ask
 * questions and the invitee's intake answers, and returns a strictly typed
 * scorecard using JSON-schema constrained output. Server only.
 */
import { GoogleGenAI, Type, type Schema } from '@google/genai';
import { requireEnv } from '@/lib/env';
import type { ActionPlanStep, GoalVerdict, MustAskCoverage } from '@/lib/types';

export const MISTAKE_CATEGORIES = [
  'Skipped must-ask question',
  'Missed qualification',
  'Over-talking',
  'Weak objection handling',
  'Vague next steps',
  'Shallow discovery',
  'Poor agenda or time control',
  'Missed buying signal',
  'Weak value articulation',
  'Other',
] as const;

export interface CoachInput {
  transcript: string;
  eventTitle: string;
  callGoals: string;
  mustAskQuestions: string[];
  intakeAnswers: Array<{ label: string; answer: string }>;
  hostName: string;
  inviteeName: string;
  durationMinutes: number;
  /** ISO date of the call, so action-plan deadlines can be concrete. */
  callDate: string;
}

export interface CoachScorecard {
  goal_achievement_score: number;
  goal_verdict: GoalVerdict;
  executive_summary: string[];
  what_went_well: string[];
  where_you_went_wrong: string[];
  what_to_ask_more: string[];
  how_to_make_it_better: string[];
  next_call_action_plan: ActionPlanStep[];
  must_ask_coverage: MustAskCoverage[];
  mistake_categories: string[];
  draft_followup_subject: string;
  draft_followup_body: string;
}

const stringList = (description: string, minItems = 0, maxItems = 8): Schema => ({
  type: Type.ARRAY,
  description,
  minItems: String(minItems),
  maxItems: String(maxItems),
  items: { type: Type.STRING },
});

const SCORECARD_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    goal_achievement_score: {
      type: Type.INTEGER,
      description: 'How fully the host achieved the stated call goals, 0-100.',
      minimum: 0,
      maximum: 100,
    },
    goal_verdict: {
      type: Type.STRING,
      format: 'enum',
      enum: ['Achieved', 'Partially Achieved', 'Missed'],
    },
    executive_summary: stringList('3-5 concise bullets describing what happened on the call.', 3, 5),
    what_went_well: stringList('Specific moments, rapport builders or discovery moves that worked. Quote or reference the moment.'),
    where_you_went_wrong: stringList(
      'Direct, unfiltered critique: missed qualification points, over-talking, weak objection handling, vague next steps, skipped must-ask questions.',
    ),
    what_to_ask_more: stringList('Exact, word-for-word high-leverage questions the host missed and must ask next.'),
    how_to_make_it_better: stringList('Concrete tactical fixes that improve this deal or situation immediately.'),
    next_call_action_plan: {
      type: Type.ARRAY,
      description: 'Prioritized step-by-step plan to close or advance the opportunity.',
      minItems: '1',
      maxItems: '8',
      items: {
        type: Type.OBJECT,
        properties: {
          priority: { type: Type.INTEGER, description: '1 = do first.' },
          action: { type: Type.STRING, description: 'A concrete, observable action.' },
          owner: { type: Type.STRING, description: 'Who does it: the host, the invitee, or a named person.' },
          timeline: { type: Type.STRING, description: 'A specific deadline, e.g. "Within 24 hours" or "By Fri 18 Dec".' },
        },
        required: ['priority', 'action', 'owner', 'timeline'],
        propertyOrdering: ['priority', 'action', 'owner', 'timeline'],
      },
    },
    must_ask_coverage: {
      type: Type.ARRAY,
      description: 'One entry per must-ask question, in the order given, using the exact question text.',
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          asked: { type: Type.BOOLEAN, description: 'True only if the host actually asked it or got a clear answer to it.' },
          evidence: { type: Type.STRING, description: 'Short quote or note proving it was asked, or how it was missed.' },
        },
        required: ['question', 'asked', 'evidence'],
        propertyOrdering: ['question', 'asked', 'evidence'],
      },
    },
    mistake_categories: {
      type: Type.ARRAY,
      description: 'Every category of mistake that occurred on this call (no duplicates). Empty if none.',
      items: { type: Type.STRING, format: 'enum', enum: [...MISTAKE_CATEGORIES] },
    },
    draft_followup_subject: { type: Type.STRING },
    draft_followup_body: {
      type: Type.STRING,
      description:
        'Ready-to-send plain-text email from the host to the invitee that naturally asks the missed questions and proposes the next step.',
    },
  },
  required: [
    'goal_achievement_score',
    'goal_verdict',
    'executive_summary',
    'what_went_well',
    'where_you_went_wrong',
    'what_to_ask_more',
    'how_to_make_it_better',
    'next_call_action_plan',
    'must_ask_coverage',
    'mistake_categories',
    'draft_followup_subject',
    'draft_followup_body',
  ],
  propertyOrdering: [
    'executive_summary',
    'must_ask_coverage',
    'what_went_well',
    'where_you_went_wrong',
    'mistake_categories',
    'what_to_ask_more',
    'how_to_make_it_better',
    'goal_achievement_score',
    'goal_verdict',
    'next_call_action_plan',
    'draft_followup_subject',
    'draft_followup_body',
  ],
};

const SYSTEM_INSTRUCTION = `You are an elite call coach reviewing a recorded call for the host who ran it. You are on the host's side, which is why you are blunt: flattery does not help them win the next call.

Rules:
- Judge the call only against the host's stated goals, must-ask questions and what the invitee said in the intake form. Do not invent goals.
- Ground every point in the transcript. Reference what was actually said (short quotes or a timestamp when available). Never fabricate events, numbers or commitments.
- "where_you_went_wrong" is a direct critique addressed to the host as "you". Name the miss, where it happened and what it cost.
- "what_to_ask_more" contains exact questions, word for word, that the host can read aloud on the next call.
- A must-ask question counts as asked only if the host asked it (in any wording) or the invitee clearly answered it. Skipped must-ask questions must appear in "where_you_went_wrong" and "what_to_ask_more".
- The action plan is prioritized, each step has one owner and a concrete deadline relative to the call date.
- The follow-up email is plain text, warm, specific to this call, under 200 words, written as the host, signed with the host's first name. It recaps value, naturally asks the most important missed questions and proposes one clear next step. No placeholders like [Name].
- Scoring: 85-100 = goals clearly achieved → "Achieved". 50-84 = meaningful progress with gaps → "Partially Achieved". 0-49 = goals not met → "Missed". The verdict must match the score band.
- If the transcript is too short or garbled to judge, say so plainly in the summary and score conservatively.`;

function buildPrompt(input: CoachInput): string {
  const mustAsk = input.mustAskQuestions.length
    ? input.mustAskQuestions.map((question, i) => `${i + 1}. ${question}`).join('\n')
    : '(none configured — return an empty must_ask_coverage array)';
  const intake = input.intakeAnswers.length
    ? input.intakeAnswers.map((a) => `- ${a.label}: ${a.answer}`).join('\n')
    : '(no intake answers)';

  return `CALL CONTEXT
Event type: ${input.eventTitle}
Scheduled length: ${input.durationMinutes} minutes
Call date: ${input.callDate}
Host (the person being coached): ${input.hostName}
Invitee: ${input.inviteeName}

CALL GOALS (what the host wanted to achieve)
${input.callGoals.trim() || '(no explicit goals configured — infer the most plausible goal from the event type and say so in the summary)'}

MUST-ASK QUESTIONS
${mustAsk}

INVITEE INTAKE ANSWERS (submitted before the call)
${intake}

TRANSCRIPT
<<<TRANSCRIPT
${input.transcript}
TRANSCRIPT>>>

Produce the coaching scorecard.`;
}

export function getGenAI(): GoogleGenAI {
  return new GoogleGenAI({ apiKey: requireEnv('GEMINI_API_KEY') });
}

export function modelChain(): string[] {
  const primary = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';
  const fallback = process.env.GEMINI_FALLBACK_MODEL?.trim() || 'gemini-2.5-flash-lite';
  return [...new Set([primary, fallback])];
}

function isRetryable(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  const message = err instanceof Error ? err.message : String(err);
  return status === 429 || (status !== undefined && status >= 500) || /overloaded|unavailable|deadline|quota|rate/i.test(message);
}

/**
 * Runs `fn` on the primary model; on quota/overload errors retries once, then
 * falls back to the lite model. Free-tier 429s are the common case this absorbs.
 */
export async function withModelFallback<T>(fn: (model: string) => Promise<T>): Promise<{ result: T; model: string }> {
  let lastError: unknown;
  for (const model of modelChain()) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return { result: await fn(model), model };
      } catch (err) {
        lastError = err;
        console.error(`[gemini] ${model} attempt ${attempt + 1} failed:`, err instanceof Error ? err.message : err);
        if (!isRetryable(err)) break;
        if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 2500));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Gemini request failed');
}

const strings = (value: unknown, max = 10): string[] =>
  Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim()).slice(0, max)
    : [];

function verdictForScore(score: number): GoalVerdict {
  if (score >= 85) return 'Achieved';
  if (score >= 50) return 'Partially Achieved';
  return 'Missed';
}

/** Defensive normalisation: the schema constrains shape, this guarantees invariants. */
export function normalizeScorecard(raw: Record<string, unknown>, mustAskQuestions: string[]): CoachScorecard {
  const score = Math.max(0, Math.min(100, Math.round(Number(raw.goal_achievement_score) || 0)));

  const plan = (Array.isArray(raw.next_call_action_plan) ? raw.next_call_action_plan : [])
    .filter((step): step is Record<string, unknown> => !!step && typeof step === 'object')
    .map((step, index) => ({
      priority: Number.isFinite(Number(step.priority)) ? Number(step.priority) : index + 1,
      action: String(step.action ?? '').trim(),
      owner: String(step.owner ?? 'Host').trim() || 'Host',
      timeline: String(step.timeline ?? '').trim() || 'This week',
    }))
    .filter((step) => step.action)
    .sort((a, b) => a.priority - b.priority)
    .map((step, index) => ({ ...step, priority: index + 1 }));

  const rawCoverage = (Array.isArray(raw.must_ask_coverage) ? raw.must_ask_coverage : []).filter(
    (c): c is Record<string, unknown> => !!c && typeof c === 'object',
  );
  // Re-key coverage to the configured questions so cross-call aggregation is exact.
  const coverage: MustAskCoverage[] = mustAskQuestions.map((question, index) => {
    const match =
      rawCoverage.find((c) => String(c.question ?? '').trim().toLowerCase() === question.trim().toLowerCase()) ??
      rawCoverage[index];
    return {
      question,
      asked: match ? match.asked === true : false,
      evidence: match ? String(match.evidence ?? '').trim() : 'Not evaluated.',
    };
  });

  const categories = [...new Set(strings(raw.mistake_categories, 12))].filter((c) =>
    (MISTAKE_CATEGORIES as readonly string[]).includes(c),
  );
  if (coverage.some((c) => !c.asked) && !categories.includes('Skipped must-ask question')) {
    categories.unshift('Skipped must-ask question');
  }

  return {
    goal_achievement_score: score,
    goal_verdict: verdictForScore(score),
    executive_summary: strings(raw.executive_summary, 5),
    what_went_well: strings(raw.what_went_well),
    where_you_went_wrong: strings(raw.where_you_went_wrong),
    what_to_ask_more: strings(raw.what_to_ask_more),
    how_to_make_it_better: strings(raw.how_to_make_it_better),
    next_call_action_plan: plan,
    must_ask_coverage: coverage,
    mistake_categories: categories,
    draft_followup_subject: String(raw.draft_followup_subject ?? '').trim() || 'Following up on our call',
    draft_followup_body: String(raw.draft_followup_body ?? '').trim(),
  };
}

export async function coachCall(input: CoachInput): Promise<{ scorecard: CoachScorecard; model: string }> {
  const ai = getGenAI();
  const prompt = buildPrompt(input);

  const { result, model } = await withModelFallback(async (modelName) => {
    const response = await ai.models.generateContent({
      model: modelName,
      contents: prompt,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: SCORECARD_SCHEMA,
        temperature: 0.3,
        maxOutputTokens: 16384,
      },
    });
    const text = response.text;
    if (!text) throw new Error('Gemini returned an empty response');
    return JSON.parse(text) as Record<string, unknown>;
  });

  return { scorecard: normalizeScorecard(result, input.mustAskQuestions), model };
}
