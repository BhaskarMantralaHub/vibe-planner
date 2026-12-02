'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { useAuthStore, RESET_FLAG_KEY } from '@/stores/auth-store';
import { KeyRound, TriangleAlert } from 'lucide-react';
import { Button, Alert, Text, PasswordInput, MatchStatus, allRequirementsMet } from '@/components/ui';
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui';

// The reset form only shows on the cricket app, so it uses the team colour
// like the other auth cards in AuthGate.
const ACCENT = 'var(--cricket)';

function IconTile({ children }: { children: React.ReactNode }) {
  return (
    <span
      className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl"
      style={{ background: `color-mix(in srgb, ${ACCENT} 10%, transparent)` }}
      aria-hidden
    >
      {children}
    </span>
  );
}

export function ResetPasswordForm() {
  const { updatePassword, authError } = useAuthStore();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const reqMet = allRequirementsMet(password);
  const passwordsMatch = password.length > 0 && confirm.length > 0 && password === confirm;
  const canSubmit = reqMet && passwordsMatch && !saving;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (!reqMet) {
      setError('Please meet all password requirements.');
      return;
    }
    if (!passwordsMatch) {
      setError('Passwords do not match.');
      return;
    }

    setSaving(true);
    const ok = await updatePassword(password);
    setSaving(false);

    if (ok) {
      // Straight into the app; the toast confirms it worked
      sessionStorage.removeItem(RESET_FLAG_KEY);
      useAuthStore.setState({ needsPasswordReset: false });
      toast.success('Password updated. You’re signed in.');
    } else {
      setError(authError || 'Failed to update password.');
    }
  }

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="animate-slide-in w-full max-w-sm">
        <form onSubmit={handleSubmit} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 shadow-xl">
          <div className="mb-6 text-center">
            <IconTile><KeyRound size={24} style={{ color: ACCENT }} /></IconTile>
            <Text as="h2" align="center" size="xl" weight="semibold" tracking="tight" className="mb-2">
              Set New Password
            </Text>
            <Text as="p" align="center" size="md" color="muted" className="text-[15px] leading-relaxed">
              Choose a new password for your account. You&apos;ll be signed in right after.
            </Text>
          </div>

          {error && <Alert variant="error" className="mb-4">{error}</Alert>}

          <div className="mb-3">
            <PasswordInput
              label="New Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete="new-password"
              showRequirements
            />
          </div>

          <div className="mb-2">
            <PasswordInput
              label="Confirm Password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="••••••••"
              autoComplete="new-password"
              error={confirm.length > 0 && password !== confirm ? ' ' : undefined}
            />
          </div>

          <div className="mb-5">
            <MatchStatus password={password} confirm={confirm} />
          </div>

          <button
            type="submit"
            disabled={!canSubmit}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[var(--cricket)] to-[var(--cricket-accent)] px-4 py-3 text-[15px] font-semibold text-white transition-transform active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving && <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />}
            Update Password
          </button>
          <button
            type="button"
            onClick={() => setShowConfirm(true)}
            className="mt-2 w-full cursor-pointer rounded-xl bg-[var(--surface)] px-4 py-3 text-[15px] font-medium text-[var(--text)] transition-colors hover:bg-[var(--border)]"
          >
            Back to Login
          </button>
        </form>

        {/* Leave confirmation dialog */}
        <Dialog open={showConfirm} onOpenChange={setShowConfirm}>
          <DialogContent showClose={false} className="max-w-xs text-center">
            <span
              className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl"
              style={{ background: 'color-mix(in srgb, var(--red) 10%, transparent)' }}
              aria-hidden
            >
              <TriangleAlert size={22} style={{ color: 'var(--red)' }} />
            </span>
            <DialogTitle className="text-center">Leave without resetting?</DialogTitle>
            <DialogDescription className="text-center">
              Your reset link will no longer work.<br />You&apos;ll need to request a new one.
            </DialogDescription>
            <DialogFooter className="mt-5">
              <Button variant="secondary" size="lg" fullWidth onClick={() => setShowConfirm(false)}>
                Stay &amp; reset
              </Button>
              <Button variant="danger" size="lg" fullWidth onClick={() => useAuthStore.getState().logout()}>
                Leave
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
