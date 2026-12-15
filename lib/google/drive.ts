/**
 * Google Drive: recordings folder setup, resumable upload sessions, file
 * metadata, downloads and exports. Server only.
 */
import { createAdminClient } from '@/lib/supabase/admin';
import { GoogleApiError, googleFetch, googleJson } from './oauth';

const BASE = 'https://www.googleapis.com/drive/v3';
const UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export const RECORDINGS_FOLDER_NAME = 'Calendly_Coach_Recordings';
export const MEET_RECORDINGS_FOLDER_NAME = 'Meet Recordings';

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  webViewLink?: string;
  parents?: string[];
  trashed?: boolean;
}

const FILE_FIELDS = 'id,name,mimeType,size,createdTime,webViewLink,parents,trashed';

/** Escape a value for use inside a single-quoted Drive query string. */
const q = (value: string) => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export async function getDriveFile(hostId: string, fileId: string): Promise<DriveFile | null> {
  try {
    return await googleJson<DriveFile>(
      hostId,
      `${BASE}/files/${encodeURIComponent(fileId)}?fields=${FILE_FIELDS}&supportsAllDrives=true`,
    );
  } catch (err) {
    if (err instanceof GoogleApiError && err.status === 404) return null;
    throw err;
  }
}

export async function findFolderByName(hostId: string, name: string): Promise<DriveFile | null> {
  const query = `name = '${q(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false`;
  const data = await googleJson<{ files: DriveFile[] }>(
    hostId,
    `${BASE}/files?q=${encodeURIComponent(query)}&fields=files(${FILE_FIELDS})&orderBy=createdTime&pageSize=5`,
  );
  return data.files?.[0] ?? null;
}

/**
 * Returns the id of the host's `Calendly_Coach_Recordings` folder, creating it
 * (and saving it on the profile) when it is missing or was deleted.
 */
export async function ensureRecordingsFolder(hostId: string): Promise<string> {
  const admin = createAdminClient();
  const { data: profile, error } = await admin
    .from('profiles')
    .select('drive_recordings_folder_id')
    .eq('id', hostId)
    .single();
  if (error) throw error;

  if (profile.drive_recordings_folder_id) {
    const existing = await getDriveFile(hostId, profile.drive_recordings_folder_id);
    if (existing && !existing.trashed && existing.mimeType === FOLDER_MIME) return existing.id;
  }

  let folder = await findFolderByName(hostId, RECORDINGS_FOLDER_NAME);
  if (!folder) {
    folder = await googleJson<DriveFile>(hostId, `${BASE}/files?fields=${FILE_FIELDS}`, {
      method: 'POST',
      body: JSON.stringify({
        name: RECORDINGS_FOLDER_NAME,
        mimeType: FOLDER_MIME,
        description: 'Call recordings and transcripts uploaded by Calendly Coach.',
      }),
    });
  }

  await admin.from('profiles').update({ drive_recordings_folder_id: folder.id }).eq('id', hostId);
  return folder.id;
}

export interface UploadSessionInput {
  name: string;
  mimeType: string;
  folderId: string;
  size?: number;
  /**
   * Origin of the browser that will PUT the bytes. Google only answers the
   * browser's CORS requests on the session URI when the session was opened
   * with a matching Origin header.
   */
  origin: string;
}

/**
 * Opens a Drive resumable upload session and returns its URI. The URI is a
 * short-lived capability: whoever holds it can upload this one file, without
 * any OAuth token. The browser streams the recording straight to it, so the
 * bytes never pass through Vercel (no 4.5 MB body limit, no function time).
 */
export async function initResumableUpload(hostId: string, input: UploadSessionInput): Promise<string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=UTF-8',
    'X-Upload-Content-Type': input.mimeType,
    Origin: input.origin,
  };
  if (input.size && input.size > 0) headers['X-Upload-Content-Length'] = String(input.size);

  const url = `${UPLOAD_BASE}/files?uploadType=resumable&fields=${FILE_FIELDS}`;
  const res = await googleFetch(hostId, url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: input.name, mimeType: input.mimeType, parents: [input.folderId] }),
  });
  if (!res.ok) throw new GoogleApiError(res.status, await res.text(), url);
  const location = res.headers.get('location');
  if (!location) throw new Error('Google Drive did not return a resumable upload session URI');
  return location;
}

/** Raw bytes of a binary Drive file. Pass a Range header value to seek. */
export async function downloadDriveFile(hostId: string, fileId: string, range?: string | null): Promise<Response> {
  const url = `${BASE}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
  const res = await googleFetch(hostId, url, range ? { headers: { Range: range } } : {});
  if (!res.ok) throw new GoogleApiError(res.status, await res.text(), url);
  return res;
}

/** Plain-text export of a Google Doc (e.g. a Google Meet transcript). */
export async function exportGoogleDocText(hostId: string, fileId: string): Promise<string> {
  const url = `${BASE}/files/${encodeURIComponent(fileId)}/export?mimeType=text/plain`;
  const res = await googleFetch(hostId, url);
  if (!res.ok) throw new GoogleApiError(res.status, await res.text(), url);
  return res.text();
}

/** Non-folder files directly inside a folder, newest first, created after `since`. */
export async function listFolderFiles(hostId: string, folderId: string, since: Date): Promise<DriveFile[]> {
  const query = `'${q(folderId)}' in parents and trashed = false and mimeType != '${FOLDER_MIME}' and createdTime > '${since.toISOString()}'`;
  const files: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      q: query,
      fields: `nextPageToken,files(${FILE_FIELDS})`,
      orderBy: 'createdTime desc',
      pageSize: '100',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const page = await googleJson<{ files: DriveFile[]; nextPageToken?: string }>(hostId, `${BASE}/files?${params}`);
    files.push(...(page.files ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken && files.length < 300);
  return files;
}

export type DriveFileKind = 'audio' | 'text' | 'gdoc' | 'unsupported';

const AUDIO_EXT = ['webm', 'mp3', 'wav', 'm4a'];
const TEXT_EXT = ['txt', 'vtt', 'srt'];

export function extensionOf(name: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(name);
  return match ? match[1].toLowerCase() : '';
}

/** How the analysis pipeline should read a Drive file. */
export function classifyDriveFile(file: Pick<DriveFile, 'name' | 'mimeType'>): DriveFileKind {
  const ext = extensionOf(file.name);
  if (file.mimeType === 'application/vnd.google-apps.document') return 'gdoc';
  if (TEXT_EXT.includes(ext) || file.mimeType === 'text/plain' || file.mimeType === 'text/vtt') return 'text';
  if (AUDIO_EXT.includes(ext) || file.mimeType.startsWith('audio/')) return 'audio';
  return 'unsupported';
}

export const UPLOAD_MIME_BY_EXT: Record<string, string> = {
  webm: 'audio/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  txt: 'text/plain',
  vtt: 'text/vtt',
};
