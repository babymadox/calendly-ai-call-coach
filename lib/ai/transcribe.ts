/**
 * Audio → transcript.
 *   1. Groq whisper-large-v3 (free tier) when GROQ_API_KEY is set and the file fits (≤ 25 MB).
 *   2. Otherwise the Gemini File API: upload, transcribe, then delete the temporary file.
 * Server only.
 */
import { createPartFromUri, FileState } from '@google/genai';
import { getGenAI, withModelFallback } from './gemini-coach';

const GROQ_MAX_BYTES = 25 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 300 * 1024 * 1024;

export interface TranscriptResult {
  text: string;
  /** e.g. "groq:whisper-large-v3" or "gemini-2.5-flash" */
  engine: string;
}

const clock = (seconds: number) => {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

async function transcribeWithGroq(audio: Blob, filename: string): Promise<string> {
  const form = new FormData();
  form.append('file', audio, filename);
  form.append('model', 'whisper-large-v3');
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');

  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    body: form,
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`Groq transcription failed (${res.status}): ${(await res.text()).slice(0, 300)}`);

  const data = (await res.json()) as { text?: string; segments?: Array<{ start: number; text: string }> };
  if (data.segments?.length) {
    // Merge Whisper's short segments into ~30 s paragraphs with a timestamp each.
    const lines: string[] = [];
    let blockStart = data.segments[0].start;
    let buffer: string[] = [];
    for (const segment of data.segments) {
      if (buffer.length && segment.start - blockStart >= 30) {
        lines.push(`[${clock(blockStart)}] ${buffer.join(' ')}`);
        buffer = [];
        blockStart = segment.start;
      }
      buffer.push(segment.text.trim());
    }
    if (buffer.length) lines.push(`[${clock(blockStart)}] ${buffer.join(' ')}`);
    return lines.join('\n');
  }
  return (data.text ?? '').trim();
}

const GEMINI_TRANSCRIBE_PROMPT = `Transcribe this call recording verbatim in its original language.

Format:
- Start a new line whenever the speaker changes.
- Begin every line with a timestamp and a speaker label, like "[03:15] Host:" or "[03:42] Invitee:".
- The host is the person running the call (asking most questions, steering the agenda). If you cannot tell who is who, use "Speaker 1", "Speaker 2".
- Do not summarize, skip sections, or add commentary. Mark unintelligible audio as [inaudible].
Output only the transcript.`;

async function transcribeWithGemini(audio: Blob, filename: string, mimeType: string): Promise<TranscriptResult> {
  const ai = getGenAI();
  let file = await ai.files.upload({ file: audio, config: { mimeType, displayName: filename.slice(0, 120) } });
  try {
    const deadline = Date.now() + 120_000;
    while (file.state === FileState.PROCESSING) {
      if (Date.now() > deadline) throw new Error('Gemini is still processing the audio file. Try again in a minute.');
      await new Promise((resolve) => setTimeout(resolve, 2000));
      file = await ai.files.get({ name: file.name! });
    }
    if (file.state === FileState.FAILED || !file.uri) {
      throw new Error('Gemini could not process this audio file.');
    }

    const { result, model } = await withModelFallback(async (modelName) => {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: [
          {
            role: 'user',
            parts: [createPartFromUri(file.uri!, file.mimeType ?? mimeType), { text: GEMINI_TRANSCRIBE_PROMPT }],
          },
        ],
        config: { temperature: 0, maxOutputTokens: 65536 },
      });
      const text = response.text?.trim();
      if (!text) throw new Error('Gemini returned an empty transcript');
      return text;
    });
    return { text: result, engine: model };
  } finally {
    // Free-tier File API storage is limited: always clean up the temporary upload.
    if (file.name) await ai.files.delete({ name: file.name }).catch(() => undefined);
  }
}

/** Gemini's documented audio types don't include audio/webm; video/webm is accepted for the same container. */
function geminiMimeCandidates(mimeType: string): string[] {
  if (mimeType === 'audio/webm') return ['audio/webm', 'video/webm'];
  if (mimeType === 'audio/mp4' || mimeType === 'audio/x-m4a' || mimeType === 'audio/m4a') return ['audio/mp4', 'audio/aac'];
  return [mimeType];
}

export async function transcribeAudio(audio: Blob, filename: string, mimeType: string): Promise<TranscriptResult> {
  if (audio.size === 0) throw new Error('The recording is empty (0 bytes).');
  if (audio.size > MAX_AUDIO_BYTES) {
    throw new Error(`Recording is ${(audio.size / 1048576).toFixed(0)} MB; the limit is ${MAX_AUDIO_BYTES / 1048576} MB.`);
  }

  if (process.env.GROQ_API_KEY && audio.size <= GROQ_MAX_BYTES) {
    try {
      const text = await transcribeWithGroq(audio, filename);
      if (text) return { text, engine: 'groq:whisper-large-v3' };
    } catch (err) {
      console.error('[transcribe] Groq failed, falling back to Gemini:', err instanceof Error ? err.message : err);
    }
  }

  let lastError: unknown;
  for (const candidate of geminiMimeCandidates(mimeType)) {
    try {
      return await transcribeWithGemini(new Blob([audio], { type: candidate }), filename, candidate);
    } catch (err) {
      lastError = err;
      console.error(`[transcribe] Gemini failed with ${candidate}:`, err instanceof Error ? err.message : err);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Transcription failed');
}

/** Strip WebVTT / SRT cue numbers and collapse "00:01:02.000 --> 00:01:05.000" into "[01:02]". */
export function cleanCaptionFile(raw: string): string {
  const out: string[] = [];
  let pendingStamp = '';
  for (const line of raw.replace(/^﻿/, '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed === 'WEBVTT' || /^\d+$/.test(trimmed) || /^(NOTE|STYLE|Kind:|Language:)/.test(trimmed)) continue;
    const cue = /^(?:(\d+):)?(\d{2}):(\d{2})[.,]\d{3}\s+-->/.exec(trimmed);
    if (cue) {
      pendingStamp = `[${clock(Number(cue[1] ?? 0) * 3600 + Number(cue[2]) * 60 + Number(cue[3]))}] `;
      continue;
    }
    out.push(pendingStamp + trimmed.replace(/<[^>]+>/g, ''));
    pendingStamp = '';
  }
  return out.join('\n');
}
