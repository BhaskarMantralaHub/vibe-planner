'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { useCricketStore } from '@/stores/cricket-store';
import { useAuthStore } from '@/stores/auth-store';
import { getSupabaseClient } from '@/lib/supabase/client';
import { X, Camera, Send, Play } from 'lucide-react';
import { ComposerModal } from '@/components/ui';
import type { CricketPlayer } from '@/types/cricket';
import { toast } from 'sonner';
import { compressGalleryImage } from '../lib/image';
import { isVideoFile, isSupportedVideoFile, videoExtensionForFile, videoContentTypeForFile, videoPosterSrc, videoPosterUrl, MAX_VIDEO_SIZE_BYTES } from '../lib/media';
import { extractTaggedIds } from '../lib/mentions';
import { myCricketPlayer } from '../lib/my-player';

import {
  readDraftCaption, saveDraftCaption, saveDraftPhotos, loadDraftPhotos, clearGalleryDraft,
} from '../lib/gallery-draft';

const MAX_PHOTOS = 10;

/* ── @Mention Autocomplete ── */
function MentionDropdown({ query, players, onSelect, onSelectAll, position }: {
  query: string;
  players: CricketPlayer[];
  onSelect: (player: CricketPlayer) => void;
  onSelectAll: () => void;
  position: { top: number; left: number };
}) {
  const showAll = 'all'.includes(query.toLowerCase());
  const filtered = players
    .filter((p) => p.is_active && !p.is_guest && p.name.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 6);

  if (!showAll && filtered.length === 0) return null;

  return (
    <div
      className="absolute z-10 w-[220px] rounded-xl overflow-hidden shadow-xl"
      style={{ top: position.top, left: position.left, background: 'var(--surface)', border: '1px solid var(--border)' }}
    >
      {showAll && (
        <>
          <button
            onMouseDown={(e) => { e.preventDefault(); onSelectAll(); }}
            className="w-full flex items-center gap-2 px-3 py-2 text-[13px] text-left cursor-pointer hover:bg-[var(--hover-bg)] transition-colors font-semibold"
            style={{ color: 'var(--cricket)' }}
          >
            <div className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white" style={{ background: 'var(--cricket)' }}>
              @
            </div>
            Everyone
          </button>
          {filtered.length > 0 && <div className="border-t border-[var(--border)] mx-2" />}
        </>
      )}
      {filtered.map((p) => (
        <button
          key={p.id}
          onMouseDown={(e) => { e.preventDefault(); onSelect(p); }}
          className="w-full flex items-center gap-2 px-3 py-2 text-[13px] text-left cursor-pointer hover:bg-[var(--hover-bg)] transition-colors"
          style={{ color: 'var(--text)' }}
        >
          {p.photo_url ? (
            <img src={p.photo_url} alt="" className="w-6 h-6 rounded-full object-cover" />
          ) : (
            <div className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white" style={{ background: 'var(--cricket)' }}>
              {p.name[0]}
            </div>
          )}
          {p.name}
        </button>
      ))}
    </div>
  );
}

/* ── Video poster capture ──
   iOS Safari won't reliably paint a video's first frame in the feed, so a
   video post needs a real poster image. Capture a frame here, while the
   picked file is still local: load it into an off-screen <video> via an
   object URL (same-origin, so the canvas isn't tainted), seek a beat in,
   and draw it to a canvas at the video's natural size. Best-effort by
   design — every failure resolves null and the post goes ahead without a
   poster; renderers fall back to the #t=0.1 fragment for poster-less
   videos. Never rejects, never hangs (note the give-up timer). */
function captureVideoPoster(file: File): Promise<Blob | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    let settled = false;
    const done = (blob: Blob | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      URL.revokeObjectURL(objectUrl);
      resolve(blob);
    };
    const timer = setTimeout(() => done(null), 10_000);
    const draw = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) { done(null); return; }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => done(blob), 'image/jpeg', 0.8);
      } catch {
        done(null);
      }
    };
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.addEventListener('error', () => done(null));
    video.addEventListener('loadedmetadata', () => {
      if (!video.videoWidth || !video.videoHeight) { done(null); return; }
      // ~0.5s in, or 10% of the duration for very short clips — frame zero
      // is often a black fade-in, and seeking to the very end can stall.
      const target = Math.min(0.5, video.duration * 0.1);
      if (Number.isFinite(target) && target > 0) {
        video.addEventListener('seeked', draw, { once: true });
        video.currentTime = target;
      } else {
        draw();
      }
    });
    video.src = objectUrl;
  });
}

