'use client';

import { useEffect, useMemo, useState, useRef } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useCricketStore } from '@/stores/cricket-store';
import { useSplitsStore } from '@/stores/splits-store';
import { useAuthStore } from '@/stores/auth-store';
import { computeSettlements, personalBalances } from '../lib/settlement';
import { formatCurrency } from '../lib/utils';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { CricketPlayer } from '@/types/cricket';
import { Mail, Badge as BadgeIcon, Copy, Pencil, Camera, X, Crown, ShieldCheck, Shirt, Play } from 'lucide-react';
import { MdSportsCricket } from 'react-icons/md';
import { GiTennisBall } from 'react-icons/gi';
import { PLAYER_ROLES, BATTING_STYLES, BOWLING_STYLES, SHIRT_SIZES } from '../lib/constants';
import { cn } from '@/lib/utils';
import { Text } from '@/components/ui';
import { toast } from 'sonner';
import { getSupabaseClient } from '@/lib/supabase/client';
import { compressPlayerImage } from '../lib/image';
import { isVideoUrl, videoPosterSrc, videoPosterUrl } from '../lib/media';
import { seasonRoster } from '../lib/season-roster';
import { ROLE_META, colorAlpha } from '../lib/player-roles';

function CopyButton({ text, label }: { text: string; label: string }) {
  return (
    <button
      onClick={() => {
        navigator.clipboard.writeText(text);
        toast.success(`${label} copied`);
      }}
      className="flex-shrink-0 h-11 w-11 -my-1.5 flex items-center justify-center rounded-lg cursor-pointer text-[var(--muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text)] active:bg-[var(--hover-bg)] transition-colors"
      title={`Copy ${label}`}
      aria-label={`Copy ${label}`}
    >
      <Copy size={15} />
    </button>
  );
}

