'use client';

/**
 * Zero-friction browser call recorder.
 *
 *   mic ─┐
 *        ├─▶ AudioContext mix ─▶ MediaRecorder (audio/webm;codecs=opus)
 *   tab ─┘                          │ 5 s chunks
 *                                   ├─▶ memory
 *                                   └─▶ IndexedDB (safety net if the tab closes)
 *
 * Stop & Analyze:
 *   1. POST /api/drive/init-upload      → Google Drive resumable session URI
 *   2. PUT chunks straight to Google    → bytes never pass through Vercel
 *   3. POST /api/meetings/finalize-upload → links the file and auto-starts analysis
 *
 * The manual dropzone reuses steps 1–3 for existing files.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

interface Props {
  bookingId: string;
  googleConnected: boolean;
  /** Called once the Drive file is linked and analysis has been kicked off. */
  onUploaded: () => void;
}

type Phase = 'idle' | 'recording' | 'uploading' | 'finalizing' | 'error';

// ── IndexedDB safety buffer ────────────────────────────────────────────────
const DB_NAME = 'call-coach-recorder';
const STORE = 'chunks';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      store.createIndex('booking', 'bookingId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbAddChunk(bookingId: string, blob: Blob): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).add({ bookingId, blob, at: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function idbGetChunks(bookingId: string): Promise<Blob[]> {
  const db = await openDb();
  const rows = await new Promise<Array<{ id: number; blob: Blob }>>((resolve, reject) => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).index('booking').getAll(bookingId);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return rows.sort((a, b) => a.id - b.id).map((row) => row.blob);
}

async function idbClear(bookingId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const cursorRequest = tx.objectStore(STORE).index('booking').openCursor(IDBKeyRange.only(bookingId));
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

// ── Direct-to-Drive resumable upload ───────────────────────────────────────
/** Drive requires chunk sizes in multiples of 256 KiB. */
const CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_RETRIES = 5;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Next byte Drive expects, from a 308 response's `Range: bytes=0-N` header. */
function nextOffset(response: Response, fallback: number): number {
  const match = /bytes=0-(\d+)/.exec(response.headers.get('Range') ?? '');
  return match ? Number(match[1]) + 1 : fallback;
}

async function uploadToDrive(sessionUrl: string, file: Blob, onProgress: (fraction: number) => void): Promise<string> {
  const total = file.size;
  let offset = 0;
  let failures = 0;

  while (offset < total) {
    const end = Math.min(offset + CHUNK_BYTES, total);
    let response: Response;
    try {
      response = await fetch(sessionUrl, {
        method: 'PUT',
        headers: { 'Content-Range': `bytes ${offset}-${end - 1}/${total}` },
        body: file.slice(offset, end),
      });
    } catch {
      // Network drop: ask Drive how much it has, then resume from there.
      if (++failures > MAX_RETRIES) throw new Error('The upload kept failing. Check your connection and try again.');
      await sleep(1000 * 2 ** failures);
      try {
        const status = await fetch(sessionUrl, { method: 'PUT', headers: { 'Content-Range': `bytes */${total}` } });
        if (status.status === 200 || status.status === 201) return ((await status.json()) as { id: string }).id;
        if (status.status === 308) offset = nextOffset(status, 0);
      } catch {
        /* still offline: loop and retry the same chunk */
      }
      continue;
    }

    if (response.status === 200 || response.status === 201) {
      onProgress(1);
      return ((await response.json()) as { id: string }).id;
    }
    if (response.status === 308) {
      offset = nextOffset(response, end);
      failures = 0;
      onProgress(offset / total);
      continue;
    }
    if (response.status >= 500 || response.status === 429) {
      if (++failures > MAX_RETRIES) throw new Error(`Google Drive is unavailable (${response.status}). Try again shortly.`);
      await sleep(1000 * 2 ** failures);
      continue;
    }
    if (response.status === 404 || response.status === 410) {
      throw new Error('The upload session expired. Start the upload again.');
    }
    throw new Error(`Google Drive rejected the upload (${response.status}).`);
  }
  throw new Error('Upload finished without a file id from Google Drive.');
}

// ── Helpers ────────────────────────────────────────────────────────────────
const ACCEPTED = ['webm', 'mp3', 'wav', 'm4a', 'txt', 'vtt'];
const megabytes = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;
const clock = (seconds: number) => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${h ? `${h}:` : ''}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const type of ['audio/webm;codecs=opus', 'audio/webm']) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

