'use client';

import { useEffect } from 'react';
import { AuthGate } from '@/components/AuthGate';
import { RoleGate } from '@/components/RoleGate';
import { useAuthStore } from '@/stores/auth-store';
import { useCricketStore } from '@/stores/cricket-store';
import { isCloudMode } from '@/lib/supabase/client';
import { PageFooter } from '@/components/PageFooter';
import { Skeleton } from '@/components/ui';
import Gallery from '../components/Gallery';
import { Camera } from 'lucide-react';

function MomentsPage() {
  const { user } = useAuthStore();
  const { loadMoments, loading, gallery } = useCricketStore();

  const postCount = gallery.filter((p) => !p.deleted_at).length;

  // Depend on user?.id, not the user object: Supabase re-fires its auth
  // event with a NEW user object on every tab refocus, which would
  // re-run this load each time. The id is stable across those re-fires.
  const userId = user?.id;
  useEffect(() => {
    if (isCloudMode() && userId) loadMoments(userId);
  }, [userId, loadMoments]);

  // Listen for notification click → scroll to post
  useEffect(() => {
    const handler = (e: Event) => {
      const postId = (e as CustomEvent).detail;
      setTimeout(() => {
        const el = document.getElementById(`gallery-post-${postId}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 100);
    };
    window.addEventListener('gallery-scroll-to', handler);
    return () => window.removeEventListener('gallery-scroll-to', handler);
  }, []);

  return (
    <div className="pb-cricket-nav">
      {/* Header with accent strip */}
      <div className="px-4 pt-5 pb-4 mb-1" style={{ borderBottom: '1px solid var(--border)' }}>
        <div className="flex items-center gap-2.5">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center"
            style={{ background: 'color-mix(in srgb, var(--cricket) 15%, transparent)' }}
          >
            <Camera size={17} strokeWidth={2} style={{ color: 'var(--cricket)' }} />
          </div>
          <div>
            <h1 className="text-[20px] font-bold tracking-tight leading-tight" style={{ color: 'var(--text)' }}>
              Moments
            </h1>
            {postCount > 0 && (
              <p className="text-[11px] font-medium mt-0.5" style={{ color: 'var(--dim)' }}>
                {postCount} {postCount === 1 ? 'post' : 'posts'} across all seasons
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Feed */}
      {loading ? (
        <MomentsSkeleton />
      ) : (
        <Gallery allSeasons />
      )}

      <PageFooter className="mt-16 mb-8 px-4" />

    </div>
  );
}

/* ── Loading skeleton ──────────────────────────────────────────────────────
 * Post-shaped placeholders mirroring GalleryPostCard — author header
 * (avatar + two lines), the 4:5 media block, the action row and caption
 * lines, inside the same card surface and feed spacing (py-4 wrappers,
 * hairline between posts) — so the feed doesn't jump when posts land.
 * Same pattern as SplitsSkeleton. */
function MomentsSkeleton() {
  return (
    <div aria-hidden="true">
      {[0, 1].map((i) => (
        <div key={i}>
          {i > 0 && (
            <div className="mx-4 h-px" style={{ background: 'var(--border)' }} />
          )}
          <div className="py-4">
            <div
              className="overflow-hidden"
              style={{
                background: 'var(--card)',
                borderRadius: 20,
                boxShadow:
                  '0 1px 2px rgba(0,0,0,0.06), 0 4px 8px rgba(0,0,0,0.04), 0 16px 32px rgba(0,0,0,0.06)',
              }}
            >
              {/* Author header */}
              <div className="flex items-center gap-3 px-4 py-3.5">
                <Skeleton className="h-10 w-10 flex-shrink-0 rounded-full" />
                <div className="min-w-0 flex-1">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="mt-1.5 h-3 w-16" />
                </div>
              </div>
              {/* Media — same 4:5 frame the post carousel uses */}
              <Skeleton
                className="w-full rounded-none"
                style={{ aspectRatio: '4/5', maxHeight: '70vh' }}
              />
              {/* Action row */}
              <div className="flex items-center gap-5 px-4 py-3">
                <Skeleton className="h-6 w-6 rounded-full" />
                <Skeleton className="h-6 w-6 rounded-full" />
              </div>
              {/* Caption lines */}
              <div className="px-4 pb-4">
                <Skeleton className="h-3.5 w-full" />
                <Skeleton className="mt-1.5 h-3.5 w-2/3" />
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function MomentsRoute() {
  return (
    <AuthGate variant="cricket">
      <RoleGate allowed={['cricket', 'admin']} feature="cricket">
        <MomentsPage />
      </RoleGate>
    </AuthGate>
  );
}