export default function GalleryUpload({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useAuthStore();
  const { players, selectedSeasonId, addGalleryPost } = useCricketStore();
  const activePlayers = players.filter((p) => p.is_active && !p.is_guest);
  const fileRef = useRef<HTMLInputElement>(null);
  const captionRef = useRef<HTMLTextAreaElement>(null);

  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [caption, setCaption] = useState(readDraftCaption);
  const [uploading, setUploading] = useState(false);

  // iOS Safari can discard the page when the user switches tabs/apps; keep the caption
  useEffect(() => {
    if (open) saveDraftCaption(caption);
  }, [open, caption]);

  // Bring back photos picked before the discard
  useEffect(() => {
    let cancelled = false;
    loadDraftPhotos().then((saved) => {
      if (cancelled || saved.length === 0) return;
      setFiles(saved);
      setPreviews(saved.map((f) => URL.createObjectURL(f)));
    });
    return () => { cancelled = true; };
  }, []);

  // @mention state
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionPos, setMentionPos] = useState({ top: 0, left: 0 });
  const [mentionStart, setMentionStart] = useState(0);

  const reset = () => {
    previews.forEach((url) => URL.revokeObjectURL(url));
    setFiles([]);
    setPreviews([]);
    setCaption('');
    setUploading(false);
    setMentionQuery(null);
    clearGalleryDraft();
  };

  const handleClose = () => { reset(); onClose(); };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files ?? []);
    if (selected.length === 0) return;
    // Videos: at most one per post, capped in size, and only in formats the
    // gallery can actually play. They upload as-is (no compression path
    // exists for them), so reject a bad pick here with a clear message
    // instead of letting the upload fail — or the post never play — later.
    let videoTaken = files.some(isVideoFile);
    const accepted: File[] = [];
    for (const f of selected) {
      // Stop at the post's media cap inside the loop, so the one-video
      // bookkeeping below only ever counts a file that was really added.
      if (files.length + accepted.length >= MAX_PHOTOS) break;
      if (!isVideoFile(f)) { accepted.push(f); continue; }
      if (!isSupportedVideoFile(f)) {
        toast.error(`"${f.name}" is a video format that can't be posted — MP4, MOV, WebM or M4V work.`);
        continue;
      }
      if (f.size > MAX_VIDEO_SIZE_BYTES) {
        toast.error(`"${f.name}" is too large — videos can be up to ${Math.round(MAX_VIDEO_SIZE_BYTES / 1024 / 1024)} MB.`);
        continue;
      }
      if (videoTaken) {
        toast.error('Only one video per post.');
        continue;
      }
      videoTaken = true;
      if (videoExtensionForFile(f) === 'webm') {
        toast.info('Heads up: WebM videos won\'t play on iPhones — MP4 or MOV is safer for the team.');
      }
      accepted.push(f);
    }
    const toAdd = accepted;
    const newPreviews = toAdd.map((f) => URL.createObjectURL(f));
    void saveDraftPhotos([...files, ...toAdd]);
    setFiles((prev) => [...prev, ...toAdd]);
    setPreviews((prev) => [...prev, ...newPreviews]);
    if (fileRef.current) fileRef.current.value = '';
  };

  const removeFile = (index: number) => {
    URL.revokeObjectURL(previews[index]);
    void saveDraftPhotos(files.filter((_, i) => i !== index));
    setFiles((prev) => prev.filter((_, i) => i !== index));
    setPreviews((prev) => prev.filter((_, i) => i !== index));
  };

  // Detect @mention while typing
  const handleCaptionChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setCaption(val);

    const cursorPos = e.target.selectionStart ?? val.length;
    // Find the last @ before cursor
    const textBeforeCursor = val.slice(0, cursorPos);
    const atIndex = textBeforeCursor.lastIndexOf('@');

    if (atIndex >= 0) {
      const afterAt = textBeforeCursor.slice(atIndex + 1);
      // Only show dropdown if no newline between @ and cursor, and query is reasonable
      if (!afterAt.includes('\n') && afterAt.length <= 30) {
        setMentionQuery(afterAt);
        setMentionStart(atIndex);
        // Position dropdown below the textarea
        setMentionPos({ top: (captionRef.current?.offsetHeight ?? 40) + 4, left: 0 });
        return;
      }
    }
    setMentionQuery(null);
  }, []);

  const insertMention = (name: string) => {
    const before = caption.slice(0, mentionStart);
    const after = caption.slice(mentionStart + 1 + (mentionQuery?.length ?? 0));
    const newCaption = `${before}@${name} ${after}`;
    setCaption(newCaption);
    setMentionQuery(null);

    setTimeout(() => {
      if (captionRef.current) {
        const pos = mentionStart + name.length + 2;
        captionRef.current.focus();
        captionRef.current.setSelectionRange(pos, pos);
      }
    }, 0);
  };

  const handlePost = async () => {
    if (files.length === 0 || !user || !selectedSeasonId) return;
    // Re-validate at post time: the pick-time rules live in handleFileChange,
    // but draft-restored files reach this state without passing through it.
    const pickedVideos = files.filter(isVideoFile);
    if (pickedVideos.length > 1 || pickedVideos.some((f) => !isSupportedVideoFile(f) || f.size > MAX_VIDEO_SIZE_BYTES)) {
      toast.error('This post has a video that can\'t be posted — remove it and pick the video again.');
      return;
    }
    setUploading(true);

    const supabase = getSupabaseClient();
    if (!supabase) { setUploading(false); return; }

    const postId = crypto.randomUUID();
    const photoUrls: string[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      // Videos bypass image compression entirely — upload the file as-is
      // under its own extension and content type so it plays back as video.
      const isVideo = isVideoFile(file);
      const body = isVideo ? file : await compressGalleryImage(file);
      const path = isVideo
        ? `${selectedSeasonId}/${postId}_${i}.${videoExtensionForFile(file)}`
        : `${selectedSeasonId}/${postId}_${i}.jpg`;
      const { error } = await supabase.storage.from('gallery-photos').upload(path, body, {
        contentType: isVideo ? videoContentTypeForFile(file) : 'image/jpeg',
      });
      if (error) {
        console.error('[gallery] upload failed:', error);
        toast.error('Upload failed — check your connection and try again.');
        setUploading(false);
        return;
      }
      if (isVideo) {
        // Best-effort poster: upload a captured JPEG frame next to the
        // video under the videoPosterUrl naming convention, so feed
        // thumbnails show a real image on iOS. Runs for draft-restored
        // videos too — they reach this loop through the same files state.
        // A poster failure must never fail the post.
        try {
          const posterBlob = await captureVideoPoster(file);
          const posterPath = videoPosterUrl(path);
          if (posterBlob && posterPath) {
            const { error: posterError } = await supabase.storage.from('gallery-photos').upload(posterPath, posterBlob, {
              contentType: 'image/jpeg',
            });
            if (posterError) console.warn('[gallery] poster upload failed:', posterError);
          }
        } catch (err) {
          console.warn('[gallery] poster capture failed:', err);
        }
      }
      const { data: urlData } = supabase.storage.from('gallery-photos').getPublicUrl(path);
      photoUrls.push(`${urlData.publicUrl}?t=${Date.now()}`);
    }

    // Find current user's player name — the shared helper (account link
    // first, then confirmed email), not an email-only match.
    const myPlayer = myCricketPlayer(activePlayers, user);
    const postedBy = myPlayer?.name ?? user.user_metadata?.full_name ?? user.email ?? 'Unknown';

    // Extract tagged player IDs from @mentions in caption
    const taggedIds = extractTaggedIds(caption, players);

    addGalleryPost(user.id, selectedSeasonId, photoUrls, caption.trim() || null, postedBy, taggedIds);
    toast.success('Post shared');
    handleClose();
  };

  // Close mention dropdown on Escape
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mentionQuery !== null) {
        e.stopPropagation();
        setMentionQuery(null);
      }
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [open, mentionQuery]);

  // Preview tagged players from current caption
  const previewTags = open ? extractTaggedIds(caption, players) : [];
  const taggedPlayers = previewTags.map((id) => activePlayers.find((p) => p.id === id)).filter(Boolean) as CricketPlayer[];

  return (
    <ComposerModal
      open={open}
      onClose={handleClose}
      title="New Post"
      rightAction={{
        label: uploading ? 'Posting...' : 'Share',
        onClick: handlePost,
        disabled: files.length === 0 || uploading,
        color: 'var(--cricket)',
        icon: <Send size={14} />,
      }}
      footer={
        /* Compact action strip — Twitter pattern: small icon for camera + char counter */
        <div className="flex items-center gap-2">
          <button
            onClick={() => fileRef.current?.click()}
            disabled={previews.length >= MAX_PHOTOS}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 cursor-pointer transition-all hover:brightness-110 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ color: 'var(--cricket)', background: 'color-mix(in srgb, var(--cricket) 10%, transparent)' }}
            aria-label="Add photos or a video"
          >
            <Camera size={16} />
            <span className="text-[12px] font-bold">
              {previews.length === 0 ? 'Photos/Video' : `${previews.length}/${MAX_PHOTOS}`}
            </span>
          </button>
          <span className="text-[11px] text-[var(--dim)] ml-auto tabular-nums" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {caption.length}/500
          </span>
        </div>
      }
    >
            {/* Caption — first child, naturally lands at the top of the visible area
                when keyboard rises. Matches IG/Threads/Twitter mobile composer pattern. */}
            <div className="relative">
              <label className="text-[12px] font-semibold uppercase tracking-wider text-[var(--muted)] mb-1.5 block">
                Caption
              </label>
              <textarea
                ref={captionRef}
                value={caption}
                onChange={handleCaptionChange}
                placeholder="Great match today! Use @ to tag players"
                rows={4}
                maxLength={500}
                className="w-full rounded-xl px-3 py-2.5 text-[16px] resize-none overflow-y-auto"
                style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', maxHeight: '200px' }}
              />

              {/* @mention dropdown */}
              {mentionQuery !== null && (
                <MentionDropdown
                  query={mentionQuery}
                  players={activePlayers}
                  onSelect={(p) => insertMention(p.name)}
                  onSelectAll={() => insertMention('Everyone')}
                  position={mentionPos}
                />
              )}
            </div>

            {/* Live preview of tagged players */}
            {taggedPlayers.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)] self-center mr-1">Tagged:</span>
                {taggedPlayers.map((p) => (
                  <span
                    key={p.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
                    style={{ background: 'var(--hover-bg)', color: 'var(--blue)' }}
                  >
                    @{p.name}
                  </span>
                ))}
              </div>
            )}

            {/* Photo previews — compact thumbnail strip, only when photos selected */}
            <input ref={fileRef} type="file" accept="image/*,video/*" multiple className="hidden" onChange={handleFileChange} />
            {previews.length > 0 && (
              <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide" style={{ scrollbarWidth: 'none' }}>
                {previews.map((url, i) => (
                  <div key={i} className="relative flex-shrink-0 w-16 h-16 rounded-lg overflow-hidden">
                    {files[i] && isVideoFile(files[i]) ? (
                      <>
                        <video src={videoPosterSrc(url)} muted playsInline preload="metadata" className="w-full h-full object-cover" />
                        <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
                          <Play size={18} fill="white" className="text-white drop-shadow" />
                        </span>
                      </>
                    ) : (
                      <img src={url} alt="" className="w-full h-full object-cover" />
                    )}
                    <button
                      onClick={() => removeFile(i)}
                      aria-label={files[i] && isVideoFile(files[i]) ? `Remove video ${i + 1}` : `Remove photo ${i + 1}`}
                      className="absolute top-0.5 right-0.5 h-5 w-5 flex items-center justify-center rounded-full bg-black/65 text-white cursor-pointer active:scale-90 transition-transform"
                    >
                      <X size={10} />
                    </button>
                    <span className="absolute bottom-0.5 left-0.5 text-[9px] font-bold text-white bg-black/55 rounded px-1 leading-snug">
                      {i + 1}
                    </span>
                  </div>
                ))}
              </div>
            )}

    </ComposerModal>
  );
}
