import { create } from 'zustand';
import type {
  CricketPlayer,
  CricketSeason,
  CricketSeasonPlayer,
  CricketScheduleMatch,
  CricketExpense,
  CricketExpenseSplit,
  CricketSettlement,
  CricketSeasonFee,
  CricketSponsorship,
  GalleryPost,
  GalleryTag,
  GalleryComment,
  GalleryLike,
  CommentReaction,
  GalleryNotification,
  PendingMember,
} from '@/types/cricket';
import { getSupabaseClient, isCloudMode } from '@/lib/supabase/client';
import { perfStart, perfEnd } from '@/lib/perf';
import { useAuthStore } from '@/stores/auth-store';
import { useUIStore } from '@/stores/ui-store';
import { toast } from 'sonner';

/// Get current team ID from auth store (for multi-team query filtering)
function getCurrentTeamId(): string | null {
  return useAuthStore.getState().currentTeamId;
}

/// Get current team ID for write operations — logs warning if null (prevents orphaned data)
function requireTeamId(): string | null {
  const teamId = getCurrentTeamId();
  if (!teamId) {
    console.warn('[cricket] team_id is null — data may be orphaned. Team context not yet loaded.');
    toast.error('Team not loaded yet. Please refresh and try again.');
  }
  return teamId;
}
import { computeSplitAmounts } from '@/app/(tools)/cricket/lib/utils';

const LOCAL_KEY = 'cricket_data';
const GALLERY_PAGE_SIZE = 20;

function genId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

/**
 * Which season to show after a load.
 *
 * KEEPS the current selection whenever it is still valid, and only falls back to
 * the automatic pick when there isn't one. Every load used to overwrite the
 * selection with `pickCurrentSeason`, which prefers the ACTIVE season — so an
 * admin who deliberately switched to a non-active season (collecting Fall dues
 * while Spring stays active for the playoffs) was pulled back to Spring by the
 * next background revalidation, with no visible cause. The damage is real
 * rather than cosmetic: `cricket_season_fees` rows are stamped with
 * `selectedSeasonId`, so the next payment recorded would land on Spring.
 *
 * A selection that no longer exists — deleted season, or a team switch, since
 * seasons are queried per team — falls through to the automatic pick.
 */
function resolveSeason(seasons: CricketSeason[], current: string | null): string | null {
  if (current && seasons.some((s) => s.id === current)) return current;
  return pickCurrentSeason(seasons);
}

function pickCurrentSeason(seasons: CricketSeason[]): string | null {
  if (seasons.length === 0) return null;

  // 1. Prefer the season explicitly marked as active by user
  const active = seasons.find((s) => s.is_active);
  if (active) return active.id;

  // 2. Fallback: match by current month → season type
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const currentType = month >= 2 && month <= 4 ? 'spring'
    : month >= 5 && month <= 8 ? 'summer' : 'fall';

  const exact = seasons.find((s) => s.season_type === currentType && s.year === year);
  if (exact) return exact.id;

  const sameYear = seasons.find((s) => s.year === year);
  if (sameYear) return sameYear.id;

  // 3. Most recent
  const sorted = [...seasons].sort((a, b) => b.year - a.year);
  return sorted[0]?.id ?? null;
}

interface LocalData {
  players: CricketPlayer[];
  seasons: CricketSeason[];
  expenses: CricketExpense[];
  splits: CricketExpenseSplit[];
  settlements: CricketSettlement[];
}

function localLoad(): LocalData {
  if (typeof window === 'undefined') return { players: [], seasons: [], expenses: [], splits: [], settlements: [] };
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return { players: [], seasons: [], expenses: [], splits: [], settlements: [] };
    return JSON.parse(raw) as LocalData;
  } catch {
    return { players: [], seasons: [], expenses: [], splits: [], settlements: [] };
  }
}

function localSave(data: LocalData): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(data));
  } catch {
    // Storage full
  }
}

interface CricketState {
  players: CricketPlayer[];
  seasons: CricketSeason[];
  /** Per-season rosters. Loaded for every season of the team, not just the
   *  selected one, so a player sheet can show their whole history. */
  seasonPlayers: CricketSeasonPlayer[];
  /** Schedule rows seeded by get_dashboard_data's 'matches' key (perf plan
   *  step 3, migration 013). Written ONLY when the RPC response carries the
   *  key — before the migration is applied the key is absent and this pair
   *  keeps its initial value, so consumers fall back to their own fetches
   *  exactly as before. A first-paint seed only: MatchSchedule and Home
   *  revalidate with their own per-mount fetches, so match time/venue never
   *  live on loadAll's 180s TTL as their only freshness path. */
  scheduleMatches: CricketScheduleMatch[];
  scheduleMatchesTeamId: string | null;
  expenses: CricketExpense[];
  splits: CricketExpenseSplit[];
  settlements: CricketSettlement[];
  fees: CricketSeasonFee[];
  sponsorships: CricketSponsorship[];
  gallery: GalleryPost[];
  galleryTags: GalleryTag[];
  galleryComments: GalleryComment[];
  galleryLikes: GalleryLike[];
  commentReactions: CommentReaction[];
  notifications: GalleryNotification[];
  loading: boolean;
  loadingMoreGallery: boolean;
  hasMoreGallery: boolean;
  galleryOffset: number;
  selectedSeasonId: string | null;
  lastLoadedAt: number | null;
  lastLoadedTeamId: string | null;
  galleryLoadedAt: number | null;
  galleryLoadedTeamId: string | null;
  adminUserIds: string[];
  signedUpEmails: string[];
  pendingMembers: PendingMember[];

  // UI state
  showPlayerForm: boolean;
  showExpenseForm: boolean;
  showSettleForm: boolean;
  editingPlayer: string | null;

  // Actions
  loadAll: (userId: string, forceRefresh?: boolean) => Promise<void>;
  loadMoments: (userId: string) => Promise<void>;
  loadSeasons: () => Promise<void>;
  loadMoreGallery: () => Promise<void>;

  // Players
  addPlayer: (userId: string, data: { name: string; jersey_number: number | null; phone: string | null; player_role: string | null; batting_style: string | null; bowling_style: string | null; cricclub_id: string | null; shirt_size: string | null; email: string | null; designation: string | null; photo_url?: string | null; is_guest?: boolean; linked_user_id?: string | null }) => void;
  updatePlayer: (id: string, updates: Partial<CricketPlayer>) => void;
  removePlayer: (id: string) => void;
  restorePlayer: (id: string) => void;

  // Season rosters
  /** Put a player on a season's roster. Idempotent — re-adding is a no-op. */
  enrollInSeason: (seasonId: string, playerId: string, isGuest?: boolean) => Promise<boolean>;
  /** Take a player off a season's roster, leaving every other season alone. */
  removeFromSeason: (seasonId: string, playerId: string) => Promise<boolean>;
  /**
   * Assign (or clear, with null) captain / vice-captain for ONE season via the
   * atomic `set_season_designation` RPC — it displaces the current holder and
   * keeps `cricket_players.designation` (the CURRENT designation) in sync when
   * the season is the active one. Returns false on any failure so the UI can
   * never toast success for a write that did not happen.
   */
  setSeasonDesignation: (seasonId: string, playerId: string, designation: 'captain' | 'vice-captain' | null) => Promise<boolean>;

  // Seasons
  addSeason: (userId: string, data: { name: string; year: number; season_type: string }) => void;
  updateSeason: (id: string, updates: Partial<CricketSeason>) => void;
  setSelectedSeason: (id: string | null) => void;

  // Expenses
  addExpense: (
    userId: string,
    seasonId: string,
    data: { category: string; description: string; amount: number; expense_date: string; receipt_urls?: string[] | null },
    createdBy?: string,
    receiptFiles?: Blob[],
  ) => void;
  updateExpense: (id: string, updates: Partial<CricketExpense>, updatedBy?: string) => void;
  deleteExpense: (id: string, deletedBy?: string) => void;
  permanentDeleteExpense: (id: string) => void;
  restoreExpense: (id: string) => void;

  // Settlements
  addSettlement: (
    userId: string,
    seasonId: string,
    data: { from_player: string; to_player: string; amount: number; settled_date: string },
  ) => void;
  deleteSettlement: (id: string) => void;

  // Fees
  recordFee: (seasonId: string, playerId: string, amountPaid: number, markedBy?: string) => void;
  deleteFee: (id: string) => void;

