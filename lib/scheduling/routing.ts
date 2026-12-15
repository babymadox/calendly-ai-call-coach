/**
 * Intake form logic shared by the booking UI and the server:
 * conditional visibility (`show_if`) and qualification / routing rules.
 */
import type { CustomQuestion, RoutingRule } from '@/lib/types';

export type Answers = Record<string, string>;

const norm = (value: string | undefined) => (value ?? '').trim().toLowerCase();

/** Checkbox answers are stored as "a, b, c"; a rule matches any ticked value. */
function answerMatches(answer: string | undefined, expected: string): boolean {
  const want = norm(expected);
  if (!want) return false;
  const have = norm(answer);
  return have === want || have.split(',').map((part) => part.trim()).includes(want);
}

export function isQuestionVisible(question: CustomQuestion, answers: Answers): boolean {
  const cond = question.show_if;
  if (!cond || !cond.question_id) return true;
  return answerMatches(answers[cond.question_id], cond.equals);
}

export function visibleQuestions(questions: CustomQuestion[], answers: Answers): CustomQuestion[] {
  return questions.filter((q) => isQuestionVisible(q, answers));
}

export interface RoutingOutcome {
  action: 'proceed' | 'disqualify' | 'redirect';
  message?: string;
  redirect_url?: string;
  question_id?: string;
}

/** First matching rule on a visible question wins. */
export function evaluateRouting(questions: CustomQuestion[], answers: Answers): RoutingOutcome {
  for (const question of visibleQuestions(questions, answers)) {
    const rule: RoutingRule | undefined = (question.routing ?? []).find((r) =>
      answerMatches(answers[question.id], r.equals),
    );
    if (!rule) continue;
    if (rule.action === 'redirect' && rule.redirect_url) {
      return {
        action: 'redirect',
        redirect_url: rule.redirect_url,
        message: rule.message || 'There is a better option for you — continue here.',
        question_id: question.id,
      };
    }
    return {
      action: 'disqualify',
      message: rule.message || 'Thanks for your interest. Based on your answers this call is not the right fit.',
      question_id: question.id,
    };
  }
  return { action: 'proceed' };
}

/** Labels of required, visible questions that have no answer. */
export function missingRequired(questions: CustomQuestion[], answers: Answers): string[] {
  return visibleQuestions(questions, answers)
    .filter((q) => q.required && !norm(answers[q.id]))
    .map((q) => q.label);
}

/** Drop answers to unknown or hidden questions and trim values. */
export function sanitizeAnswers(questions: CustomQuestion[], raw: unknown): Answers {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const flat: Answers = {};
  for (const q of questions) {
    const value = input[q.id];
    if (typeof value === 'string' && value.trim()) flat[q.id] = value.trim().slice(0, 4000);
  }
  const clean: Answers = {};
  for (const q of visibleQuestions(questions, flat)) {
    if (flat[q.id]) clean[q.id] = flat[q.id];
  }
  return clean;
}

/** Human-readable "Question: answer" pairs for emails and the AI coach. */
export function labelledAnswers(questions: CustomQuestion[], answers: Answers): Array<{ label: string; answer: string }> {
  const out: Array<{ label: string; answer: string }> = [];
  for (const q of questions) {
    if (answers?.[q.id]) out.push({ label: q.label, answer: answers[q.id] });
  }
  return out;
}
