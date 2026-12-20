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

const EXTENSION_TO_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4v: 'video/x-m4v',
};

function fileExtension(file: File): string | undefined {
  return file.name.split('.').pop()?.toLowerCase();
}

/** Storage-path extension for an uploaded video: the file's own extension
 *  when it's one we render, else derived from its MIME type. Only call for
 *  files isSupportedVideoFile() accepted — anything else has no honest
 *  extension to store under. */
export function videoExtensionForFile(file: File): string {
  const nameExt = fileExtension(file);
  if (nameExt && VIDEO_EXTENSIONS.some((ext) => ext === `.${nameExt}`)) return nameExt;
  return MIME_TO_EXTENSION[file.type] ?? 'mp4';
}

/** True when a picked video is in a format browsers here can actually play.
 *  The upload allowlist must match the render allowlist: an .mkv or .avi
 *  stored under a fake .mp4 path (the old fallback) would post successfully
 *  and then never play for anyone. */
export function isSupportedVideoFile(file: File): boolean {
  if (!isVideoFile(file)) return false;
  const nameExt = fileExtension(file);
  if (nameExt && VIDEO_EXTENSIONS.some((ext) => ext === `.${nameExt}`)) return true;
  return file.type in MIME_TO_EXTENSION;
}

/** The content type to store a video under: the file's own MIME type when
 *  it's one we know, else derived from its extension — a .mov picked with
 *  an empty file.type must not be labelled video/mp4. */
export function videoContentTypeForFile(file: File): string {
  if (file.type in MIME_TO_EXTENSION) return file.type;
  const nameExt = fileExtension(file);
  return (nameExt && EXTENSION_TO_MIME[nameExt]) || 'video/mp4';
}

/** src for a video that should show its first frame before it is played.
 *  preload="metadata" alone leaves iOS Safari showing a black rectangle
 *  until playback; a #t=0.1 media fragment makes it paint a frame. This is
 *  only a fallback — iOS Safari doesn't reliably honour it in the feed, so
 *  surfaces also set a real poster image (videoPosterUrl below). */
export function videoPosterSrc(url: string): string {
  return url.includes('#') ? url : `${url}#t=0.1`;
}

/** Poster image for a stored video, by naming convention: the uploader
 *  writes a JPEG frame next to the video under the same storage path with
 *  the video extension swapped for `_poster.jpg` (`.../abc_0.mp4` →
 *  `.../abc_0_poster.jpg`). Works on a full URL or a bare storage path —
 *  the upload side derives the poster's path with this same helper.
 *  Query/fragment are dropped: the poster is a different object, so the
 *  video's ?t= cache-buster doesn't belong on it (and the path embeds a
 *  unique post id, so the poster never needs busting). Returns null for
 *  non-video URLs. A video uploaded before posters existed simply has no
 *  poster object — the <video> poster attribute ignores a 404, so those
 *  posts degrade to the #t=0.1 fallback above, never a broken image. */
export function videoPosterUrl(url: string): string | null {
  if (!isVideoUrl(url)) return null;
  const path = url.split(/[?#]/)[0];
  return path.replace(/\.(mp4|mov|webm|m4v)$/i, '_poster.jpg');
}
