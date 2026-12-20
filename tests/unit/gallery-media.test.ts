import { describe, it, expect } from 'vitest';
import { isVideoUrl, isVideoFile, videoExtensionForFile } from '@/app/(tools)/cricket/lib/media';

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
