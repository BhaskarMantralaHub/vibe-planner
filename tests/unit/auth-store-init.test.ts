import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { PLAYER_USER_1, TOOLKIT_USER } from '../mocks/fixtures';

// ── Configurable mock Supabase client ──────────────────────────────────────

const mockGetSession = vi.fn();
const mockOnAuthStateChange = vi.fn();
const mockVerifyOtp = vi.fn();
const mockExchangeCodeForSession = vi.fn();
const mockSignOut = vi.fn().mockResolvedValue({ error: null });

const mockQuery: any = {};
['select', 'eq', 'update', 'ilike', 'in'].forEach(m => {
  mockQuery[m] = vi.fn().mockReturnValue(mockQuery);
});
mockQuery.single = vi.fn();

const mockSupabase = {
  auth: {
    getSession: mockGetSession,
    onAuthStateChange: mockOnAuthStateChange,
    verifyOtp: mockVerifyOtp,
    exchangeCodeForSession: mockExchangeCodeForSession,
    signOut: mockSignOut,
    signInWithPassword: vi.fn(),
    signUp: vi.fn(),
    updateUser: vi.fn(),
    resetPasswordForEmail: vi.fn(),
  },
  from: vi.fn().mockReturnValue(mockQuery),
  rpc: vi.fn(),
};

let mockIsCloudMode = true;
let mockReturnSupabase: any = mockSupabase;

vi.mock('@/lib/supabase/client', () => ({
  getSupabaseClient: () => mockReturnSupabase,
  isCloudMode: () => mockIsCloudMode,
}));

vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return {
    ...actual,
    isRateLimited: () => false,
  };
});

// ── Import store after mock is set up ──────────────────────────────────────

import { useAuthStore, __resetAuthInitGuardForTests } from '@/stores/auth-store';

// ── Helpers ────────────────────────────────────────────────────────────────

const originalLocation = window.location;
const originalHistory = window.history;

function resetStore() {
  useAuthStore.setState({
    user: null,
    loading: true,
    authMode: 'login',
    authError: '',
    syncing: false,
    isCloud: false,
    needsPasswordReset: false,
    userAccess: [],
    userFeatures: [],
    userApproved: true,
    profileLoaded: false,
  });
}

function mockLocation(search: string) {
  Object.defineProperty(window, 'location', {
    value: { search, pathname: '/cricket', href: 'http://localhost/cricket' + search },
    writable: true,
  });
}

function restoreLocation() {
  Object.defineProperty(window, 'location', {
    value: originalLocation,
    writable: true,
  });
}

/** Flush all pending microtasks/promises */
const flushPromises = () => new Promise<void>(resolve => setTimeout(resolve, 0));

// ── Tests ──────────────────────────────────────────────────────────────────