  // Sponsorships
  addSponsorship: (seasonId: string, data: { sponsor_name: string; amount: number; sponsored_date: string; notes: string | null }, createdBy?: string) => void;
  updateSponsorship: (id: string, updates: Partial<CricketSponsorship>, updatedBy?: string) => void;
  deleteSponsorship: (id: string, deletedBy?: string) => void;
  restoreSponsorship: (id: string) => void;

  // Gallery
  addGalleryPost: (userId: string, seasonId: string, photoUrls: string[], caption: string | null, postedBy: string | null, tagPlayerIds: string[]) => void;
  updateGalleryPost: (id: string, caption: string | null, newTagPlayerIds: string[]) => void;
  deleteGalleryPost: (id: string) => void;
  addGalleryComment: (postId: string, userId: string, commentBy: string | null, text: string) => void;
  updateGalleryComment: (id: string, text: string) => void;
  deleteGalleryComment: (id: string) => void;
  toggleGalleryLike: (postId: string, userId: string, likerName?: string) => void;
  toggleCommentReaction: (commentId: string, userId: string, emoji: string) => void;
  createNotifications: (postId: string, recipientUserIds: string[], type: 'tag' | 'comment' | 'like', message: string) => void;
  markNotificationsRead: () => void;
  clearNotifications: () => void;

  // Pending members
  approveMember: (userId: string) => Promise<void>;
  rejectMember: (userId: string) => Promise<void>;

  // UI
  setShowPlayerForm: (show: boolean) => void;
  setShowExpenseForm: (show: boolean) => void;
  setShowSettleForm: (show: boolean) => void;
  setEditingPlayer: (id: string | null) => void;
}

