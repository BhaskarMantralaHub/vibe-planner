'use client';

import { useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useCricketStore } from '@/stores/cricket-store';
import { getSupabaseClient } from '@/lib/supabase/client';
import { Drawer, DrawerHandle, DrawerHeader, DrawerTitle, DrawerBody } from '@/components/ui';
import { Bell } from 'lucide-react';

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString();
}

export default function NotificationBell() {
  const { notifications, clearNotifications } = useCricketStore();
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const markOneRead = (notifId: string) => {
    useCricketStore.setState({
      notifications: useCricketStore.getState().notifications.map((n) =>
        n.id === notifId ? { ...n, is_read: true } : n,
      ),
    });
    const supabase = getSupabaseClient();
    supabase?.from('cricket_notifications').update({ is_read: true }).eq('id', notifId).then(() => {});
  };

  const handleNotificationClick = (notifId: string, postId: string | null, type: string) => {
    setOpen(false);
    markOneRead(notifId);

    // join_request/approval — pending members are shown on the ROSTER view,
    // so say so explicitly and navigate unconditionally.
    //
    // This was `if (pathname !== '/cricket') router.push('/cricket')`, which
    // failed in both halves. `pathname` excludes the hash and search, so a
    // reader sitting on /cricket#expenses (Finances) already satisfied
    // `pathname === '/cricket'` and the tap did nothing whatsoever — the
    // notification cleared and the pending member never appeared. And a bare
    // /cricket would not have reset the view anyway: it names no view, and
    // the dashboard remembers the last one. Same root cause as the
    // hamburger's Roster entry; see the note in lib/nav.tsx.
    if (type === 'join_request' || type === 'approval' || !postId) {
      router.push('/cricket?view=players');
      return;
    }

    if (pathname === '/cricket/moments') {
      window.dispatchEvent(new CustomEvent('gallery-scroll-to', { detail: postId }));
    } else {
      router.push('/cricket/moments');
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('gallery-scroll-to', { detail: postId }));
      }, 500);
    }
  };

  const handleClear = () => {
    clearNotifications();
    setOpen(false);
  };

  return (
    <>
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-[var(--text)] transition-colors active:bg-[var(--hover-bg)]"
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        title="Notifications"
      >
        {/* Unread is carried by the red badge alone; the bell stays ink */}
        <Bell size={21} aria-hidden />
        {unreadCount > 0 && (
          <span className="absolute top-1.5 right-1.5 min-w-[17px] h-[17px] flex items-center justify-center rounded-full text-[10px] font-semibold text-white px-1 tabular-nums" style={{ background: 'var(--danger-fill)', boxShadow: '0 0 0 2px var(--bg)' }}>
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* The panel is a bottom sheet (shared vaul Drawer, same as the duty
          sheets), not a popover: the old popover closed on ANY scroll — its
          own close-on-scroll listener — so on iPhone it vanished mid-read
          the moment the list moved. The sheet has its own scroll container
          and stays up until it is dismissed or a notification is tapped. */}
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerHandle />
        <DrawerHeader>
          <div className="flex items-center justify-between">
            {/* The DrawerTitle IS the visible heading (not-sr-only overrides
                the shared component's hidden default): a separate visible
                <h4> alongside the sr-only title made screen readers announce
                "Notifications" twice. */}
            <DrawerTitle className="not-sr-only text-[14px] font-bold text-[var(--text)]">Notifications</DrawerTitle>
            {notifications.length > 0 && (
              <button onClick={handleClear}
                className="inline-flex min-h-11 items-center px-3 -mr-3 text-[11px] font-semibold cursor-pointer" style={{ color: 'var(--red)' }}>
                Clear all
              </button>
            )}
          </div>
        </DrawerHeader>
        <DrawerBody className="px-0 pt-0 space-y-0">
          {notifications.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-[13px] text-[var(--muted)]">All caught up!</p>
            </div>
          ) : (
            notifications.slice(0, 30).map((n) => (
              <button
                key={n.id}
                onClick={() => handleNotificationClick(n.id, n.post_id, n.type)}
                className="w-full flex items-start gap-2.5 px-4 py-3 text-left cursor-pointer hover:bg-[var(--hover-bg)] transition-colors"
                style={{ background: n.is_read ? 'transparent' : 'color-mix(in srgb, var(--cricket) 6%, transparent)' }}
              >
                <div className="mt-1.5 w-2 h-2 rounded-full shrink-0" style={{ background: n.is_read ? 'transparent' : 'var(--cricket)' }} />
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] text-[var(--text)] leading-snug">{n.message}</p>
                  <p className="text-[11px] text-[var(--dim)] mt-0.5">{timeAgo(n.created_at)}</p>
                </div>
              </button>
            ))
          )}
        </DrawerBody>
      </Drawer>
    </>
  );
}
