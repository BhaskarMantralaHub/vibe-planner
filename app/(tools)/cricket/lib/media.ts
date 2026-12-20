/* ── Shared gallery media helpers ──
   Gallery posts used to be photos only; they now also carry short videos.
   Posts store bare storage URLs (photo_url / photo_urls) with no media-type
   column, so the URL's file extension is the only signal at render time —
   these helpers centralise that check so every surface (feed carousel,
   fullscreen viewer, profile thumbnails, upload previews) agrees. */

export const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.webm', '.m4v'] as const;

/** Client-side upload cap for a single video. The storage bucket enforces
 *  its own limit server-side; this just fails fast with a friendly message
 *  instead of a long upload that dies at the end. */
export const MAX_VIDEO_SIZE_BYTES = 50 * 1024 * 1024;

/** True when a stored media URL points at a video file. Query strings and
 *  fragments are ignored — stored URLs carry a ?t= cache-buster. */
export function isVideoUrl(url: string): boolean {
  const path = url.split(/[?#]/)[0].toLowerCase();
  return VIDEO_EXTENSIONS.some((ext) => path.endsWith(ext));
}

/** True when a picked file is a video. Trusts the MIME type first (a phone
 *  can hand us an extension-less file) and falls back to the file name. */
export function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/') || isVideoUrl(file.name);
}

const MIME_TO_EXTENSION: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-m4v': 'm4v',
};

/** Storage-path extension for an uploaded video: the file's own extension
 *  when it's one we render, else derived from its MIME type. */
export function videoExtensionForFile(file: File): string {
  const nameExt = file.name.split('.').pop()?.toLowerCase();
  if (nameExt && VIDEO_EXTENSIONS.some((ext) => ext === `.${nameExt}`)) return nameExt;
  return MIME_TO_EXTENSION[file.type] ?? 'mp4';
}