export default function CallRecorder({ bookingId, googleConnected, onUploaded }: Props) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [includeTab, setIncludeTab] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [recovered, setRecovered] = useState<{ blob: Blob; chunks: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [supported, setSupported] = useState(true);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamsRef = useRef<MediaStream[]>([]);
  const contextRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const rafRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const releaseMedia = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    timerRef.current = null;
    rafRef.current = null;
    streamsRef.current.forEach((stream) => stream.getTracks().forEach((track) => track.stop()));
    streamsRef.current = [];
    contextRef.current?.close().catch(() => undefined);
    contextRef.current = null;
    setLevel(0);
  }, []);

  // Offer to recover a recording left behind by a closed tab or crash.
  useEffect(() => {
    setSupported(typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && !!pickMimeType());
    idbGetChunks(bookingId)
      .then((chunks) => {
        if (chunks.length) setRecovered({ blob: new Blob(chunks, { type: 'audio/webm' }), chunks: chunks.length });
      })
      .catch(() => undefined);
    return () => {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
      releaseMedia();
    };
  }, [bookingId, releaseMedia]);

  // Warn before closing the tab mid-recording or mid-upload.
  useEffect(() => {
    if (phase !== 'recording' && phase !== 'uploading' && phase !== 'finalizing') return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [phase]);

  /** Drive upload → finalize → auto-analysis. Shared by recorder, recovery and dropzone. */
  const uploadAndAnalyze = useCallback(
    async (file: Blob, extension: string, sourceType: 'browser_to_drive' | 'manual_upload', clearBuffer: boolean) => {
      setError(null);
      setProgress(0);
      setPhase('uploading');
      try {
        const initRes = await fetch('/api/drive/init-upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ booking_id: bookingId, extension, size: file.size }),
        });
        const init = await initRes.json();
        if (!initRes.ok) throw new Error(init.error ?? 'Could not start the upload.');

        const driveFileId = await uploadToDrive(init.upload_url, file, setProgress);

        setPhase('finalizing');
        const finalizeRes = await fetch('/api/meetings/finalize-upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ booking_id: bookingId, drive_file_id: driveFileId, source_type: sourceType }),
        });
        const finalized = await finalizeRes.json();
        if (!finalizeRes.ok) throw new Error(finalized.error ?? 'Could not save the recording.');

        if (clearBuffer) {
          await idbClear(bookingId).catch(() => undefined);
          setRecovered(null);
        }
        chunksRef.current = [];
        setPhase('idle');
        setElapsed(0);
        onUploaded();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Upload failed.');
        setPhase('error');
        // The audio is still in IndexedDB: surface it so the host can retry.
        if (sourceType === 'browser_to_drive') {
          setRecovered({ blob: file, chunks: chunksRef.current.length || 1 });
        }
      }
    },
    [bookingId, onUploaded],
  );

  async function start() {
    if (recovered && !window.confirm('Starting a new recording discards the unsaved one stored in this browser. Continue?')) return;
    setError(null);
    setWarning(null);
    const mimeType = pickMimeType();
    if (!mimeType) {
      setError('This browser cannot record audio/webm. Use Chrome, Edge or Firefox on desktop.');
      return;
    }

    try {
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamsRef.current.push(mic);

      let tabAudio: MediaStreamTrack[] = [];
      if (includeTab && navigator.mediaDevices.getDisplayMedia) {
        try {
          // Chrome requires video:true to offer tab sharing; only the audio track is recorded.
          const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
          streamsRef.current.push(display);
          tabAudio = display.getAudioTracks();
          if (!tabAudio.length) {
            setWarning('No tab audio was shared, so only your microphone is being recorded. To capture the other side, share the Meet tab and tick "Also share tab audio".');
          } else {
            tabAudio[0].addEventListener('ended', () =>
              setWarning('Tab sharing stopped. Still recording your microphone.'),
            );
          }
        } catch {
          setWarning('Tab sharing was skipped, so only your microphone is being recorded.');
        }
      }

      const context = new AudioContext();
      contextRef.current = context;
      await context.resume();
      const destination = context.createMediaStreamDestination();
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;

      const micSource = context.createMediaStreamSource(mic);
      micSource.connect(destination);
      micSource.connect(analyser);
      if (tabAudio.length) {
        const tabSource = context.createMediaStreamSource(new MediaStream(tabAudio));
        tabSource.connect(destination);
        tabSource.connect(analyser);
      }

      // Start from a clean buffer so old chunks never mix into a new recording.
      await idbClear(bookingId).catch(() => undefined);
      setRecovered(null);
      chunksRef.current = [];

      // 32 kbps Opus: clear speech at ~14 MB per hour.
      const recorder = new MediaRecorder(destination.stream, { mimeType, audioBitsPerSecond: 32_000 });
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (!event.data.size) return;
        chunksRef.current.push(event.data);
        idbAddChunk(bookingId, event.data).catch(() => undefined);
      };
      recorder.onstop = () => {
        releaseMedia();
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        if (!blob.size) {
          setError('Nothing was recorded. Check your microphone permission and try again.');
          setPhase('error');
          return;
        }
        void uploadAndAnalyze(blob, 'webm', 'browser_to_drive', true);
      };
      recorder.onerror = () => {
        setError('The recorder stopped unexpectedly. Your audio so far is saved and can be uploaded below.');
      };
      recorder.start(5000);

      startedAtRef.current = Date.now();
      setElapsed(0);
      timerRef.current = setInterval(() => setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000)), 500);

      const samples = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
        setLevel(Math.min(1, Math.sqrt(sum / samples.length) * 4));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();

      setPhase('recording');
    } catch (err) {
      releaseMedia();
      const name = (err as DOMException)?.name;
      setError(
        name === 'NotAllowedError'
          ? 'Microphone access was blocked. Allow it in the browser address bar and try again.'
          : name === 'NotFoundError'
            ? 'No microphone was found.'
            : 'Could not start recording.',
      );
      setPhase('error');
    }
  }

  function stop() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop(); // onstop → upload → analyze
  }

  function handleFile(file: File | undefined) {
    if (!file) return;
    const extension = (/\.([a-z0-9]+)$/i.exec(file.name)?.[1] ?? '').toLowerCase();
    if (!ACCEPTED.includes(extension)) {
      setError('Unsupported file. Use .mp3, .wav, .m4a, .webm, .txt or .vtt.');
      setPhase('error');
      return;
    }
    void uploadAndAnalyze(file, extension, 'manual_upload', false);
  }

  const busy = phase === 'uploading' || phase === 'finalizing';

  if (!googleConnected) {
    return (
      <section className="card">
        <h2 className="section-title">Record this call</h2>
        <p className="mt-2 text-sm text-slate-600">
          Recordings are stored in your own Google Drive.{' '}
          <a className="font-medium text-brand-600 underline" href="/dashboard/settings">
            Connect Google
          </a>{' '}
          to enable the recorder.
        </p>
      </section>
    );
  }

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="section-title">Record this call</h2>
          <p className="hint">Captures your microphone and the shared meeting tab. Saved to your Google Drive, then analyzed automatically.</p>
        </div>
        {phase === 'recording' && (
          <div className="flex items-center gap-2 font-mono text-lg tabular-nums" role="timer" aria-label="Recording time">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" aria-hidden />
            {clock(elapsed)}
          </div>
        )}
      </div>

      {phase === 'recording' && (
        <div>
          <div
            className="h-2 overflow-hidden rounded-full bg-slate-200"
            role="meter"
            aria-label="Audio level"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(level * 100)}
          >
            <div className="h-full rounded-full bg-emerald-500 transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%` }} />
          </div>
          <p className="hint">Keep this tab open. Audio is buffered locally every 5 seconds in case the tab closes.</p>
        </div>
      )}

      {busy && (
        <div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <div className="h-full rounded-full bg-brand-600 transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          <p className="hint">
            {phase === 'uploading' ? `Uploading to Google Drive… ${Math.round(progress * 100)}%` : 'Saving and starting the analysis…'}
          </p>
        </div>
      )}

      {warning && <p className="alert-warn">{warning}</p>}
      {error && <p className="alert-error">{error}</p>}

      {!supported && phase === 'idle' && (
        <p className="alert-warn">This browser cannot record audio. Use desktop Chrome, Edge or Firefox, or upload a file below.</p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {phase === 'recording' ? (
          <button type="button" className="btn-primary bg-red-600 border-red-600 hover:bg-red-700" onClick={stop}>
            Stop &amp; Analyze
          </button>
        ) : (
          <>
            <button type="button" className="btn-primary" onClick={start} disabled={busy || !supported}>
              Start recording
            </button>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={includeTab} onChange={(e) => setIncludeTab(e.target.checked)} disabled={busy} />
              Also capture the meeting tab&apos;s audio
            </label>
          </>
        )}
      </div>

      {recovered && phase !== 'recording' && !busy && (
        <div className="alert-warn flex flex-wrap items-center justify-between gap-3">
          <span>An unsaved recording ({megabytes(recovered.blob.size)}) is stored in this browser.</span>
          <span className="flex gap-2">
            <button type="button" className="btn btn-sm" onClick={() => void uploadAndAnalyze(recovered.blob, 'webm', 'browser_to_drive', true)}>
              Upload &amp; analyze
            </button>
            <button
              type="button"
              className="btn-danger btn-sm"
              onClick={async () => {
                if (!window.confirm('Discard this recording? It cannot be recovered.')) return;
                await idbClear(bookingId).catch(() => undefined);
                setRecovered(null);
                setError(null);
                setPhase('idle');
              }}
            >
              Discard
            </button>
          </span>
        </div>
      )}

      {phase !== 'recording' && (
        <div
          onDragOver={(event) => {
            event.preventDefault();
            if (!busy) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            if (!busy) handleFile(event.dataTransfer.files[0]);
          }}
          className={`rounded-lg border-2 border-dashed px-4 py-5 text-center text-sm transition ${
            dragging ? 'border-brand-500 bg-brand-50' : 'border-slate-300'
          } ${busy ? 'opacity-50' : ''}`}
        >
          <p className="text-slate-600">
            Already have a recording or transcript? Drop it here or{' '}
            <button type="button" className="font-medium text-brand-600 underline" disabled={busy} onClick={() => fileInputRef.current?.click()}>
              choose a file
            </button>
            .
          </p>
          <p className="hint">.mp3, .wav, .m4a, .webm, .txt, .vtt — up to 300 MB</p>
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            accept=".mp3,.wav,.m4a,.webm,.txt,.vtt"
            onChange={(event) => {
              handleFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </div>
      )}
    </section>
  );
}