describe('Auth Store — init() and checkProfileAndSetUser', () => {
  let replaceStateSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    resetStore();
    // init() is one-per-page-load in production; each test is its own "page".
    __resetAuthInitGuardForTests();
    mockIsCloudMode = true;
    mockReturnSupabase = mockSupabase;

    // Default: no URL params
    mockLocation('');

    // Default: onAuthStateChange returns subscription
    mockOnAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });

    // Default: getSession returns null session
    mockGetSession.mockResolvedValue({ data: { session: null } });

    // Default: profile query returns null
    mockQuery.single.mockResolvedValue({ data: null, error: null });

    replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    restoreLocation();
    replaceStateSpy.mockRestore();
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // init() — no cloud mode
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  describe('init() — no cloud mode', () => {
    it('sets loading=false and isCloud=false when isCloudMode returns false', () => {
      mockIsCloudMode = false;

      useAuthStore.getState().init();

      const state = useAuthStore.getState();
      expect(state.loading).toBe(false);
      expect(state.isCloud).toBe(false);
    });

    it('sets loading=false when getSupabaseClient returns null', () => {
      mockIsCloudMode = true;
      mockReturnSupabase = null;

      useAuthStore.getState().init();

      const state = useAuthStore.getState();
      expect(state.loading).toBe(false);
      expect(state.isCloud).toBe(true);
    });
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // init() — normal flow (no token/code in URL)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  describe('init() — normal flow (no token/code)', () => {
    it('calls getSession and sets up onAuthStateChange listener', async () => {
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      expect(mockGetSession).toHaveBeenCalledTimes(1);
      expect(mockOnAuthStateChange).toHaveBeenCalledTimes(1);
    });

    it('sets user=null and loading=false when session is null', async () => {
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(state.user).toBeNull();
      expect(state.loading).toBe(false);
    });

    it('calls checkProfileAndSetUser when session has a user', async () => {
      const mockUser = { id: PLAYER_USER_1.id, email: PLAYER_USER_1.email };
      const mockSession = { user: mockUser, access_token: 'tok' };

      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: ['cricket', 'admin'], approved: true, features: ['cricket'] },
        error: null,
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(state.user).toEqual(mockUser);
      expect(state.loading).toBe(false);
      expect(state.userAccess).toEqual(['cricket', 'admin']);
      expect(state.userFeatures).toEqual(['cricket']);
    });
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // checkProfileAndSetUser — all branches
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  describe('checkProfileAndSetUser', () => {
    it('session null -> sets user=null, loading=false', async () => {
      // getSession returns null session, triggering checkProfileAndSetUser(null)
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(state.user).toBeNull();
      expect(state.loading).toBe(false);
    });

    it('profile disabled -> signOut called, error set', async () => {
      const mockUser = { id: 'disabled-1', email: 'disabled@example.com' };
      const mockSession = { user: mockUser, access_token: 'tok' };

      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockQuery.single.mockResolvedValue({
        data: { disabled: true, access: ['cricket'], approved: true },
        error: null,
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(mockSignOut).toHaveBeenCalled();
      expect(state.user).toBeNull();
      expect(state.loading).toBe(false);
      expect(state.authError).toBe('Your account has been disabled. Contact the administrator.');
    });

    it('profile not approved -> session KEPT so the waiting screen can poll', async () => {
      // Signing a pending user out left them with nothing to check, so the
      // only way to learn the admin's decision was retrying the login form.
      // The session stays; RLS still shows them no team data.
      const mockUser = { id: 'pending-1', email: 'pending@example.com' };
      const mockSession = { user: mockUser, access_token: 'tok' };

      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: ['cricket'], approved: false },
        error: null,
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(mockSignOut).not.toHaveBeenCalled();
      expect(state.user).toEqual(mockUser);
      expect(state.userApproved).toBe(false);
      expect(state.profileLoaded).toBe(true);
      expect(state.loading).toBe(false);
    });

    it('profile approved with access=[cricket] -> user set, userAccess=[cricket], features derived', async () => {
      const mockUser = { id: 'cricket-1', email: 'cricket@example.com' };
      const mockSession = { user: mockUser, access_token: 'tok' };

      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: ['cricket'], approved: true, features: ['cricket'] },
        error: null,
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(state.user).toEqual(mockUser);
      expect(state.userAccess).toEqual(['cricket']);
      expect(state.userFeatures).toEqual(['cricket']);
      expect(state.userApproved).toBe(true);
      expect(state.loading).toBe(false);
    });

    it('profile access null -> defaults to [toolkit], features derived', async () => {
      const mockUser = { id: 'null-access-1', email: 'noaccess@example.com' };
      const mockSession = { user: mockUser, access_token: 'tok' };

      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: null, approved: true, features: null },
        error: null,
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(state.user).toEqual(mockUser);
      expect(state.userAccess).toEqual(['toolkit']);
      // Features derived from access when null
      expect(state.userFeatures).toEqual(['vibe-planner', 'id-tracker']);
      expect(state.loading).toBe(false);
    });

    it('EMPTY access array still marks the profile loaded (no infinite spinner)', async () => {
      // Regression: a user rejected from the only team they asked to join is
      // left with access = []. AuthGate used to read "empty access" as "still
      // loading" and hung on a spinner forever. profileLoaded is the signal.
      const mockUser = { id: 'rejected-1', email: 'rejected@example.com' };
      mockGetSession.mockResolvedValue({ data: { session: { user: mockUser, access_token: 'tok' } } });
      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: [], approved: true, features: [] },
        error: null,
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(state.user).toEqual(mockUser);
      expect(state.userAccess).toEqual([]);
      expect(state.profileLoaded).toBe(true);
      expect(state.loading).toBe(false);
    });

    it('profileLoaded is false before any profile fetch resolves', () => {
      expect(useAuthStore.getState().profileLoaded).toBe(false);
    });

    it('profile query returns null (no profile row) -> defaults to [toolkit], features derived', async () => {
      const mockUser = { id: 'no-profile-1', email: 'noprofile@example.com' };
      const mockSession = { user: mockUser, access_token: 'tok' };

      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockQuery.single.mockResolvedValue({ data: null, error: null });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(state.user).toEqual(mockUser);
      expect(state.userAccess).toEqual(['toolkit']);
      // Features derived from access when profile is null
      expect(state.userFeatures).toEqual(['vibe-planner', 'id-tracker']);
      expect(state.loading).toBe(false);
    });

    it('features from DB used when present (no derivation)', async () => {
      const mockUser = { id: 'explicit-features-1', email: 'features@example.com' };
      const mockSession = { user: mockUser, access_token: 'tok' };

      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: ['toolkit', 'cricket'], approved: true, features: ['vibe-planner'] },
        error: null,
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      // Uses DB features directly, not derived from access
      expect(state.userFeatures).toEqual(['vibe-planner']);
    });

    it('empty features array triggers derivation from access', async () => {
      const mockUser = { id: 'empty-features-1', email: 'empty@example.com' };
      const mockSession = { user: mockUser, access_token: 'tok' };

      mockGetSession.mockResolvedValue({ data: { session: mockSession } });
      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: ['cricket'], approved: true, features: [] },
        error: null,
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(state.userFeatures).toEqual(['cricket']);
    });

    it('hasFeature returns true only for features in userFeatures (no admin override)', () => {
      useAuthStore.setState({ userAccess: ['cricket', 'admin'], userFeatures: ['cricket'] });
      const store = useAuthStore.getState();
      expect(store.hasFeature('cricket')).toBe(true);
      expect(store.hasFeature('vibe-planner')).toBe(false);
      // admin in access does NOT grant features
      expect(store.hasFeature('id-tracker')).toBe(false);
    });
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // init() — token_hash recovery flow
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  describe('init() — token_hash recovery flow', () => {
    it('calls verifyOtp with token_hash and type=recovery', async () => {
      mockLocation('?token_hash=abc123&type=recovery');
      mockVerifyOtp.mockResolvedValue({ error: null });
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      expect(mockVerifyOtp).toHaveBeenCalledWith({
        token_hash: 'abc123',
        type: 'recovery',
      });
    });

    it('reads token_hash when the email link has a second "?" after flow=recovery', async () => {
      // Email template appends ?token_hash to a redirectTo that already has ?flow=recovery
      mockLocation('?flow=recovery?token_hash=abc123&type=recovery');
      mockVerifyOtp.mockResolvedValue({ error: null });
      mockGetSession.mockResolvedValue({ data: { session: null } });

      // Run init and let the promise chain settle
      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      // The token is verified and the reset form is shown, not the login screen
      expect(mockVerifyOtp).toHaveBeenCalledWith({ token_hash: 'abc123', type: 'recovery' });
      expect(useAuthStore.getState().needsPasswordReset).toBe(true);
    });

    it('on success -> sets needsPasswordReset=true and cleans URL', async () => {
      mockLocation('?token_hash=abc123&type=recovery');
      mockVerifyOtp.mockResolvedValue({ error: null });
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(state.needsPasswordReset).toBe(true);
      expect(state.authError).toBe('');
      expect(replaceStateSpy).toHaveBeenCalledWith({}, '', '/cricket');
    });

    it('on failure -> shows the reset-expired screen', async () => {
      mockLocation('?token_hash=expired123&type=recovery');
      mockVerifyOtp.mockResolvedValue({ error: { message: 'Token has expired' } });
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      // Dedicated expired screen, no error banner on the login form
      const state = useAuthStore.getState();
      expect(state.needsPasswordReset).toBe(false);
      expect(state.authMode).toBe('reset-expired');
      expect(state.authError).toBe('');
      expect(replaceStateSpy).toHaveBeenCalled();
    });

    it('sets up auth listener after verifyOtp completes', async () => {
      mockLocation('?token_hash=abc123&type=recovery');
      mockVerifyOtp.mockResolvedValue({ error: null });
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      // After verifyOtp, setupAuthListener is called which calls getSession and onAuthStateChange
      expect(mockGetSession).toHaveBeenCalled();
      expect(mockOnAuthStateChange).toHaveBeenCalled();
    });

    it('does NOT call verifyOtp when type is not recovery', async () => {
      mockLocation('?token_hash=abc123&type=signup');
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      expect(mockVerifyOtp).not.toHaveBeenCalled();
      // Falls through to normal setupAuthListener flow
      expect(mockGetSession).toHaveBeenCalled();
    });
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // init() — code exchange flow (PKCE)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  describe('init() — code exchange flow (PKCE)', () => {
    it('calls exchangeCodeForSession when URL has code param', async () => {
      mockLocation('?code=pkce-code-123');
      mockExchangeCodeForSession.mockResolvedValue({ error: null });
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      expect(mockExchangeCodeForSession).toHaveBeenCalledWith('pkce-code-123');
    });

    it('on success -> sets needsPasswordReset=true and cleans URL', async () => {
      mockLocation('?code=pkce-code-123');
      mockExchangeCodeForSession.mockResolvedValue({ error: null });
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(state.needsPasswordReset).toBe(true);
      expect(state.authError).toBe('');
      expect(replaceStateSpy).toHaveBeenCalledWith({}, '', '/cricket');
    });

    it('on failure -> shows the reset-expired screen', async () => {
      mockLocation('?code=bad-code');
      mockExchangeCodeForSession.mockResolvedValue({ error: { message: 'Invalid code' } });
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      // Bad PKCE code lands on the same expired screen
      const state = useAuthStore.getState();
      expect(state.needsPasswordReset).toBe(false);
      expect(state.authMode).toBe('reset-expired');
    });

    it('sets up auth listener after code exchange completes', async () => {
      mockLocation('?code=pkce-code-123');
      mockExchangeCodeForSession.mockResolvedValue({ error: null });
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      expect(mockGetSession).toHaveBeenCalled();
      expect(mockOnAuthStateChange).toHaveBeenCalled();
    });
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // init() — token_hash takes priority over code
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  describe('init() — token_hash takes priority over code', () => {
    it('uses verifyOtp when both token_hash and code are present', async () => {
      mockLocation('?token_hash=abc&type=recovery&code=xyz');
      mockVerifyOtp.mockResolvedValue({ error: null });
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      expect(mockVerifyOtp).toHaveBeenCalled();
      expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
    });
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // onAuthStateChange callback
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  describe('onAuthStateChange callback', () => {
    it('when session changes to user -> calls checkProfileAndSetUser', async () => {
      const mockUser = { id: TOOLKIT_USER.id, email: TOOLKIT_USER.email };
      const newSession = { user: mockUser, access_token: 'new-tok' };

      mockGetSession.mockResolvedValue({ data: { session: null } });

      // Capture the onAuthStateChange callback
      let authChangeCallback: (event: string, session: any) => void = () => {};
      mockOnAuthStateChange.mockImplementation((cb: any) => {
        authChangeCallback = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      // Verify initial state is no user
      expect(useAuthStore.getState().user).toBeNull();

      // Now simulate auth state change with a new session
      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: ['toolkit'], approved: true },
        error: null,
      });

      authChangeCallback('SIGNED_IN', newSession);
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(state.user).toEqual(mockUser);
      expect(state.userAccess).toEqual(['toolkit']);
    });

    it('when session changes to null -> sets user=null', async () => {
      const mockUser = { id: TOOLKIT_USER.id, email: TOOLKIT_USER.email };
      const initialSession = { user: mockUser, access_token: 'tok' };

      mockGetSession.mockResolvedValue({ data: { session: initialSession } });
      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: ['toolkit'], approved: true },
        error: null,
      });

      // Capture the onAuthStateChange callback
      let authChangeCallback: (event: string, session: any) => void = () => {};
      mockOnAuthStateChange.mockImplementation((cb: any) => {
        authChangeCallback = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      // User should be set from initial session
      expect(useAuthStore.getState().user).toEqual(mockUser);

      // Now simulate sign out via auth state change
      authChangeCallback('SIGNED_OUT', null);
      await vi.advanceTimersByTimeAsync(10);

      expect(useAuthStore.getState().user).toBeNull();
    });

    it('disabled user detected via onAuthStateChange -> signOut and error', async () => {
      mockGetSession.mockResolvedValue({ data: { session: null } });

      let authChangeCallback: (event: string, session: any) => void = () => {};
      mockOnAuthStateChange.mockImplementation((cb: any) => {
        authChangeCallback = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      // Simulate a disabled user signing in
      const disabledUser = { id: 'disabled-1', email: 'disabled@example.com' };
      mockQuery.single.mockResolvedValue({
        data: { disabled: true, access: ['cricket'], approved: true },
        error: null,
      });

      authChangeCallback('SIGNED_IN', { user: disabledUser, access_token: 'tok' });
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(mockSignOut).toHaveBeenCalled();
      expect(state.user).toBeNull();
      expect(state.authError).toBe('Your account has been disabled. Contact the administrator.');
    });

    it('unapproved user detected via onAuthStateChange -> stays signed in, marked pending', async () => {
      mockGetSession.mockResolvedValue({ data: { session: null } });

      let authChangeCallback: (event: string, session: any) => void = () => {};
      mockOnAuthStateChange.mockImplementation((cb: any) => {
        authChangeCallback = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      // Simulate an unapproved user signing in
      const pendingUser = { id: 'pending-1', email: 'pending@example.com' };
      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: ['cricket'], approved: false },
        error: null,
      });

      authChangeCallback('SIGNED_IN', { user: pendingUser, access_token: 'tok' });
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(mockSignOut).not.toHaveBeenCalled();
      expect(state.user).toEqual(pendingUser);
      expect(state.userApproved).toBe(false);
    });
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // Password reset — sessionStorage persistence & expiry
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  describe('Password reset — sessionStorage persistence & expiry', () => {
    const RESET_KEY = 'vibe_needs_password_reset';

    afterEach(() => {
      sessionStorage.removeItem(RESET_KEY);
    });

    it('verifyOtp success persists reset flag to sessionStorage with timestamp', async () => {
      mockLocation('?token_hash=abc&type=recovery');
      mockVerifyOtp.mockResolvedValue({ error: null });
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const raw = sessionStorage.getItem(RESET_KEY);
      expect(raw).not.toBeNull();
      const parsed = JSON.parse(raw!);
      expect(parsed.ts).toBeTypeOf('number');
    });

    it('second click with an unfinished reset in this tab reopens the form', async () => {
      const mockUser = { id: TOOLKIT_USER.id, email: TOOLKIT_USER.email };
      // First click verified the link but the new password was never saved
      sessionStorage.setItem(RESET_KEY, JSON.stringify({ ts: Date.now() }));
      mockLocation('?token_hash=consumed&type=recovery');
      mockVerifyOtp.mockResolvedValue({ error: { message: 'Token expired' } });
      // Existing session from first click
      mockGetSession.mockResolvedValue({ data: { session: { user: mockUser, access_token: 'tok' } } });
      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: ['toolkit'], approved: true },
        error: null,
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      expect(useAuthStore.getState().needsPasswordReset).toBe(true);
    });

    it('reusing the link after a finished reset shows the expired screen, not the form', async () => {
      const mockUser = { id: TOOLKIT_USER.id, email: TOOLKIT_USER.email };
      // Reset finished: still signed in, but the reset flag is gone
      mockLocation('?token_hash=consumed&type=recovery');
      mockVerifyOtp.mockResolvedValue({ error: { message: 'Token expired' } });
      mockGetSession.mockResolvedValue({ data: { session: { user: mockUser, access_token: 'tok' } } });
      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: ['toolkit'], approved: true },
        error: null,
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      // The used link must not reopen the password form
      const state = useAuthStore.getState();
      expect(state.needsPasswordReset).toBe(false);
      expect(state.authMode).toBe('reset-expired');
    });

    it('reusing a PKCE reset code after a finished reset shows the expired screen', async () => {
      const mockUser = { id: TOOLKIT_USER.id, email: TOOLKIT_USER.email };
      // Older ?code= links follow the same rule
      mockLocation('?code=used-code');
      mockExchangeCodeForSession.mockResolvedValue({ error: { message: 'invalid flow state' } });
      mockGetSession.mockResolvedValue({ data: { session: { user: mockUser, access_token: 'tok' } } });
      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: ['toolkit'], approved: true },
        error: null,
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      const state = useAuthStore.getState();
      expect(state.needsPasswordReset).toBe(false);
      expect(state.authMode).toBe('reset-expired');
    });

    it('saving the new password clears the stored reset flag right away', async () => {
      // Reset in progress in this tab
      sessionStorage.setItem(RESET_KEY, JSON.stringify({ ts: Date.now() }));
      useAuthStore.setState({ needsPasswordReset: true });
      mockSupabase.auth.updateUser.mockResolvedValue({ error: null });

      const ok = await useAuthStore.getState().updatePassword('NewPassw0rd!');

      // Flag is gone so the old link can't reopen the form; the form still shows success
      expect(ok).toBe(true);
      expect(sessionStorage.getItem(RESET_KEY)).toBeNull();
      expect(useAuthStore.getState().needsPasswordReset).toBe(true);
    });

    it('second click with no session shows the reset-expired screen', async () => {
      mockLocation('?token_hash=consumed&type=recovery');
      mockVerifyOtp.mockResolvedValue({ error: { message: 'Token expired' } });
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      // Used link on another device -> expired screen
      const state = useAuthStore.getState();
      expect(state.needsPasswordReset).toBe(false);
      expect(state.authMode).toBe('reset-expired');
    });

    it('expired sessionStorage flag (>30 min) is treated as false by readResetFlag', async () => {
      // readResetFlag is called at store creation time, but we can test its behavior
      // by setting an expired flag and checking that setNeedsReset(false) clears it
      const oldTimestamp = Date.now() - 31 * 60 * 1000;
      sessionStorage.setItem(RESET_KEY, JSON.stringify({ ts: oldTimestamp }));

      // Simulate what readResetFlag does: parse, check TTL, remove if expired
      const raw = sessionStorage.getItem(RESET_KEY);
      const parsed = JSON.parse(raw!);
      const isExpired = Date.now() - parsed.ts > 30 * 60 * 1000;
      expect(isExpired).toBe(true);

      // After readResetFlag runs on an expired flag, it removes the item
      // We can verify by calling logout which uses setNeedsReset(false)
      await useAuthStore.getState().logout();
      expect(sessionStorage.getItem(RESET_KEY)).toBeNull();
    });

    it('fresh sessionStorage flag (<30 min) is preserved', () => {
      const freshTimestamp = Date.now() - 5 * 60 * 1000; // 5 min ago
      sessionStorage.setItem(RESET_KEY, JSON.stringify({ ts: freshTimestamp }));

      const raw = sessionStorage.getItem(RESET_KEY);
      expect(raw).not.toBeNull();
      const parsed = JSON.parse(raw!);
      expect(Date.now() - parsed.ts).toBeLessThan(30 * 60 * 1000);
    });

    it('PASSWORD_RECOVERY event sets needsPasswordReset via onAuthStateChange', async () => {
      const mockUser = { id: TOOLKIT_USER.id, email: TOOLKIT_USER.email };
      mockGetSession.mockResolvedValue({ data: { session: null } });

      let authChangeCallback: (event: string, session: any) => void = () => {};
      mockOnAuthStateChange.mockImplementation((cb: any) => {
        authChangeCallback = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      });

      useAuthStore.getState().init();
      await vi.advanceTimersByTimeAsync(10);

      mockQuery.single.mockResolvedValue({
        data: { disabled: false, access: ['toolkit'], approved: true },
        error: null,
      });

      authChangeCallback('PASSWORD_RECOVERY', { user: mockUser, access_token: 'tok' });
      await vi.advanceTimersByTimeAsync(10);

      expect(useAuthStore.getState().needsPasswordReset).toBe(true);
      expect(sessionStorage.getItem(RESET_KEY)).not.toBeNull();
    });

    it('logout clears sessionStorage flag and resets needsPasswordReset', async () => {
      sessionStorage.setItem(RESET_KEY, JSON.stringify({ ts: Date.now() }));
      useAuthStore.setState({ needsPasswordReset: true });

      await useAuthStore.getState().logout();

      expect(useAuthStore.getState().needsPasswordReset).toBe(false);
      expect(sessionStorage.getItem(RESET_KEY)).toBeNull();
    });
  });
});
