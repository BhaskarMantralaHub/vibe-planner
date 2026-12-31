'use client';

import { Drawer as VaulDrawer } from 'vaul';
import { useRef, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/// ── Shared Drawer (vaul wrapper) ──
///
/// iOS Safari keyboard handling is delegated entirely to vaul's built-in system:
/// - `repositionInputs` defaults to `true` — vaul repositions the drawer above
///   the keyboard, prevents Safari scroll, and scrolls inputs into view.
/// - `handleOnly` prevents scroll-to-dismiss conflicts with body content.
///
/// IMPORTANT: Do NOT add a custom keyboard-offset system (useKeyboardHeight,
/// manual bottom/transform). Vaul handles this internally. Running two systems
/// causes the "double-shift" bug where the drawer moves up by 2x keyboard height.
///
/// Usage:
/// ```tsx
/// <Drawer open={open} onOpenChange={setOpen}>
///   <DrawerHandle />
///   <DrawerHeader>Title</DrawerHeader>
///   <DrawerBody>
///     <input /> {/* iOS keyboard handling is automatic */}
///   </DrawerBody>
/// </Drawer>
/// ```

/* ── Root ── */
interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  dismissible?: boolean;
}

function Drawer({ open, onOpenChange, children, dismissible = true }: DrawerProps) {
  return (
    <VaulDrawer.Root
      open={open}
      onOpenChange={onOpenChange}
      direction="bottom"
      handleOnly
      dismissible={dismissible}
    >
      <VaulDrawer.Portal>
        {/* Dim only — a full-screen backdrop blur is one of the most expensive
            effects a mid-range phone can composite, and the sheet's own
            elevation already separates it from the page. */}
        <VaulDrawer.Overlay className="fixed inset-0 z-50 bg-black/45" />
        <VaulDrawer.Content
          className="fixed bottom-0 left-0 right-0 z-50 flex flex-col sm:max-w-md sm:mx-auto rounded-t-3xl outline-none"
          style={{
            // The sheet can never outgrow the viewport: the content is a
            // column capped at 100dvh, the handle/header are shrink-0, and
            // DrawerBody (min-h-0 + overflow-y-auto) absorbs the rest by
            // scrolling. Without the cap + column, a tall sheet's top —
            // handle and close button included — is pushed off-screen.
            maxHeight: '100dvh',
            background: 'var(--card)',
            border: '1px solid color-mix(in srgb, var(--border) 40%, transparent)',
            borderBottom: 'none',
            boxShadow: 'inset 0 1px 0 0 var(--inner-glow), 0 -8px 32px rgba(0,0,0,0.18)',
          }}
          aria-describedby={undefined}
        >
          {children}
        </VaulDrawer.Content>
      </VaulDrawer.Portal>
    </VaulDrawer.Root>
  );
}

/* ── Handle (drag bar) ── */
function DrawerHandle() {
  return (
    <VaulDrawer.Handle className="mt-3 mb-1 shrink-0" style={{ background: 'var(--border)' }} />
  );
}

/* ── Title (accessible, hidden by default) ── */
function DrawerTitle({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <VaulDrawer.Title className={cn('sr-only', className)}>
      {children}
    </VaulDrawer.Title>
  );
}

/* ── Header (sticky above scroll) ── */
function DrawerHeader({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <>
      <div className={cn('shrink-0 px-5 py-3', className)}>
        {children}
      </div>
      <div className="h-px shrink-0" style={{ background: 'var(--border)' }} />
    </>
  );
}

/* ── Body (scrollable content — max 70dvh) ──
 *
 * NOTE for anyone adding a sheet whose content GROWS while open (an accordion,
 * a "show more", a lazily-loaded list): `maxHeight` is a trap here. Because
 * DrawerContent is anchored `fixed bottom-0`, content appearing under the cap
 * grows the box UPWARD — the top edge jumps with no transition and whatever the
 * reader is looking at teleports up the screen. Such a sheet wants a FIXED
 * `height: 70dvh` so growth becomes ordinary internal scrolling. That opt-in
 * is the `fixedHeight` prop below; the player sheet takes it, because its
 * season-history skeleton is replaced — once the background innings tier
 * lands — by a table that can be taller than the skeleton, or by nothing at
 * all for a single-season player.
 */
function DrawerBody({ children, className, fixedHeight = false }: { children: ReactNode; className?: string; fixedHeight?: boolean }) {
  const bodyRef = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={bodyRef}
      className={cn('min-h-0 px-5 pt-4 space-y-4 overflow-y-auto overscroll-contain', className)}
      // pb-6 plus the home-indicator inset — with viewport-fit=cover the sheet
      // reaches the physical screen bottom, so content must clear the bar.
      style={{
        // Default is a CAP (short sheets hug their content); `fixedHeight`
        // pins the height instead so in-place growth scrolls internally
        // rather than moving the sheet's top edge — see the note above.
        ...(fixedHeight ? { height: '70dvh' } : { maxHeight: '70dvh' }),
        paddingBottom: 'calc(1.5rem + env(safe-area-inset-bottom, 0px))',
      }}
    >
      {children}
    </div>
  );
}

/* ── Close (for programmatic close buttons) ── */
const DrawerClose = VaulDrawer.Close;

export { Drawer, DrawerHandle, DrawerTitle, DrawerHeader, DrawerBody, DrawerClose };