type Props = {
  player: CricketPlayer;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export default function PlayerProfile({ player, open, onOpenChange }: Props) {
  const { gallery, galleryTags, fees, seasons, selectedSeasonId, players, seasonPlayers, updatePlayer } = useCricketStore();
  const { user } = useAuthStore();
  const rc = ROLE_META[player.player_role ?? ''];
  const roleColor = rc?.color ?? 'var(--cricket)';
  // The armband chips show the SELECTED SEASON's designation, not the record's.
  const seasonDesignation = seasonRoster(players, seasonPlayers, selectedSeasonId).designationOf(player.id);

  const isOwnProfile = user?.id === player.user_id;
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  // Edit form state
  const [editName, setEditName] = useState(player.name);
  const [editEmail, setEditEmail] = useState(player.email ?? '');
  const [editRole, setEditRole] = useState(player.player_role ?? '');
  const [editBatting, setEditBatting] = useState(player.batting_style ?? '');
  const [editBowling, setEditBowling] = useState(player.bowling_style ?? '');
  const [editShirtSize, setEditShirtSize] = useState(player.shirt_size ?? '');
  const [editCricclub, setEditCricclub] = useState(player.cricclub_id ?? '');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const startEditing = () => {
    setEditName(player.name);
    setEditEmail(player.email ?? '');
    setEditRole(player.player_role ?? '');
    setEditBatting(player.batting_style ?? '');
    setEditBowling(player.bowling_style ?? '');
    setEditShirtSize(player.shirt_size ?? '');
    setEditCricclub(player.cricclub_id ?? '');
    setPhotoFile(null);
    setPhotoPreview(null);
    setEditing(true);
  };

  const cancelEditing = () => {
    setEditing(false);
    setPhotoFile(null);
    setPhotoPreview(null);
  };

  const saveProfile = async () => {
    if (!editName.trim()) { toast.error('Name is required'); return; }
    setSaving(true);

    const updates: Partial<CricketPlayer> = {
      name: editName.trim(),
      email: editEmail.trim() || null,
      player_role: (editRole || null) as CricketPlayer['player_role'],
      batting_style: (editBatting || null) as CricketPlayer['batting_style'],
      bowling_style: (editBowling || null) as CricketPlayer['bowling_style'],
      shirt_size: editShirtSize || null,
      cricclub_id: editCricclub.trim() || null,
    };

    // Upload photo if changed
    if (photoFile && user) {
      try {
        const compressed = await compressPlayerImage(photoFile);
        const supabase = getSupabaseClient();
        if (supabase) {
          const path = `${user.id}/${player.id}.jpg`;
          await supabase.storage.from('player-photos').upload(path, compressed, { upsert: true, contentType: 'image/jpeg' });
          const { data: { publicUrl } } = supabase.storage.from('player-photos').getPublicUrl(path);
          updates.photo_url = `${publicUrl}?t=${Date.now()}`;
        }
      } catch {
        toast.error('Photo upload failed');
      }
    }

    updatePlayer(player.id, updates);
    setEditing(false);
    setSaving(false);
    toast.success('Profile updated');
  };

  // Show role-specific batting/bowling options
  const showBatting = ['batsman', 'all-rounder', 'keeper'].includes(editRole);
  const showBowling = ['bowler', 'all-rounder'].includes(editRole);

  const joinYear = player.created_at ? new Date(player.created_at).getFullYear() : null;

  const taggedPostIds = new Set(
    galleryTags.filter((t) => t.player_id === player.id).map((t) => t.post_id)
  );
  const taggedPosts = gallery
    .filter((p) => taggedPostIds.has(p.id) && !p.deleted_at)
    .slice(0, 4);

  const currentSeason = seasons.find((s) => s.id === selectedSeasonId);
  const playerFees = fees.filter(
    (f) => f.season_id === selectedSeasonId && f.player_id === player.id
  );
  const totalPaid = playerFees.reduce((sum, f) => sum + f.amount_paid, 0);
  const feeAmount = currentSeason?.fee_amount ?? 0;
  const feeStatus = feeAmount === 0 ? null
    : totalPaid >= feeAmount ? 'paid'
    : totalPaid > 0 ? 'partial' : 'unpaid';

  /* ── "You owe" (own profile only) ─────────────────────────────────────
   * The splits half of the block below. Balances come from the SAME
   * computation the Splits tab runs — computeSettlements over the
   * season's splits + settlements, then personalBalances for this
   * player — so the profile can never disagree with the Splits tab.
   * Loaded on open, own profile only: nobody else's profile triggers the
   * fetch, and the block renders for nobody else (the privacy rule the
   * monthly emails follow — balances are the person's own business). */
  const splits = useSplitsStore((s) => s.splits);
  const splitShares = useSplitsStore((s) => s.shares);
  const splitSettlements = useSplitsStore((s) => s.settlements);
  const loadSplits = useSplitsStore((s) => s.loadSplits);
  useEffect(() => {
    if (open && isOwnProfile && selectedSeasonId) {
      loadSplits(selectedSeasonId).catch(() => {});
    }
  }, [open, isOwnProfile, selectedSeasonId, loadSplits]);
  /** Net splits position in dollars: positive = you owe, negative = owed to you. */
  const mySplitsNet = useMemo(() => {
    if (!isOwnProfile || !selectedSeasonId) return null;
    const seasonSplits = splits.filter((s) => s.season_id === selectedSeasonId && !s.deleted_at);
    const seasonSettlements = splitSettlements.filter((s) => s.season_id === selectedSeasonId);
    const ledger = computeSettlements(seasonSplits, splitShares, seasonSettlements);
    const mine = personalBalances(ledger, player.id);
    const oweCents = mine.iOwe.reduce((sum, r) => sum + r.amountCents, 0);
    const owedCents = mine.owedToMe.reduce((sum, r) => sum + r.amountCents, 0);
    return (oweCents - owedCents) / 100;
  }, [isOwnProfile, selectedSeasonId, splits, splitShares, splitSettlements, player.id]);

  /* ── Tagged Moments thumbnails → the post ─────────────────────────────
   * Same jump the notification bell performs: already on Moments, just
   * scroll; anywhere else, navigate first and scroll once the feed has
   * had a moment to mount. */
  const router = useRouter();
  const pathname = usePathname();
  const openMoment = (postId: string) => {
    onOpenChange(false);
    if (pathname === '/cricket/moments') {
      window.dispatchEvent(new CustomEvent('gallery-scroll-to', { detail: postId }));
    } else {
      router.push('/cricket/moments');
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('gallery-scroll-to', { detail: postId }));
      }, 500);
    }
  };

  const initials = player.name.split(' ').map((w) => w[0]).join('').toUpperCase().slice(0, 2);
  const displayPhoto = photoPreview ?? player.photo_url;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) cancelEditing(); onOpenChange(o); }}>
      {/* Edit mode brings its own X (cancel editing, back to view mode), so
          the Dialog's built-in close is view-mode only — two stacked X's in
          one corner otherwise. */}
      <DialogContent className="max-h-[85vh] overflow-y-auto p-0" showClose={!editing} closeLabel="Close player profile">

        {/* ── EDIT MODE ── */}
        {editing ? (
          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <Text as="h3" size="lg" weight="bold">Edit Profile</Text>
              <button
                onClick={cancelEditing}
                aria-label="Cancel editing"
                className="h-11 w-11 -my-2 -mr-2 flex items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] active:bg-[var(--hover-bg)] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {/* Team-specific fields (read-only) */}
            {(player.jersey_number != null || seasonDesignation) && (
              <div className="flex flex-wrap gap-2">
                {player.jersey_number != null && (
                  <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium bg-[var(--surface)] text-[var(--muted)] border border-[var(--border)]">
                    #{player.jersey_number} <span className="text-[var(--dim)]">· set by admin</span>
                  </span>
                )}
                {seasonDesignation && (
                  <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium bg-[var(--surface)] text-[var(--muted)] border border-[var(--border)] capitalize">
                    {seasonDesignation === 'captain' && <Crown size={9} />}
                    {seasonDesignation === 'vice-captain' && <ShieldCheck size={9} />}
                    {seasonDesignation} <span className="text-[var(--dim)]">· set by admin</span>
                  </span>
                )}
              </div>
            )}

            {/* ── Identity Section ── */}

            {/* Photo */}
            <div className="flex flex-col items-center gap-1.5">
              <div
                className="relative h-20 w-20 rounded-full overflow-hidden cursor-pointer group"
                onClick={() => photoInputRef.current?.click()}
                style={{
                  background: displayPhoto ? 'transparent' : colorAlpha(roleColor, 10),
                  border: `3px solid ${colorAlpha(roleColor, 25)}`,
                }}
              >
                {displayPhoto ? (
                  <img src={displayPhoto} alt={editName} className="h-full w-full object-cover" />
                ) : (
                  <div className="h-full w-full flex flex-col items-center justify-center" style={{ color: roleColor }}>
                    <Camera size={24} />
                  </div>
                )}
                <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity rounded-full">
                  <Camera size={20} className="text-white" />
                </div>
              </div>
              <Text size="2xs" color="dim">Tap to change photo</Text>
              <input ref={photoInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) { setPhotoFile(file); setPhotoPreview(URL.createObjectURL(file)); }
                  e.target.value = '';
                }} />
            </div>

            {/* Name */}
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">Name *</label>
              <input value={editName} onChange={(e) => setEditName(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-[16px] text-[var(--text)] outline-none focus:border-[var(--cricket)] transition-colors" />
            </div>

            {/* Email */}
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">Email</label>
              <input type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-[16px] text-[var(--text)] outline-none focus:border-[var(--cricket)] transition-colors"
                placeholder="player@email.com" />
            </div>

            {/* CricClub ID */}
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">CricClub ID</label>
              <input value={editCricclub} onChange={(e) => setEditCricclub(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-[16px] text-[var(--text)] outline-none focus:border-[var(--cricket)] transition-colors"
                placeholder="Optional" />
            </div>

            {/* ── Cricket Skills Section ── */}
            <div className="pt-1">
              <Text size="2xs" weight="semibold" color="dim" className="uppercase tracking-wider mb-3">Cricket Skills</Text>

              {/* Shirt Size */}
              <div className="mb-4">
                <label className="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">Shirt Size</label>
                <div className="flex flex-wrap gap-1.5">
                  {SHIRT_SIZES.map((s) => (
                    <button key={s.key} type="button" onClick={() => setEditShirtSize(editShirtSize === s.key ? '' : s.key)}
                      className="h-8 w-10 rounded-lg text-[12px] font-medium cursor-pointer transition-all border"
                      style={{ backgroundColor: editShirtSize === s.key ? 'var(--cricket-accent)' : 'transparent', borderColor: editShirtSize === s.key ? 'var(--cricket-accent)' : 'var(--border)', color: editShirtSize === s.key ? 'white' : 'var(--muted)' }}>
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

            {/* Role */}
            <div>
              <label className="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">Role</label>
              <div className="grid grid-cols-2 gap-2">
                {PLAYER_ROLES.map((r) => {
                  const rConf = ROLE_META[r.key];
                  const isSelected = editRole === r.key;
                  return (
                    <button key={r.key} type="button" onClick={() => {
                      const newRole = editRole === r.key ? '' : r.key;
                      setEditRole(newRole);
                      if (!['batsman', 'all-rounder', 'keeper'].includes(newRole)) setEditBatting('');
                      if (!['bowler', 'all-rounder'].includes(newRole)) setEditBowling('');
                    }}
                      className="flex items-center gap-2 rounded-xl p-2.5 cursor-pointer transition-all border-2 text-left"
                      style={{
                        backgroundColor: isSelected ? colorAlpha(rConf?.color ?? 'var(--cricket)', 8) : 'var(--surface)',
                        borderColor: isSelected ? (rConf?.color ?? 'var(--cricket)') : 'var(--border)',
                      }}>
                      <div className="flex-shrink-0 h-8 w-8 rounded-lg flex items-center justify-center"
                        style={{ backgroundColor: colorAlpha(rConf?.color ?? 'var(--cricket)', isSelected ? 16 : 8), color: rConf?.color ?? 'var(--cricket)' }}>
                        {rConf?.icon(16)}
                      </div>
                      <Text size="xs" weight={isSelected ? 'bold' : 'medium'}>{r.label}</Text>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Batting Style */}
            {showBatting && (
              <div>
                <label className="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">Batting Style</label>
                <div className="flex gap-2">
                  {BATTING_STYLES.map((s) => (
                    <button key={s.key} type="button" onClick={() => setEditBatting(editBatting === s.key ? '' : s.key)}
                      className="flex-1 flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-medium cursor-pointer transition-all border"
                      style={{ backgroundColor: editBatting === s.key ? 'color-mix(in srgb, var(--cricket) 12%, transparent)' : 'transparent', borderColor: editBatting === s.key ? 'color-mix(in srgb, var(--cricket) 45%, transparent)' : 'var(--border)', color: editBatting === s.key ? 'var(--cricket)' : 'var(--text)' }}>
                      <MdSportsCricket size={14} /> {s.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Bowling Style */}
            {showBowling && (
              <div>
                <label className="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">Bowling Style</label>
                <div className="flex flex-col gap-1.5">
                  {BOWLING_STYLES.map((s) => (
                    <button key={s.key} type="button" onClick={() => setEditBowling(editBowling === s.key ? '' : s.key)}
                      className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-medium cursor-pointer transition-all border"
                      style={{ backgroundColor: editBowling === s.key ? 'color-mix(in srgb, var(--cricket) 12%, transparent)' : 'transparent', borderColor: editBowling === s.key ? 'color-mix(in srgb, var(--cricket) 45%, transparent)' : 'var(--border)', color: editBowling === s.key ? 'var(--cricket)' : 'var(--text)' }}>
                      <GiTennisBall size={13} /> {s.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Save / Cancel */}
            <div className="flex gap-2 pt-3 pb-1">
              <Button onClick={cancelEditing} variant="secondary" size="lg" fullWidth>Cancel</Button>
              <Button onClick={saveProfile} variant="primary" brand="cricket" size="lg" fullWidth loading={saving}>
                Save Profile
              </Button>
            </div>
            </div>
          </div>
        ) : (
          <>
        {/* ── VIEW MODE (original design) ── */}
        <div
          className="relative flex flex-col items-center pt-6 pb-4 px-6 rounded-t-2xl"
          style={{ background: colorAlpha(roleColor, 6) }}
        >
          {/* Edit — own profile only. A quiet text action, not a button:
              the player identity is the hero and Edit is chrome. Visible
              glyphs are compact but h-11 keeps the 44px hit area, and
              right-14 keeps it clear of the Dialog's 44px close X. top-1.5
              vertically centers it against that X. */}
          {isOwnProfile && (
            <button
              onClick={startEditing}
              aria-label="Edit player"
              className="absolute top-1.5 right-14 z-10 flex h-11 items-center gap-1 rounded-lg px-2.5 text-[13px] font-medium text-[var(--cricket)] cursor-pointer transition-colors active:bg-[var(--hover-bg)]"
            >
              <Pencil size={13} aria-hidden /> Edit
            </button>
          )}

          {player.photo_url ? (
            <img
              src={player.photo_url}
              alt={player.name}
              className="h-20 w-20 rounded-full object-cover"
              style={{ border: `3px solid ${colorAlpha(roleColor, 30)}` }}
            />
          ) : (
            <div
              className="flex h-20 w-20 items-center justify-center rounded-full text-[24px] font-extrabold"
              style={{
                backgroundColor: colorAlpha(roleColor, 10),
                color: roleColor,
                border: `3px solid ${colorAlpha(roleColor, 25)}`,
              }}
            >
              {initials}
            </div>
          )}

          <DialogTitle className="mt-3 text-center text-[22px] tracking-tight">
            {player.name}
          </DialogTitle>

          <div className="flex flex-wrap items-center justify-center gap-1.5 mt-2">
            {player.jersey_number != null && (
              <Badge variant="blue" size="sm">#{player.jersey_number}</Badge>
            )}
            {rc && (
              <Badge
                size="sm"
                className="inline-flex items-center gap-1"
                style={{ color: roleColor, background: colorAlpha(roleColor, 10) }}
              >
                {rc.icon(15)} {rc.label}
              </Badge>
            )}
            {seasonDesignation === 'captain' && (
              <Badge size="sm" className="inline-flex items-center gap-0.5" style={{ color: 'var(--text)', background: 'var(--fill)' }}>
                <Crown size={9} /> Captain
              </Badge>
            )}
            {seasonDesignation === 'vice-captain' && (
              <Badge size="sm" className="inline-flex items-center gap-0.5" style={{ color: 'var(--muted)', background: 'var(--fill)' }}>
                <ShieldCheck size={9} /> Vice Captain
              </Badge>
            )}
          </div>

          {joinYear && (
            <Text as="p" size="xs" color="muted" className="mt-2">
              Player since {joinYear}
            </Text>
          )}
        </div>

        <div className="px-5 py-4 space-y-4">
          {(player.batting_style || player.bowling_style || player.shirt_size) && (
            <div className="flex flex-wrap gap-2">
              {player.batting_style && (
                <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-[13px]"
                  style={{ background: colorAlpha(roleColor, 6) }}>
                  <MdSportsCricket size={15} style={{ color: roleColor }} />
                  <span className="text-[var(--muted)]">Bat</span>
                  <span className="font-semibold text-[var(--text)]">{player.batting_style === 'right' ? 'Right' : 'Left'} Hand</span>
                </div>
              )}
              {player.bowling_style && (
                <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-[13px]"
                  style={{ background: colorAlpha(roleColor, 6) }}>
                  <GiTennisBall size={14} style={{ color: roleColor }} />
                  <span className="text-[var(--muted)]">Bowl</span>
                  <span className="font-semibold text-[var(--text)]">{player.bowling_style.charAt(0).toUpperCase() + player.bowling_style.slice(1)}</span>
                </div>
              )}
              {player.shirt_size && (
                <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-[13px]"
                  style={{ background: colorAlpha(roleColor, 6) }}>
                  <Shirt size={13} style={{ color: roleColor }} />
                  <span className="text-[var(--muted)]">Size</span>
                  <span className="font-semibold text-[var(--text)]">{player.shirt_size}</span>
                </div>
              )}
            </div>
          )}

          {(player.email || player.cricclub_id) && (
            <div className="space-y-2">
              {player.email && (
                <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-[var(--surface)]">
                  <div className="flex-shrink-0 h-8 w-8 rounded-lg flex items-center justify-center" style={{ background: colorAlpha(roleColor, 8) }}>
                    <Mail size={16} style={{ color: roleColor }} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <Text as="span" size="2xs" weight="semibold" color="muted" uppercase tracking="wider" className="block text-[10px]">Email</Text>
                    <Text as="span" size="sm" weight="medium" truncate className="block">{player.email}</Text>
                  </div>
                  <CopyButton text={player.email} label="Email" />
                </div>
              )}
              {player.cricclub_id && (
                <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-[var(--surface)]">
                  <div className="flex-shrink-0 h-8 w-8 rounded-lg flex items-center justify-center" style={{ background: colorAlpha(roleColor, 8) }}>
                    <BadgeIcon size={16} style={{ color: roleColor }} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <Text as="span" size="2xs" weight="semibold" color="muted" uppercase tracking="wider" className="block text-[10px]">CricClub ID</Text>
                    <Text as="span" size="sm" weight="semibold" tracking="wide" className="block">{player.cricclub_id}</Text>
                  </div>
                  <CopyButton text={player.cricclub_id} label="CricClub ID" />
                </div>
              )}
            </div>
          )}

          {taggedPosts.length > 0 && (
            <div>
              <Text as="h4" size="xs" weight="semibold" color="muted" uppercase tracking="wider" className="mb-2">
                Tagged in Moments
              </Text>
              <div className="grid grid-cols-4 gap-1.5">
                {taggedPosts.map((post) => {
                  const thumbUrl = post.photo_urls?.[0] ?? post.photo_url;
                  if (!thumbUrl) return null;
                  return (
                    <button
                      key={post.id}
                      type="button"
                      onClick={() => openMoment(post.id)}
                      aria-label="Open this Moment"
                      className="relative aspect-square rounded-xl overflow-hidden bg-[var(--surface)] cursor-pointer transition-transform active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cricket)]/60"
                    >
                      {isVideoUrl(thumbUrl) ? (
                        <>
                          {/* No controls in the grid — the uploaded poster
                              JPEG (videoPosterUrl) is the thumbnail; the
                              #t=0.1 fragment (videoPosterSrc) is only a
                              fallback for videos with no poster file. */}
                          <video src={videoPosterSrc(thumbUrl)} poster={videoPosterUrl(thumbUrl) ?? undefined} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                          <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
                            <Play size={20} fill="white" className="text-white drop-shadow" />
                          </span>
                        </>
                      ) : (
                        <img src={thumbUrl} alt={post.caption ?? 'Post'} className="h-full w-full object-cover" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* You owe — OWN PROFILE ONLY. The Season Fee block below shows
              to anyone (it's the team's collection picture); what you owe
              across fee + splits is personal, so this block exists only
              when the profile is yours. */}
          {isOwnProfile && currentSeason && (
            <div>
              <Text as="h4" size="xs" weight="semibold" color="muted" uppercase tracking="wider" className="mb-2">
                You owe
              </Text>
              <div className="rounded-xl border border-[var(--border)] px-3 py-2.5 space-y-1.5">
                {feeStatus && (
                  <div className="flex items-baseline justify-between gap-3">
                    <Text as="span" size="sm" color="muted">Season fee</Text>
                    <Text as="span" size="sm" weight="semibold" tabular>
                      {feeStatus === 'paid'
                        ? 'Paid in full'
                        : `${formatCurrency(feeAmount - totalPaid)} still to pay`}
                    </Text>
                  </div>
                )}
                {mySplitsNet !== null && (
                  <div className="flex items-baseline justify-between gap-3">
                    <Text as="span" size="sm" color="muted">Splits</Text>
                    <Text as="span" size="sm" weight="semibold" tabular>
                      {mySplitsNet > 0
                        ? `You owe ${formatCurrency(mySplitsNet)}`
                        : mySplitsNet < 0
                          ? `You're owed ${formatCurrency(-mySplitsNet)}`
                          : 'All settled'}
                    </Text>
                  </div>
                )}
              </div>
            </div>
          )}

          {currentSeason && feeStatus && (
            <div>
              <Text as="h4" size="xs" weight="semibold" color="muted" uppercase tracking="wider" className="mb-2">
                Season Fee &mdash; {currentSeason.name}
              </Text>
              <div
                className={cn(
                  'flex items-center justify-between px-3 py-2.5 rounded-xl border',
                  feeStatus === 'paid' && 'bg-[var(--green)]/5 border-[var(--green)]/20',
                  feeStatus === 'partial' && 'bg-[var(--orange)]/5 border-[var(--orange)]/20',
                  feeStatus === 'unpaid' && 'bg-[var(--red)]/5 border-[var(--red)]/20',
                )}
              >
                <div>
                  <span className={cn(
                    'text-[13px] font-bold',
                    feeStatus === 'paid' && 'text-[var(--green)]',
                    feeStatus === 'partial' && 'text-[var(--orange)]',
                    feeStatus === 'unpaid' && 'text-[var(--red)]',
                  )}>
                    {feeStatus === 'paid' ? 'Paid' : feeStatus === 'partial' ? 'Partial' : 'Unpaid'}
                  </span>
                  {feeStatus === 'partial' && (
                    <span className="text-[12px] text-[var(--muted)] ml-1.5">
                      ${totalPaid} / ${feeAmount}
                    </span>
                  )}
                </div>
                <span className="text-[14px] font-bold text-[var(--text)]">
                  ${feeStatus === 'paid' ? feeAmount : feeStatus === 'partial' ? totalPaid : 0}
                  {feeStatus !== 'paid' && (
                    <span className="text-[12px] text-[var(--muted)] font-normal"> / ${feeAmount}</span>
                  )}
                </span>
              </div>
            </div>
          )}
        </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