export const useCricketStore = create<CricketState>((set, get) => ({
  players: [],
  seasons: [],
  seasonPlayers: [],
  scheduleMatches: [],
  scheduleMatchesTeamId: null,
  expenses: [],
  splits: [],
  settlements: [],
  fees: [],
  sponsorships: [],
  gallery: [],
  galleryTags: [],
  galleryComments: [],
  galleryLikes: [],
  commentReactions: [],
  notifications: [],
  loading: true,
  loadingMoreGallery: false,
  hasMoreGallery: false,
  galleryOffset: 0,
  selectedSeasonId: null,
  lastLoadedAt: null,
  lastLoadedTeamId: null,
  galleryLoadedAt: null,
  galleryLoadedTeamId: null,
  adminUserIds: [],
  signedUpEmails: [],
  pendingMembers: [],

  showPlayerForm: false,
  showExpenseForm: false,
  showSettleForm: false,
  editingPlayer: null,

  loadAll: async (userId: string, forceRefresh = false) => {
    const STALE_MS = 180_000; // 3 minutes
    const { lastLoadedAt, lastLoadedTeamId } = get();
    const teamId = getCurrentTeamId();

    // Skip if data is fresh and same team (unless forced)
    if (!forceRefresh && lastLoadedAt && lastLoadedTeamId === teamId && Date.now() - lastLoadedAt < STALE_MS) {
      set({ loading: false });
      return;
    }

    // Only the FIRST load for a team blanks the page. A revalidation (e.g. the
    // tab regaining focus) keeps the screen mounted, or it would unmount any
    // open form and lose what was typed; TopProgressBar shows it instead.
    const hasData = lastLoadedAt !== null && lastLoadedTeamId === teamId;
    if (!hasData) set({ loading: true });
    let perfToken: string | undefined;
    const ui = useUIStore.getState();
    ui.beginLoad();
    try {

    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      if (!supabase) { set({ loading: false }); return; }
      // Mark starts after the client guard so a missing client doesn't
      // log a ~0ms sample that dilutes the baseline.
      perfToken = perfStart('cricket:loadAll');

      /**
       * Season rosters are fetched as their own query rather than being added to
       * get_dashboard_data. The RPC is a reviewed SQL function, and this is ~20
       * rows per season, so one extra round-trip running in PARALLEL costs less
       * than a schema change to it. Runs on both the RPC and fallback paths.
       */
      const rosterQuery = teamId
        ? supabase.from('cricket_season_players').select('*').eq('team_id', teamId)
        : supabase.from('cricket_season_players').select('*');

      // Try batch RPC first (1 round-trip), fall back to parallel queries (13 round-trips)
      const [{ data: dashboard, error: rpcError }, rosterRes] = await Promise.all([
        supabase.rpc('get_dashboard_data', {
          p_team_id: teamId,
          p_gallery_limit: GALLERY_PAGE_SIZE,
        }),
        rosterQuery,
      ]);

      // Loaded but NOT yet used for filtering anywhere — every roster read is
      // still team-wide. Landing the data first keeps this step behaviour-free.
      const seasonPlayers = (rosterRes.data ?? []) as CricketSeasonPlayer[];
      if (rosterRes.error) {
        console.error('[cricket] season roster load failed:', rosterRes.error);
      }

      let players: CricketPlayer[], seasons: CricketSeason[], expenses: CricketExpense[],
        splits: CricketExpenseSplit[], settlements: CricketSettlement[], fees: CricketSeasonFee[],
        sponsorships: CricketSponsorship[], gallery: GalleryPost[], galleryTags: GalleryTag[],
        galleryComments: GalleryComment[], galleryLikes: GalleryLike[],
        commentReactions: CommentReaction[], notifications: GalleryNotification[];

      // Perf plan step 3: the schedule seed, set only in the RPC branch
      // below and only when the response carries the 'matches' key. Null
      // (fallback path, or key absent) leaves the store pair untouched.
      let scheduleSeed: { scheduleMatches: CricketScheduleMatch[]; scheduleMatchesTeamId: string | null } | null = null;

      if (!rpcError && dashboard) {
        // RPC succeeded — parse single JSON response
        const d = dashboard as Record<string, unknown[]>;
        players = (d.players ?? []) as CricketPlayer[];
        seasons = (d.seasons ?? []) as CricketSeason[];
        expenses = (d.expenses ?? []) as CricketExpense[];
        splits = (d.splits ?? []) as CricketExpenseSplit[];
        settlements = (d.settlements ?? []) as CricketSettlement[];
        fees = (d.fees ?? []) as CricketSeasonFee[];
        sponsorships = (d.sponsorships ?? []) as CricketSponsorship[];
        gallery = (d.gallery ?? []) as GalleryPost[];
        galleryTags = (d.gallery_tags ?? []) as GalleryTag[];
        galleryComments = (d.gallery_comments ?? []) as GalleryComment[];
        galleryLikes = (d.gallery_likes ?? []) as GalleryLike[];
        commentReactions = (d.comment_reactions ?? []) as CommentReaction[];
        notifications = (d.notifications ?? []) as GalleryNotification[];
        // Admin data included in RPC response
        const adminUserIds = (d.admin_user_ids ?? []) as string[];
        const signedUpEmails = (d.signed_up_emails ?? []) as string[];
        const pendingMembers = (d.pending_members ?? []) as PendingMember[];
        set({ adminUserIds, signedUpEmails, pendingMembers });
        // Migration 013 adds a 'matches' key (all of the team's schedule
        // rows, ordered by match_date). Write the seed pair ONLY when the
        // key is present: before the migration is applied it is absent,
        // and the pair must stay untouched so MatchSchedule / Home keep
        // using their own per-mount fetches exactly as before.
        if ('matches' in d) {
          scheduleSeed = {
            scheduleMatches: (d.matches ?? []) as CricketScheduleMatch[],
            scheduleMatchesTeamId: teamId,
          };
        }
      } else {
        // Fallback: parallel queries (RPC not deployed yet or failed)
        if (rpcError) console.warn('[cricket] RPC fallback — get_dashboard_data failed:', rpcError.message);

        let playersQ = supabase.from('cricket_players').select('*').order('created_at');
        let seasonsQ = supabase.from('cricket_seasons').select('*').order('year', { ascending: false });
        let expensesQ = supabase.from('cricket_expenses').select('*').order('expense_date', { ascending: false });
        let settlementsQ = supabase.from('cricket_settlements').select('*').order('settled_date', { ascending: false });
        let feesQ = supabase.from('cricket_season_fees').select('*').order('created_at');
        let sponsorsQ = supabase.from('cricket_sponsorships').select('*').order('created_at');
        let galleryQ = supabase.from('cricket_gallery').select('*').is('deleted_at', null).order('created_at', { ascending: false }).limit(GALLERY_PAGE_SIZE);
        let commentsQ = supabase.from('cricket_gallery_comments').select('*').order('created_at');
        let notificationsQ = supabase.from('cricket_notifications').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(50);

        if (teamId) {
          playersQ = playersQ.eq('team_id', teamId);
          seasonsQ = seasonsQ.eq('team_id', teamId);
          expensesQ = expensesQ.eq('team_id', teamId);
          settlementsQ = settlementsQ.eq('team_id', teamId);
          feesQ = feesQ.eq('team_id', teamId);
          sponsorsQ = sponsorsQ.eq('team_id', teamId);
          galleryQ = galleryQ.eq('team_id', teamId);
          commentsQ = commentsQ.eq('team_id', teamId);
          notificationsQ = notificationsQ.eq('team_id', teamId);
        }

        const [pR, sR, eR, spR, stR, fR, spnR, gR, gtR, gcR, glR, crR, nR] = await Promise.all([
          playersQ, seasonsQ, expensesQ,
          supabase.from('cricket_expense_splits').select('*'),
          settlementsQ, feesQ, sponsorsQ, galleryQ,
          supabase.from('cricket_gallery_tags').select('*'),
          commentsQ,
          supabase.from('cricket_gallery_likes').select('*'),
          supabase.from('cricket_comment_reactions').select('*'),
          notificationsQ,
        ]);

        players = (pR.data ?? []) as CricketPlayer[];
        seasons = (sR.data ?? []) as CricketSeason[];
        expenses = (eR.data ?? []) as CricketExpense[];
        const expenseIds = new Set(expenses.map(e => e.id));
        splits = ((spR.data ?? []) as (CricketExpenseSplit & { cricket_expenses?: unknown })[])
          .map(({ cricket_expenses: _, ...s }) => s as CricketExpenseSplit)
          .filter(s => expenseIds.has(s.expense_id));
        settlements = (stR.data ?? []) as CricketSettlement[];
        fees = (fR.data ?? []) as CricketSeasonFee[];
        sponsorships = (spnR.data ?? []) as CricketSponsorship[];
        gallery = (gR.data ?? []) as GalleryPost[];
        galleryTags = (gtR.data ?? []) as GalleryTag[];
        galleryComments = (gcR.data ?? []) as GalleryComment[];
        galleryLikes = (glR.data ?? []) as GalleryLike[];
        commentReactions = (crR.data ?? []) as CommentReaction[];
        notifications = (nR.data ?? []) as GalleryNotification[];
      }

      const selectedSeasonId = resolveSeason(seasons, get().selectedSeasonId);
      const hasMoreGallery = gallery.length === GALLERY_PAGE_SIZE;
      set({ players, seasons, seasonPlayers, ...(scheduleSeed ?? {}), expenses, splits, settlements, fees, sponsorships, gallery, galleryTags, galleryComments, galleryLikes, commentReactions, notifications, selectedSeasonId, hasMoreGallery, galleryOffset: gallery.length, loading: false, lastLoadedAt: Date.now(), lastLoadedTeamId: teamId });
    } else {
      perfToken = perfStart('cricket:loadAll');
      const data = localLoad();
      const selectedSeasonId = resolveSeason(data.seasons, get().selectedSeasonId);
      set({ ...data, fees: [], selectedSeasonId, hasMoreGallery: false, galleryOffset: 0, loading: false });
    }
    } finally {
      perfEnd('cricket:loadAll', perfToken);
      ui.endLoad();
    }
  },

  loadMoments: async (userId: string) => {
    const GALLERY_STALE_MS = 180_000; // 3 minutes — same TTL as loadAll
    const { galleryLoadedAt, galleryLoadedTeamId, lastLoadedAt, lastLoadedTeamId } = get();
    const teamId = getCurrentTeamId();

    // Skip if the gallery was loaded for this team within the TTL. The
    // gallery keeps its own freshness stamp (galleryLoadedAt), separate
    // from loadAll's lastLoadedAt: the two loaders fetch it under
    // different conditions, so one must not speak for the other. A skip
    // is not a load — no spinner, no progress bar, no perf sample.
    if (
      galleryLoadedAt !== null &&
      galleryLoadedTeamId === teamId &&
      Date.now() - galleryLoadedAt < GALLERY_STALE_MS
    ) {
      set({ loading: false });
      return;
    }

    // Only the FIRST gallery load blanks the page. A revalidation (the
    // tab regaining focus re-fires the auth listener, which re-runs this
    // load) keeps the feed on screen; TopProgressBar shows it instead.
    // lastLoadedAt counts as "data exists" because loadAll fills the
    // gallery too.
    const hasGalleryData =
      (galleryLoadedAt !== null && galleryLoadedTeamId === teamId) ||
      (lastLoadedAt !== null && lastLoadedTeamId === teamId);
    if (!hasGalleryData) set({ loading: true });
    let perfToken: string | undefined;
    const ui = useUIStore.getState();
    ui.beginLoad();
    try {

    if (!isCloudMode()) {
      perfToken = perfStart('cricket:loadMoments');
      const data = localLoad();
      const selectedSeasonId = resolveSeason(data.seasons, get().selectedSeasonId);
      set({ ...data, fees: [], selectedSeasonId, hasMoreGallery: false, galleryOffset: 0, loading: false, galleryLoadedAt: Date.now(), galleryLoadedTeamId: teamId });
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) { set({ loading: false }); return; }
    // Mark starts after the client guard so a missing client doesn't
    // log a ~0ms sample that dilutes the baseline.
    perfToken = perfStart('cricket:loadMoments');

    // Batch 1: Gallery posts + essential context only (4 queries instead of 13)
    let playersQ = supabase.from('cricket_players').select('*').order('created_at');
    let seasonsQ = supabase.from('cricket_seasons').select('*').order('year', { ascending: false });
    let galleryQ = supabase.from('cricket_gallery').select('*').is('deleted_at', null).order('created_at', { ascending: false }).limit(GALLERY_PAGE_SIZE);
    let notificationsQ = supabase.from('cricket_notifications').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(50);

    if (teamId) {
      playersQ = playersQ.eq('team_id', teamId);
      seasonsQ = seasonsQ.eq('team_id', teamId);
      galleryQ = galleryQ.eq('team_id', teamId);
      notificationsQ = notificationsQ.eq('team_id', teamId);
    }

    const [playersRes, seasonsRes, galleryRes, notificationsRes] = await Promise.all([
      playersQ, seasonsQ, galleryQ, notificationsQ,
    ]);

    const players = (playersRes.data ?? []) as CricketPlayer[];
    const seasons = (seasonsRes.data ?? []) as CricketSeason[];
    const gallery = (galleryRes.data ?? []) as GalleryPost[];
    const notifications = (notificationsRes.data ?? []) as GalleryNotification[];
    const selectedSeasonId = resolveSeason(seasons, get().selectedSeasonId);
    const hasMoreGallery = gallery.length === GALLERY_PAGE_SIZE;
    const postIds = gallery.map((p) => p.id);

    if (postIds.length === 0) {
      set({ players, seasons, gallery, galleryTags: [], galleryComments: [], galleryLikes: [], commentReactions: [], notifications, selectedSeasonId, hasMoreGallery: false, galleryOffset: 0, loading: false, galleryLoadedAt: Date.now(), galleryLoadedTeamId: teamId });
      return;
    }

    // Batch 2: Related data scoped to loaded post IDs only
    const [tagsRes, commentsRes, likesRes, reactionsRes] = await Promise.all([
      supabase.from('cricket_gallery_tags').select('*').in('post_id', postIds),
      supabase.from('cricket_gallery_comments').select('*').in('post_id', postIds).order('created_at'),
      supabase.from('cricket_gallery_likes').select('*').in('post_id', postIds),
      supabase.from('cricket_comment_reactions').select('*'),
    ]);

    const galleryTags = (tagsRes.data ?? []) as GalleryTag[];
    const galleryComments = (commentsRes.data ?? []) as GalleryComment[];
    const galleryLikes = (likesRes.data ?? []) as GalleryLike[];
    const commentReactions = (reactionsRes.data ?? []) as CommentReaction[];

    set({ players, seasons, gallery, galleryTags, galleryComments, galleryLikes, commentReactions, notifications, selectedSeasonId, hasMoreGallery, galleryOffset: gallery.length, loading: false, galleryLoadedAt: Date.now(), galleryLoadedTeamId: teamId });
    } finally {
      perfEnd('cricket:loadMoments', perfToken);
      ui.endLoad();
    }
  },

  loadSeasons: async () => {
    // Skip if seasons already loaded
    if (get().seasons.length > 0) return;

    if (!isCloudMode()) {
      const data = localLoad();
      const selectedSeasonId = resolveSeason(data.seasons, get().selectedSeasonId);
      set({ seasons: data.seasons, selectedSeasonId });
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) return;

    const teamId = getCurrentTeamId();
    let q = supabase.from('cricket_seasons').select('*').order('year', { ascending: false });
    if (teamId) q = q.eq('team_id', teamId);

    // Season rosters ride along: the season picker's per-season player
    // counts read seasonPlayers, and pages that call only loadSeasons
    // (Schedule, Umpiring, Stats) otherwise show "No players on this
    // season yet" for every season. Same parallel pattern as loadAll.
    const rosterQuery = teamId
      ? supabase.from('cricket_season_players').select('*').eq('team_id', teamId)
      : supabase.from('cricket_season_players').select('*');

    const [{ data }, rosterRes] = await Promise.all([q, rosterQuery]);
    const seasons = (data ?? []) as CricketSeason[];
    const selectedSeasonId = resolveSeason(seasons, get().selectedSeasonId);
    if (rosterRes.error) {
      // Keep whatever roster is already in the store (e.g. from loadAll):
      // writing [] here would wipe it and the season picker would go back
      // to showing "No players on this season yet" for every season.
      console.error('[cricket] season roster load failed:', rosterRes.error);
      set({ seasons, selectedSeasonId });
    } else {
      const seasonPlayers = (rosterRes.data ?? []) as CricketSeasonPlayer[];
      set({ seasons, seasonPlayers, selectedSeasonId });
    }
  },

  loadMoreGallery: async () => {
    const { hasMoreGallery, galleryOffset, loadingMoreGallery } = get();
    if (!hasMoreGallery || loadingMoreGallery) return;

    if (!isCloudMode()) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    set({ loadingMoreGallery: true });

    const teamId = getCurrentTeamId();
    let galleryQ = supabase.from('cricket_gallery').select('*').is('deleted_at', null).order('created_at', { ascending: false }).range(galleryOffset, galleryOffset + GALLERY_PAGE_SIZE - 1);
    if (teamId) galleryQ = galleryQ.eq('team_id', teamId);

    const { data, error } = await galleryQ;

    if (error) {
      console.error('[cricket] loadMoreGallery failed:', error);
      set({ loadingMoreGallery: false });
      return;
    }

    const newPosts = (data ?? []) as GalleryPost[];
    const hasMore = newPosts.length === GALLERY_PAGE_SIZE;
    const postIds = newPosts.map((p) => p.id);

    // Load related data for newly loaded posts
    if (postIds.length > 0) {
      const [tagsRes, commentsRes, likesRes] = await Promise.all([
        supabase.from('cricket_gallery_tags').select('*').in('post_id', postIds),
        supabase.from('cricket_gallery_comments').select('*').in('post_id', postIds).order('created_at'),
        supabase.from('cricket_gallery_likes').select('*').in('post_id', postIds),
      ]);

      const prev = get();
      set({
        gallery: [...prev.gallery, ...newPosts],
        galleryTags: [...prev.galleryTags, ...((tagsRes.data ?? []) as GalleryTag[])],
        galleryComments: [...prev.galleryComments, ...((commentsRes.data ?? []) as GalleryComment[])],
        galleryLikes: [...prev.galleryLikes, ...((likesRes.data ?? []) as GalleryLike[])],
        galleryOffset: galleryOffset + newPosts.length,
        hasMoreGallery: hasMore,
        loadingMoreGallery: false,
      });
    } else {
      set({
        galleryOffset: galleryOffset + newPosts.length,
        hasMoreGallery: hasMore,
        loadingMoreGallery: false,
      });
    }
  },

  // ── Players ──────────────────────────────────────────────────────────

  addPlayer: (userId, data) => {
    const now = new Date().toISOString();
    const localId = genId();
    const linkedUserId = data.linked_user_id ?? null;
    // user_id is null for admin-created players — linked later when the player signs up
    const { linked_user_id: _, ...playerData } = data;
    const newPlayer: CricketPlayer = {
      id: localId, user_id: linkedUserId, ...playerData,
      player_role: data.player_role as CricketPlayer['player_role'],
      batting_style: data.batting_style as CricketPlayer['batting_style'],
      bowling_style: data.bowling_style as CricketPlayer['bowling_style'],
      cricclub_id: data.cricclub_id,
      shirt_size: data.shirt_size,
      email: data.email,
      designation: data.designation as CricketPlayer['designation'],
      photo_url: data.photo_url ?? null,
      is_active: true, is_guest: data.is_guest ?? false, created_at: now, updated_at: now,
    };
    set({ players: [...get().players, newPlayer] });

    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_players')
        .insert({
          name: playerData.name, jersey_number: playerData.jersey_number,
          phone: playerData.phone, player_role: playerData.player_role,
          batting_style: playerData.batting_style, bowling_style: playerData.bowling_style,
          cricclub_id: playerData.cricclub_id, shirt_size: playerData.shirt_size, email: playerData.email, designation: playerData.designation,
          photo_url: playerData.photo_url ?? null,
          is_guest: playerData.is_guest ?? false,
          team_id: requireTeamId(),
          ...(linkedUserId ? { user_id: linkedUserId } : {}),
        })
        .select().single()
        .then(({ data: row, error }: { data: CricketPlayer | null; error: unknown }) => {
          if (error) { console.error('[cricket] addPlayer failed:', error); toast.error('Couldn\'t add player. Check your connection and try again.'); }
          if (row) {
            set({ players: get().players.map((p) => p.id === localId ? row : p) });
            /**
             * Enrol into the season currently on screen.
             *
             * Uses `row.id` — the real database id — not the optimistic local
             * one, which is why this sits inside the insert callback.
             *
             * The season-level guest flag is seeded from the record-level one on
             * creation, because a walk-in added mid-season is a guest of that
             * season too. The two can diverge later: a Spring guest returning as
             * a Fall regular keeps `cricket_players.is_guest = true` (still no
             * account) while their Fall row says otherwise.
             */
            const seasonId = get().selectedSeasonId;
            if (seasonId) {
              get().enrollInSeason(seasonId, row.id, row.is_guest).then((ok) => {
                // Not fatal — the player exists and, until the read side flips,
                // still shows everywhere. But say so, because after that switch
                // they would appear in no season at all.
                if (!ok) toast.error(`${row.name} was added, but not to this season's roster`);
              });
            }
            toast.success('Player added');
            // Auto-add to team_members if linked to a user (so they see the team switcher)
            if (linkedUserId) {
              const teamId = getCurrentTeamId();
              if (teamId) {
                // status 'active' EXPLICITLY: an admin linking a known profile
                // IS the approval. team_members now defaults to pending, so a
                // bare insert would lock the linked player out.
                supabase?.from('team_members')
                  .insert({ team_id: teamId, user_id: linkedUserId, role: 'player', status: 'active' })
                  .then(({ error: tmErr }: { error: { message: string } | null }) => {
                    if (tmErr && !tmErr.message?.includes('duplicate')) {
                      console.warn('[cricket] team_members insert failed:', tmErr.message);
                    }
                  });
                // Ensure user has cricket access + feature
                supabase?.from('profiles')
                  .select('access, features')
                  .eq('id', linkedUserId)
                  .single()
                  .then(({ data: profile }: { data: { access: string[] | null; features: string[] | null } | null }) => {
                    if (!profile) return;
                    const updates: Record<string, unknown> = {};
                    if (!profile.access?.includes('cricket')) updates.access = [...(profile.access || []), 'cricket'];
                    if (!profile.features?.includes('cricket')) updates.features = [...(profile.features || []), 'cricket'];
                    if (Object.keys(updates).length > 0) {
                      supabase?.from('profiles').update(updates).eq('id', linkedUserId).then(() => {});
                    }
                  });
              }
            }
          }
        });
    } else {
      localSave({ players: get().players, seasons: get().seasons, expenses: get().expenses, splits: get().splits, settlements: get().settlements });
    }
  },

  updatePlayer: (id, updates) => {
    const originalPlayer = get().players.find((p) => p.id === id);
    const { linked_user_id: _, ...dbUpdates } = updates as Record<string, unknown>;
    set({ players: get().players.map((p) => p.id === id ? { ...p, ...updates } : p) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_players').update(dbUpdates).eq('id', id).select().then(({ data, error }: { data: CricketPlayer[] | null; error: unknown }) => {
        if (error) {
          console.error('[cricket] updatePlayer failed:', error);
          if (originalPlayer) set({ players: get().players.map((p) => p.id === id ? originalPlayer : p) });
          toast.error('Couldn\'t save changes. Check your connection and try again.');
        } else if (!data || data.length === 0) {
          console.error('[cricket] updatePlayer: 0 rows updated — possible RLS restriction');
          if (originalPlayer) set({ players: get().players.map((p) => p.id === id ? originalPlayer : p) });
          toast.error('Update failed — the player may have been removed or your permissions changed.');
        } else {
          set({ players: get().players.map((p) => p.id === id ? { ...p, ...data[0] } : p) });
          // Name sync to profiles.full_name is handled by DB trigger (sync_player_name_to_profile)
          toast.success('Player updated');
        }
      });
    } else {
      localSave({ players: get().players, seasons: get().seasons, expenses: get().expenses, splits: get().splits, settlements: get().settlements });
    }
  },

  removePlayer: (id) => {
    set({ players: get().players.map((p) => p.id === id ? { ...p, is_active: false, designation: null } : p) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_players').update({ is_active: false, designation: null }).eq('id', id).then(({ error }: { error: unknown }) => {
        if (error) { console.error('[cricket] removePlayer failed:', error); toast.error('Couldn\'t remove player. Check your connection and try again.'); }
        else toast.success('Player removed');
      });
    } else {
      localSave({ players: get().players, seasons: get().seasons, expenses: get().expenses, splits: get().splits, settlements: get().settlements });
    }
  },

  restorePlayer: (id) => {
    set({ players: get().players.map((p) => p.id === id ? { ...p, is_active: true, designation: null } : p) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_players').update({ is_active: true, designation: null }).eq('id', id).then(({ error }: { error: unknown }) => {
        if (error) { console.error('[cricket] restorePlayer failed:', error); toast.error('Couldn\'t restore player. Check your connection and try again.'); }
        else toast.success('Player restored');
      });
    } else {
      localSave({ players: get().players, seasons: get().seasons, expenses: get().expenses, splits: get().splits, settlements: get().settlements });
    }
  },

  // ── Season rosters ───────────────────────────────────────────────────
  /**
   * These are WRITE paths only. Nothing filters by the roster yet, so they are
   * safe to ship ahead of the read side — and they have to be, in that order:
   * if a screen started filtering by roster before an admin could enrol anyone,
   * a newly added player would exist, appear nowhere, and be impossible to
   * charge a fee.
   *
   * Both return a boolean rather than void so callers can avoid the mistake the
   * old permanent-delete made — reporting success on a failed write.
   */

  enrollInSeason: async (seasonId, playerId, isGuest = false) => {
    const teamId = requireTeamId();
    if (!teamId) return false;
    if (!isCloudMode()) return false;

    const supabase = getSupabaseClient();
    if (!supabase) return false;

    const { data: row, error } = await supabase
      .from('cricket_season_players')
      // The PK is (season_id, player_id), so a duplicate enrolment is a no-op
      // rather than an error — an admin double-tap must not fail.
      .upsert(
        { season_id: seasonId, player_id: playerId, team_id: teamId, is_guest: isGuest },
        { onConflict: 'season_id,player_id', ignoreDuplicates: true },
      )
      .select().maybeSingle();

    if (error) {
      console.error('[cricket] enrollInSeason failed:', error);
      return false;
    }
    // ignoreDuplicates returns no row when it was already there; either way the
    // desired state now holds, so reflect it locally without a refetch.
    const existing = get().seasonPlayers.some(
      (sp) => sp.season_id === seasonId && sp.player_id === playerId,
    );
    if (!existing) {
      const now = new Date().toISOString();
      set({
        seasonPlayers: [
          ...get().seasonPlayers,
          (row as CricketSeasonPlayer | null) ?? {
            season_id: seasonId, player_id: playerId, team_id: teamId,
            is_guest: isGuest, left_at: null, designation: null, joined_at: now, created_at: now,
          },
        ],
      });
    }
    return true;
  },

  removeFromSeason: async (seasonId, playerId) => {
    const teamId = requireTeamId();
    if (!teamId) return false;
    if (!isCloudMode()) return false;

    const supabase = getSupabaseClient();
    if (!supabase) return false;

    // Deletes the membership row only. The player record, and every OTHER
    // season they were in, are untouched — that separation is the entire point
    // of this table.
    const { error } = await supabase
      .from('cricket_season_players')
      .delete()
      .eq('season_id', seasonId)
      .eq('player_id', playerId)
      .eq('team_id', teamId);

    if (error) {
      console.error('[cricket] removeFromSeason failed:', error);
      return false;
    }
    set({
      seasonPlayers: get().seasonPlayers.filter(
        (sp) => !(sp.season_id === seasonId && sp.player_id === playerId),
      ),
    });
    return true;
  },

  setSeasonDesignation: async (seasonId, playerId, designation) => {
    // Local mode has no roster table, and a season with no roster rows reads
    // designation from the record-level fallback (see lib/season-roster) — in
    // both cases the record field IS the designation, so displace-and-set
    // happens on it directly, exactly like the pre-season-scoping behavior.
    const hasRoster = get().seasonPlayers.some(
      (sp) => sp.season_id === seasonId && sp.left_at === null,
    );
    if (!isCloudMode() || !hasRoster) {
      if (designation) {
        const holder = get().players.find((p) => p.designation === designation && p.id !== playerId);
        if (holder) get().updatePlayer(holder.id, { designation: null });
      }
      get().updatePlayer(playerId, { designation });
      return true;
    }

    const supabase = getSupabaseClient();
    if (!supabase) return false;

    const { data, error } = await supabase.rpc('set_season_designation', {
      p_season_id: seasonId,
      p_player_id: playerId,
      p_designation: designation,
    });
    if (error || data !== 'ok') {
      console.error('[cricket] setSeasonDesignation failed:', error ?? data);
      return false;
    }

    // Reflect what the RPC just did: the target takes the armband, any other
    // live holder of the same one in this season loses it, and the CURRENT
    // mirror on cricket_players follows only when this is the active season.
    const isActive = get().seasons.find((s) => s.id === seasonId)?.is_active ?? false;
    set({
      seasonPlayers: get().seasonPlayers.map((sp) => {
        if (sp.season_id !== seasonId) return sp;
        if (sp.player_id === playerId) return { ...sp, designation };
        if (designation && sp.designation === designation && sp.left_at === null) return { ...sp, designation: null };
        return sp;
      }),
      players: isActive
        ? get().players.map((p) => {
          if (p.id === playerId) return { ...p, designation };
          if (designation && p.designation === designation) return { ...p, designation: null };
          return p;
        })
        : get().players,
    });
    return true;
  },

  // ── Seasons ──────────────────────────────────────────────────────────

  addSeason: (userId, data) => {
    const now = new Date().toISOString();
    const localId = genId();
    const newSeason: CricketSeason = {
      id: localId, user_id: userId, ...data, season_type: data.season_type as CricketSeason['season_type'],
      share_token: genId(), fee_amount: 60, is_active: true, created_at: now, updated_at: now,
      // A brand-new season has no cricclubs league until MTCA publishes one.
      // opening_balance stays NULL — null means "derive the carry-forward
      // live from the previous season"; 0 would FREEZE it at nothing, the
      // client-side copy of the DB DEFAULT 0 bug (see
      // docs/opening-balance-default-fix.sql). Cloud mode replaces this row
      // with the server's (also NULL); local mode must not freeze it either.
      cricclubs_league_id: null, opening_balance: null,
    };
    set({ seasons: [newSeason, ...get().seasons], selectedSeasonId: localId });

    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_seasons')
        .insert({ user_id: userId, name: data.name, year: data.year, season_type: data.season_type, team_id: getCurrentTeamId() })
        .select().single()
        .then(({ data: row }: { data: CricketSeason | null }) => {
          if (row) {
            set({
              seasons: get().seasons.map((s) => s.id === localId ? row : s),
              selectedSeasonId: get().selectedSeasonId === localId ? row.id : get().selectedSeasonId,
            });
          }
        });
    } else {
      localSave({ players: get().players, seasons: get().seasons, expenses: get().expenses, splits: get().splits, settlements: get().settlements });
    }
  },

  updateSeason: (id, updates) => {
    set({ seasons: get().seasons.map((s) => s.id === id ? { ...s, ...updates } : s) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_seasons').update(updates).eq('id', id).then(() => {});
    }
  },

  setSelectedSeason: (id) => set({ selectedSeasonId: id }),

  // ── Expenses ─────────────────────────────────────────────────────────

  addExpense: (userId, seasonId, data, createdBy, receiptFiles) => {
    const now = new Date().toISOString();
    const expenseId = genId();
    const newExpense: CricketExpense = {
      id: expenseId, user_id: userId, season_id: seasonId,
      paid_by: userId, category: data.category as CricketExpense['category'],
      description: data.description, amount: data.amount,
      expense_date: data.expense_date, receipt_urls: data.receipt_urls?.length ? data.receipt_urls : null,
      created_by: createdBy ?? null, updated_by: null,
      deleted_at: null, deleted_by: null, created_at: now, updated_at: now,
    };

    set({ expenses: [newExpense, ...get().expenses] });

    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      if (!supabase) return;

      const teamId = requireTeamId();
      supabase.from('cricket_expenses')
        .insert({
          user_id: userId, season_id: seasonId,
          category: data.category, description: data.description,
          amount: data.amount, expense_date: data.expense_date,
          receipt_urls: data.receipt_urls?.length ? data.receipt_urls : null,
          created_by: createdBy ?? null,
          team_id: teamId,
        })
        .select().single()
        .then(async ({ data: row, error }: { data: CricketExpense | null; error: unknown }) => {
          if (error) { console.error('[cricket] addExpense failed:', error); toast.error('Couldn\'t save expense. Check your connection and try again.'); return; }
          if (row) {
            set({ expenses: get().expenses.map((e) => e.id === expenseId ? row : e) });
            // Upload receipts after expense is saved (need server-generated ID for path)
            if (receiptFiles?.length && teamId) {
              const uploadToast = toast.loading(`Uploading ${receiptFiles.length} receipt${receiptFiles.length > 1 ? 's' : ''}...`);
              const urls: string[] = [];
              for (let i = 0; i < receiptFiles.length; i++) {
                const blob = receiptFiles[i];
                const isPdf = blob.type === 'application/pdf';
                const ext = isPdf ? 'pdf' : 'jpg';
                const contentType = isPdf ? 'application/pdf' : 'image/jpeg';
                const fileId = crypto.randomUUID().slice(0, 8);
                const path = `${teamId}/${row.id}_${fileId}.${ext}`;
                const { error: uploadErr } = await supabase.storage.from('expense-receipts').upload(path, blob, { upsert: true, contentType });
                if (uploadErr) {
                  console.error('[cricket] receipt upload:', uploadErr);
                } else {
                  urls.push(`/storage/expense-receipts/${path}`);
                }
              }
              toast.dismiss(uploadToast);
              if (urls.length > 0) {
                await supabase.from('cricket_expenses').update({ receipt_urls: urls }).eq('id', row.id);
                set({ expenses: get().expenses.map((e) => e.id === row.id ? { ...e, receipt_urls: urls } : e) });
              }
              if (urls.length < receiptFiles.length) {
                toast.warning('Expense added but some receipts failed. Edit to retry.');
              } else {
                toast.success('Expense added');
              }
            } else {
              toast.success('Expense added');
            }
          }
        });
    } else {
      localSave({ players: get().players, seasons: get().seasons, expenses: get().expenses, splits: get().splits, settlements: get().settlements });
    }
  },

  updateExpense: (id, updates, updatedBy) => {
    const merged = { ...updates, updated_by: updatedBy ?? null };
    set({ expenses: get().expenses.map((e) => e.id === id ? { ...e, ...merged } : e) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_expenses').update(merged).eq('id', id).then(({ error }: { error: unknown }) => {
        if (error) { console.error('[cricket] updateExpense failed:', error); toast.error('Couldn\'t update expense. Check your connection and try again.'); }
        else toast.success('Expense updated');
      });
    }
  },

  deleteExpense: (id, deletedBy) => {
    const now = new Date().toISOString();
    // Soft delete only — keep receipt_urls and storage files intact for restore
    set({
      expenses: get().expenses.map((e) => e.id === id ? { ...e, deleted_at: now, deleted_by: deletedBy ?? null } : e),
    });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_expenses').update({ deleted_at: now, deleted_by: deletedBy ?? null }).eq('id', id).then(({ error }: { error: unknown }) => {
        if (error) { console.error('[cricket] deleteExpense failed:', error); toast.error('Couldn\'t delete expense. Check your connection and try again.'); }
        else toast.success('Expense deleted');
      });
    } else {
      localSave({ players: get().players, seasons: get().seasons, expenses: get().expenses, splits: get().splits, settlements: get().settlements });
    }
  },

  permanentDeleteExpense: (id) => {
    const expense = get().expenses.find((e) => e.id === id);
    set({ expenses: get().expenses.filter((e) => e.id !== id) });

    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      if (!supabase) return;

      // Delete receipt files from storage
      if (expense?.receipt_urls?.length) {
        const teamId = getCurrentTeamId();
        if (teamId) {
          const paths = expense.receipt_urls.map((url) => {
            const match = url.split('/expense-receipts/')[1];
            return match ? match.split('?')[0] : null;
          }).filter(Boolean) as string[];
          if (paths.length > 0) {
            supabase.storage.from('expense-receipts').remove(paths).then(({ error }: { error: unknown }) => {
              if (error) console.error('[cricket] receipt cleanup:', error);
            });
          }
        }
      }

      // Hard delete the row
      supabase.from('cricket_expenses').delete().eq('id', id).then(({ error }: { error: unknown }) => {
        if (error) { console.error('[cricket] permanentDeleteExpense failed:', error); toast.error('Couldn\'t permanently delete expense.'); }
        else toast.success('Expense permanently deleted');
      });
    } else {
      localSave({ players: get().players, seasons: get().seasons, expenses: get().expenses, splits: get().splits, settlements: get().settlements });
    }
  },

  restoreExpense: (id) => {
    set({
      expenses: get().expenses.map((e) => e.id === id ? { ...e, deleted_at: null, deleted_by: null } : e),
    });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_expenses').update({ deleted_at: null, deleted_by: null }).eq('id', id).then(() => {});
    } else {
      localSave({ players: get().players, seasons: get().seasons, expenses: get().expenses, splits: get().splits, settlements: get().settlements });
    }
  },

  // ── Settlements ──────────────────────────────────────────────────────

  addSettlement: (userId, seasonId, data) => {
    const now = new Date().toISOString();
    const localId = genId();
    const newSettlement: CricketSettlement = {
      id: localId, user_id: userId, season_id: seasonId, ...data, created_at: now,
    };
    set({ settlements: [newSettlement, ...get().settlements] });

    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_settlements')
        .insert({ user_id: userId, season_id: seasonId, ...data, team_id: getCurrentTeamId() })
        .select().single()
        .then(({ data: row, error }: { data: CricketSettlement | null; error: unknown }) => {
          if (error) { console.error('[cricket] addSettlement failed:', error); toast.error('Couldn\'t save settlement. Check your connection and try again.'); }
          if (row) { set({ settlements: get().settlements.map((s) => s.id === localId ? row : s) }); toast.success('Settlement recorded'); }
        });
    } else {
      localSave({ players: get().players, seasons: get().seasons, expenses: get().expenses, splits: get().splits, settlements: get().settlements });
    }
  },

  deleteSettlement: (id) => {
    set({ settlements: get().settlements.filter((s) => s.id !== id) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_settlements').delete().eq('id', id).then(({ error }: { error: unknown }) => {
        if (error) { console.error('[cricket] deleteSettlement failed:', error); toast.error('Couldn\'t delete settlement. Check your connection and try again.'); }
        else toast.success('Settlement deleted');
      });
    } else {
      localSave({ players: get().players, seasons: get().seasons, expenses: get().expenses, splits: get().splits, settlements: get().settlements });
    }
  },

  // ── Fees ──────────────────────────────────────────────────────────────

  recordFee: (seasonId, playerId, amountPaid, markedBy) => {
    const localId = genId();
    const now = new Date().toISOString();
    const today = now.split('T')[0];
    const by = markedBy ?? null;

    // Check if fee already exists for this player+season — update it
    const existing = get().fees.find((f) => f.season_id === seasonId && f.player_id === playerId);
    if (existing) {
      set({ fees: get().fees.map((f) => f.id === existing.id ? { ...f, amount_paid: amountPaid, paid_date: today, marked_by: by } : f) });
      if (isCloudMode()) {
        const supabase = getSupabaseClient();
        supabase?.from('cricket_season_fees').update({ amount_paid: amountPaid, paid_date: today, marked_by: by }).eq('id', existing.id).then(() => {});
      }
      return;
    }

    const newFee: CricketSeasonFee = { id: localId, season_id: seasonId, player_id: playerId, amount_paid: amountPaid, paid_date: today, marked_by: by, created_at: now };
    set({ fees: [...get().fees, newFee] });

    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_season_fees')
        .insert({ season_id: seasonId, player_id: playerId, amount_paid: amountPaid, paid_date: today, marked_by: by, team_id: getCurrentTeamId() })
        .select().single()
        .then(({ data: row }: { data: CricketSeasonFee | null }) => {
          if (!row) return;
          // Reconcile against the LOCAL row, which may have moved while
          // the insert was in flight — the window is exactly when a
          // payment toast's Undo gets tapped:
          //  • local row GONE (Undo deleted it): the insert still landed
          //    server-side, and the delete Undo issued targeted the local
          //    id, which the server never had. Delete the server row, or
          //    the "undone" payment reappears on the next reload.
          //  • local row EDITED (Undo restoring a previous amount, or a
          //    quick correction): the local row is the truth — push its
          //    values to the server row and keep them locally, instead of
          //    the swap overwriting them with the inserted values.
          const local = get().fees.find((f) => f.id === localId);
          if (!local) {
            supabase?.from('cricket_season_fees').delete().eq('id', row.id).then(() => {});
            return;
          }
          const diverged = local.amount_paid !== amountPaid
            || local.paid_date !== today
            || local.marked_by !== by;
          if (diverged) {
            supabase?.from('cricket_season_fees')
              .update({ amount_paid: local.amount_paid, paid_date: local.paid_date, marked_by: local.marked_by })
              .eq('id', row.id)
              .then(() => {});
          }
          set({
            fees: get().fees.map((f) => f.id === localId
              ? { ...row, amount_paid: local.amount_paid, paid_date: local.paid_date, marked_by: local.marked_by }
              : f),
          });
        });
    }
  },

  deleteFee: (id) => {
    set({ fees: get().fees.filter((f) => f.id !== id) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_season_fees').delete().eq('id', id).then(() => {});
    }
  },

  // ── Sponsorships ──────────────────────────────────────────────────────

  addSponsorship: (seasonId, data, createdBy) => {
    const localId = genId();
    const now = new Date().toISOString();
    const newSponsorship: CricketSponsorship = {
      id: localId, season_id: seasonId, ...data,
      created_by: createdBy ?? null, updated_by: null,
      deleted_at: null, deleted_by: null,
      created_at: now, updated_at: now,
    };
    set({ sponsorships: [...get().sponsorships, newSponsorship] });

    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_sponsorships')
        .insert({ season_id: seasonId, ...data, created_by: createdBy ?? null, team_id: getCurrentTeamId() })
        .select().single()
        .then(({ data: row }: { data: CricketSponsorship | null }) => {
          if (row) set({ sponsorships: get().sponsorships.map((s) => s.id === localId ? row : s) });
        });
    }
  },

  updateSponsorship: (id, updates, updatedBy) => {
    const merged = { ...updates, updated_by: updatedBy ?? null };
    set({ sponsorships: get().sponsorships.map((s) => s.id === id ? { ...s, ...merged } : s) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_sponsorships').update(merged).eq('id', id).then(() => {});
    }
  },

  deleteSponsorship: (id, deletedBy) => {
    const now = new Date().toISOString();
    set({ sponsorships: get().sponsorships.map((s) => s.id === id ? { ...s, deleted_at: now, deleted_by: deletedBy ?? null } : s) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_sponsorships').update({ deleted_at: now, deleted_by: deletedBy ?? null }).eq('id', id).then(() => {});
    }
  },

  restoreSponsorship: (id) => {
    set({ sponsorships: get().sponsorships.map((s) => s.id === id ? { ...s, deleted_at: null, deleted_by: null } : s) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_sponsorships').update({ deleted_at: null, deleted_by: null }).eq('id', id).then(() => {});
    }
  },

  // ── Gallery ─────────────────────────────────────────────────────────

  addGalleryPost: (userId, seasonId, photoUrls, caption, postedBy, tagPlayerIds) => {
    const localId = genId();
    const now = new Date().toISOString();
    const newPost: GalleryPost = {
      id: localId, season_id: seasonId, user_id: userId,
      photo_url: photoUrls[0] ?? null, photo_urls: photoUrls.length > 0 ? photoUrls : null,
      caption, posted_by: postedBy,
      deleted_at: null, created_at: now,
    };
    const newTags: GalleryTag[] = tagPlayerIds.map((pid) => ({
      id: genId(), post_id: localId, player_id: pid,
    }));
    set({ gallery: [newPost, ...get().gallery], galleryTags: [...get().galleryTags, ...newTags] });

    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      if (!supabase) return;
      supabase.from('cricket_gallery')
        .insert({ user_id: userId, season_id: seasonId, photo_url: photoUrls[0] ?? null, photo_urls: photoUrls.length > 0 ? photoUrls : null, caption, posted_by: postedBy, team_id: getCurrentTeamId() })
        .select().single()
        .then(({ data: row, error }: { data: GalleryPost | null; error: unknown }) => {
          if (error) { console.error('[cricket] addGalleryPost failed:', error); toast.error('Couldn\'t create post. Check your connection and try again.'); }
          if (row) {
            set({ gallery: get().gallery.map((p) => p.id === localId ? row : p) });
            toast.success('Post created');
            // Update tags with real post_id and insert
            if (tagPlayerIds.length > 0) {
              const tagRows = tagPlayerIds.map((pid) => ({ post_id: row.id, player_id: pid }));
              supabase.from('cricket_gallery_tags').insert(tagRows).select()
                .then(({ data: realTags }: { data: GalleryTag[] | null }) => {
                  if (realTags) {
                    const optimisticIds = new Set(newTags.map((t) => t.id));
                    set({ galleryTags: [...get().galleryTags.filter((t) => !optimisticIds.has(t.id)), ...realTags] });
                  }
                });
            }
            // Send notifications to tagged players (exclude self)
            const taggedUserIds = tagPlayerIds
              .map((pid) => get().players.find((p) => p.id === pid))
              .filter((p) => p?.user_id && p.user_id !== userId)
              .map((p) => p!.user_id);
            if (taggedUserIds.length > 0) {
              const notifRows = taggedUserIds.map((uid) => ({
                user_id: uid, post_id: row.id, type: 'tag', message: `${postedBy ?? 'Someone'} tagged you in a photo`, is_read: false,
              }));
              supabase.from('cricket_notifications').insert(notifRows).then(({ error }: { error: unknown }) => {
                if (error) console.error('[cricket] notifications failed:', error);
              });
            }
          }
        });
    }
  },

  updateGalleryPost: (id, caption, newTagPlayerIds) => {
    // Update caption optimistically
    set({ gallery: get().gallery.map((p) => p.id === id ? { ...p, caption } : p) });

    // Reconcile tags: diff old vs new
    const oldTags = get().galleryTags.filter((t) => t.post_id === id);
    const oldPlayerIds = new Set(oldTags.map((t) => t.player_id));
    const newPlayerIds = new Set(newTagPlayerIds);
    const toAdd = newTagPlayerIds.filter((pid) => !oldPlayerIds.has(pid));
    const toRemove = oldTags.filter((t) => !newPlayerIds.has(t.player_id));

    // Optimistic: remove old, add new
    const removedIds = new Set(toRemove.map((t) => t.id));
    const addedTags: GalleryTag[] = toAdd.map((pid) => ({ id: genId(), post_id: id, player_id: pid }));
    set({ galleryTags: [...get().galleryTags.filter((t) => !removedIds.has(t.id)), ...addedTags] });

    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      if (!supabase) return;
      // Update caption
      supabase.from('cricket_gallery').update({ caption }).eq('id', id).then(() => {});
      // Remove old tags
      if (toRemove.length > 0) {
        supabase.from('cricket_gallery_tags').delete().in('id', toRemove.map((t) => t.id)).then(() => {});
      }
      // Add new tags
      if (toAdd.length > 0) {
        const tagRows = toAdd.map((pid) => ({ post_id: id, player_id: pid }));
        supabase.from('cricket_gallery_tags').insert(tagRows).select()
          .then(({ data: realTags }: { data: GalleryTag[] | null }) => {
            if (realTags) {
              const optimisticIds = new Set(addedTags.map((t) => t.id));
              set({ galleryTags: [...get().galleryTags.filter((t) => !optimisticIds.has(t.id)), ...realTags] });
            }
          });
      }
    }
  },

  deleteGalleryPost: (id) => {
    const now = new Date().toISOString();
    set({ gallery: get().gallery.map((p) => p.id === id ? { ...p, deleted_at: now } : p) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_gallery').update({ deleted_at: now }).eq('id', id).then(({ error }: { error: unknown }) => {
        if (error) { console.error('[cricket] deleteGalleryPost failed:', error); toast.error('Couldn\'t delete post. Check your connection and try again.'); }
        else toast.success('Post deleted');
      });
    }
  },

  addGalleryComment: (postId, userId, commentBy, text) => {
    const localId = genId();
    const now = new Date().toISOString();
    const newComment: GalleryComment = { id: localId, post_id: postId, user_id: userId, comment_by: commentBy, text, created_at: now };
    set({ galleryComments: [...get().galleryComments, newComment] });

    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_gallery_comments')
        .insert({ post_id: postId, user_id: userId, comment_by: commentBy, text })
        .select().single()
        .then(({ data: row, error }: { data: GalleryComment | null; error: unknown }) => {
          if (error) { console.error('[cricket] addGalleryComment failed:', error); toast.error('Couldn\'t post comment. Check your connection and try again.'); }
          if (row) set({ galleryComments: get().galleryComments.map((c) => c.id === localId ? row : c) });
        });
    }
  },

  updateGalleryComment: (id, text) => {
    set({ galleryComments: get().galleryComments.map((c) => c.id === id ? { ...c, text } : c) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_gallery_comments').update({ text }).eq('id', id).then(({ error }: { error: unknown }) => {
        if (error) console.error('[cricket] updateComment failed:', error);
      });
    }
  },

  deleteGalleryComment: (id) => {
    set({ galleryComments: get().galleryComments.filter((c) => c.id !== id) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_gallery_comments').delete().eq('id', id).then(({ error }: { error: unknown }) => {
        if (error) { console.error('[cricket] deleteGalleryComment failed:', error); toast.error('Couldn\'t delete comment. Check your connection and try again.'); }
      });
    }
  },

  toggleGalleryLike: (postId, userId, likerName) => {
    const existing = get().galleryLikes.find((l) => l.post_id === postId && l.user_id === userId);
    if (existing) {
      set({ galleryLikes: get().galleryLikes.filter((l) => l.id !== existing.id) });
      if (isCloudMode()) {
        const supabase = getSupabaseClient();
        supabase?.from('cricket_gallery_likes').delete().eq('id', existing.id).then(() => {});
      }
    } else {
      const localId = genId();
      const displayName = likerName ?? null;
      const newLike: GalleryLike = { id: localId, post_id: postId, user_id: userId, liked_by: displayName };
      set({ galleryLikes: [...get().galleryLikes, newLike] });
      if (isCloudMode()) {
        const supabase = getSupabaseClient();
        if (!supabase) return;
        supabase.from('cricket_gallery_likes')
          .insert({ post_id: postId, user_id: userId, liked_by: displayName })
          .select().single()
          .then(({ data: row }: { data: GalleryLike | null }) => {
            if (row) set({ galleryLikes: get().galleryLikes.map((l) => l.id === localId ? row : l) });
          });
        // Notify post owner about the like (exclude self-like)
        const post = get().gallery.find((p) => p.id === postId);
        if (post && post.user_id !== userId) {
          supabase.from('cricket_notifications')
            .insert({ user_id: post.user_id, post_id: postId, type: 'like', message: `${displayName ?? 'Someone'} liked your photo`, is_read: false })
            .then(({ error }: { error: unknown }) => {
              if (error) console.error('[cricket] like notification failed:', error);
            });
        }
      }
    }
  },

  toggleCommentReaction: (commentId, userId, emoji) => {
    const existing = get().commentReactions.find((r) => r.comment_id === commentId && r.user_id === userId && r.emoji === emoji);
    if (existing) {
      set({ commentReactions: get().commentReactions.filter((r) => r.id !== existing.id) });
      if (isCloudMode()) {
        const supabase = getSupabaseClient();
        supabase?.from('cricket_comment_reactions').delete().eq('id', existing.id).then(() => {});
      }
    } else {
      const localId = genId();
      const newReaction: CommentReaction = { id: localId, comment_id: commentId, user_id: userId, emoji };
      set({ commentReactions: [...get().commentReactions, newReaction] });
      if (isCloudMode()) {
        const supabase = getSupabaseClient();
        supabase?.from('cricket_comment_reactions')
          .insert({ comment_id: commentId, user_id: userId, emoji })
          .select().single()
          .then(({ data: row, error }: { data: CommentReaction | null; error: unknown }) => {
            if (error) console.error('[cricket] comment reaction failed:', error);
            if (row) set({ commentReactions: get().commentReactions.map((r) => r.id === localId ? row : r) });
          });
      }
    }
  },

  createNotifications: (postId, recipientUserIds, type, message) => {
    if (!isCloudMode()) return;
    const supabase = getSupabaseClient();
    if (!supabase || recipientUserIds.length === 0) return;
    const rows = recipientUserIds.map((uid) => ({
      user_id: uid, post_id: postId, type, message, is_read: false,
    }));
    supabase.from('cricket_notifications').insert(rows).then(({ error }: { error: unknown }) => {
      if (error) console.error('[cricket] notifications insert failed:', error);
    });
  },

  markNotificationsRead: () => {
    const unread = get().notifications.filter((n) => !n.is_read);
    if (unread.length === 0) return;
    set({ notifications: get().notifications.map((n) => ({ ...n, is_read: true })) });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_notifications')
        .update({ is_read: true })
        .in('id', unread.map((n) => n.id))
        .then(() => {});
    }
  },

  clearNotifications: () => {
    const ids = get().notifications.map((n) => n.id);
    if (ids.length === 0) return;
    set({ notifications: [] });
    if (isCloudMode()) {
      const supabase = getSupabaseClient();
      supabase?.from('cricket_notifications').delete().in('id', ids).then(() => {});
    }
  },

  // ── UI ───────────────────────────────────────────────────────────────

  approveMember: async (userId: string) => {
    const teamId = getCurrentTeamId();
    if (!teamId) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const { data, error } = await supabase.rpc('approve_team_member', {
      p_team_id: teamId,
      p_user_id: userId,
    });

    if (error || data?.error) {
      toast.error(error?.message || data?.error || 'Failed to approve member');
      return;
    }

    // Remove from pending list and refresh players. Name comes from the local
    // pending row — the RPC no longer echoes player_name back.
    const approvedName = get().pendingMembers.find(m => m.user_id === userId)?.name;
    set({ pendingMembers: get().pendingMembers.filter(m => m.user_id !== userId) });
    toast.success(`${approvedName ?? 'Member'} has been approved!`);

    // Reload to get the new player record
    const user = useAuthStore.getState().user;
    if (user) get().loadAll(user.id, true);
  },

  rejectMember: async (userId: string) => {
    const teamId = getCurrentTeamId();
    if (!teamId) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const { data, error } = await supabase.rpc('reject_team_member', {
      p_team_id: teamId,
      p_user_id: userId,
    });

    if (error || data?.error) {
      toast.error(error?.message || data?.error || 'Failed to reject member');
      return;
    }

    set({ pendingMembers: get().pendingMembers.filter(m => m.user_id !== userId) });
    toast('Member request rejected');
  },

  setShowPlayerForm: (showPlayerForm) => set({ showPlayerForm }),
  setShowExpenseForm: (showExpenseForm) => set({ showExpenseForm }),
  setShowSettleForm: (showSettleForm) => set({ showSettleForm }),
  setEditingPlayer: (editingPlayer) => set({ editingPlayer }),
}));
