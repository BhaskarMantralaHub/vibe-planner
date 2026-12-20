import { describe, it, expect } from 'vitest';
import { isVideoUrl, isVideoFile, videoExtensionForFile, isSupportedVideoFile, videoContentTypeForFile, videoPosterSrc, videoPosterUrl } from '@/app/(tools)/cricket/lib/media';

const file = (name: string, type: string) => ({ name, type }) as File;

describe('isVideoUrl', () => {
  it('detects video extensions in stored URLs', () => {
    expect(isVideoUrl('https://x.supabase.co/storage/v1/object/public/gallery-photos/s/p_0.mp4')).toBe(true);
    expect(isVideoUrl('https://x/p_0.mov')).toBe(true);
    expect(isVideoUrl('https://x/p_0.webm')).toBe(true);
    expect(isVideoUrl('https://x/p_0.m4v')).toBe(true);
  });

  it('ignores the ?t= cache-buster query string', () => {
    expect(isVideoUrl('https://x/p_0.mp4?t=1797211380851')).toBe(true);
    expect(isVideoUrl('https://x/p_0.jpg?t=1797211380851')).toBe(false);
  });

  it('is case-insensitive and rejects images', () => {
    expect(isVideoUrl('https://x/P_0.MP4?t=1')).toBe(true);
    expect(isVideoUrl('https://x/p_0.jpg')).toBe(false);
    expect(isVideoUrl('https://x/p_0.png')).toBe(false);
  });

  it('ignores fragments, and an extension in the query string does not count', () => {
    expect(isVideoUrl('https://x/p_0.mp4#t=0.1')).toBe(true);
    expect(isVideoUrl('https://x/p_0.jpg?next=.mp4')).toBe(false);
  });
});

describe('isSupportedVideoFile', () => {
  it('accepts the formats the gallery can play', () => {
    expect(isSupportedVideoFile(file('clip.mp4', 'video/mp4'))).toBe(true);
    expect(isSupportedVideoFile(file('clip.mov', ''))).toBe(true);
    expect(isSupportedVideoFile(file('clip', 'video/webm'))).toBe(true);
  });

  it('rejects video formats no browser here can play', () => {
    expect(isSupportedVideoFile(file('clip.mkv', 'video/x-matroska'))).toBe(false);
    expect(isSupportedVideoFile(file('clip.avi', 'video/x-msvideo'))).toBe(false);
    expect(isSupportedVideoFile(file('clip', 'video/3gpp'))).toBe(false);
    expect(isSupportedVideoFile(file('photo.jpg', 'image/jpeg'))).toBe(false);
  });
});

describe('videoContentTypeForFile', () => {
  it('keeps a known MIME type', () => {
    expect(videoContentTypeForFile(file('clip.mp4', 'video/mp4'))).toBe('video/mp4');
  });

  it('derives the type from the extension when MIME is empty — a .mov is not video/mp4', () => {
    expect(videoContentTypeForFile(file('clip.mov', ''))).toBe('video/quicktime');
    expect(videoContentTypeForFile(file('clip.webm', ''))).toBe('video/webm');
  });
});

describe('videoPosterSrc', () => {
  it('appends the first-frame fragment after the cache-buster query', () => {
    expect(videoPosterSrc('https://x/p_0.mp4?t=123')).toBe('https://x/p_0.mp4?t=123#t=0.1');
  });

  it('leaves a URL that already has a fragment alone', () => {
    expect(videoPosterSrc('https://x/p_0.mp4#t=2')).toBe('https://x/p_0.mp4#t=2');
  });
});

describe('videoPosterUrl', () => {
  it('swaps the video extension for _poster.jpg', () => {
    expect(videoPosterUrl('https://x.supabase.co/storage/v1/object/public/gallery-photos/s/p_0.mp4')).toBe('https://x.supabase.co/storage/v1/object/public/gallery-photos/s/p_0_poster.jpg');
    expect(videoPosterUrl('https://x/p_0.mov')).toBe('https://x/p_0_poster.jpg');
    expect(videoPosterUrl('https://x/p_0.webm')).toBe('https://x/p_0_poster.jpg');
    expect(videoPosterUrl('https://x/p_0.m4v')).toBe('https://x/p_0_poster.jpg');
  });

  it('drops the ?t= cache-buster and any fragment — the poster is a different object', () => {
    expect(videoPosterUrl('https://x/p_0.mp4?t=1797211380851')).toBe('https://x/p_0_poster.jpg');
    expect(videoPosterUrl('https://x/p_0.mp4?t=123#t=0.1')).toBe('https://x/p_0_poster.jpg');
  });

  it('is case-insensitive', () => {
    expect(videoPosterUrl('https://x/P_0.MP4?t=1')).toBe('https://x/P_0_poster.jpg');
  });

  it('derives the poster path from a bare storage path (the upload side)', () => {
    expect(videoPosterUrl('season-id/post-id_2.mov')).toBe('season-id/post-id_2_poster.jpg');
  });

  it('returns null for images and other non-video URLs', () => {
    expect(videoPosterUrl('https://x/p_0.jpg?t=1')).toBeNull();
    expect(videoPosterUrl('https://x/p_0.png')).toBeNull();
    expect(videoPosterUrl('https://x/p_0.jpg?next=.mp4')).toBeNull();
  });
});

describe('isVideoFile', () => {
  it('trusts the MIME type', () => {
    expect(isVideoFile(file('clip', 'video/mp4'))).toBe(true);
    expect(isVideoFile(file('photo.jpg', 'image/jpeg'))).toBe(false);
  });

  it('falls back to the file name when MIME is missing', () => {
    expect(isVideoFile(file('clip.mov', ''))).toBe(true);
    expect(isVideoFile(file('photo.heic', ''))).toBe(false);
  });
});

describe('videoExtensionForFile', () => {
  it('keeps a renderable file extension', () => {
    expect(videoExtensionForFile(file('clip.MOV', 'video/quicktime'))).toBe('mov');
    expect(videoExtensionForFile(file('clip.webm', 'video/webm'))).toBe('webm');
  });

  it('derives the extension from MIME when the name has none', () => {
    expect(videoExtensionForFile(file('clip', 'video/quicktime'))).toBe('mov');
    expect(videoExtensionForFile(file('clip', 'video/mp4'))).toBe('mp4');
    expect(videoExtensionForFile(file('clip', ''))).toBe('mp4');
  });
});
