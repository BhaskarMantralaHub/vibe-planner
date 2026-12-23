'use client';

import { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { useAuthStore, type UserTeam } from '@/stores/auth-store';
import { Text, Spinner } from '@/components/ui';
import { ChevronDown, Check } from 'lucide-react';
import { BRANDS } from '@/lib/brand';

const DEFAULT_COLORS: Record<string, string> = {
  'sunrisers-manteca': '#0c4a6e',
};

function getTeamColor(team: UserTeam): string {
  return team.primary_color || DEFAULT_COLORS[team.team_slug] || '#0369a1';
}

function TeamLogo({ team, size }: { team: UserTeam; size: 'sm' | 'md' | 'lg' }) {
  const dim = { sm: 'w-7 h-7', md: 'w-10 h-10', lg: 'w-12 h-12' }[size];
  const textSize = { sm: 'text-[11px]', md: 'text-[15px]', lg: 'text-[18px]' }[size];
  const radius = size === 'sm' ? 'rounded-lg' : 'rounded-xl';
  const color = getTeamColor(team);

  // Teams with custom logos
  if (team.logo_url || team.team_slug === 'sunrisers-manteca') {
    const src = team.logo_url || '/cricket-logo.png';
    return (
      <img
        src={src}
        alt={team.team_name}
        className={`${dim} ${radius} object-cover shrink-0`}
      />
    );
  }

  // Fallback: colored initial
  return (
    <div
      className={`${dim} ${radius} flex items-center justify-center text-white font-bold ${textSize} shrink-0`}
      style={{ background: `linear-gradient(135deg, ${color}, ${color}dd)` }}
    >
      {team.team_name.charAt(0).toUpperCase()}
    </div>
  );
}

export { TeamLogo };

/**
 * Header wordmark: first word in the brand orange, the rest in primary text —
 * a cohesive charcoal/orange identity. Replaces the old orange→blue gradient
 * text; blue/purple has no place in the cricket header, and the logo beside
 * it already carries the color.
 */
function TeamWordmark({ name }: { name: string }) {
  const [first, ...rest] = name.split(' ');
  return (
    <Text size="sm" weight="semibold" className="max-w-[140px] sm:max-w-[200px] truncate">
      {first}{rest.length > 0 && ` ${rest.join(' ')}`}
    </Text>
  );
}

/** Shown before anyone signs in (login, sign-up, reset screens), when no team is known yet. */
const HOME_TEAM: UserTeam = {
  team_id: '',
  team_name: BRANDS.cricket.name,
  team_slug: 'sunrisers-manteca',
  role: '',
  approved: true,
  logo_url: null,
  primary_color: null,
};

export default function TeamSwitcher() {
  const { user, userTeams, currentTeamId, setCurrentTeam } = useAuthStore();
  const [open, setOpen] = useState(false);
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const approvedTeams = userTeams.filter(t => t.approved);
  const currentTeam = approvedTeams.find(t => t.team_id === currentTeamId) ?? approvedTeams[0]
    ?? (user ? undefined : HOME_TEAM);
  const teamName = currentTeam?.team_name ?? 'Team';
  const isMultiTeam = approvedTeams.length > 1;

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [open]);

  const handleSwitch = (team: UserTeam) => {
    if (team.team_id === currentTeamId) { setOpen(false); return; }
    setSwitchingTo(team.team_id);
    setTimeout(() => {
      setCurrentTeam(team.team_id);
      setOpen(false);
      window.location.reload();
    }, 400);
  };

  // Single-team: logo + name. For a signed-in viewer the wordmark is the
  // app's home button — tapping it goes to the Home snapshot
  // (/cricket?view=home, the dashboard's ?view= mechanism, so it's a soft
  // navigation from any cricket screen, never a reload). It still reads
  // as the title, not a link: same wordmark, no underline, just the tap
  // feedback the multi-team button uses, on a 44px-tall target. Signed
  // out (login / sign-up / reset) there is no home to go to yet, so the
  // identity stays a plain label there.
  if (!isMultiTeam) {
    if (!user) {
      return (
        <div className="flex items-center gap-2">
          {currentTeam && <TeamLogo team={currentTeam} size="sm" />}
          <TeamWordmark name={teamName} />
        </div>
      );
    }
    return (
      <Link
        href="/cricket?view=home"
        aria-label={`${teamName} — go to Home`}
        className="flex min-h-11 cursor-pointer items-center gap-2 transition-all active:scale-[0.96] active:opacity-80"
      >
        {currentTeam && <TeamLogo team={currentTeam} size="sm" />}
        <TeamWordmark name={teamName} />
      </Link>
    );
  }

  // Multi-team
  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(!open); }}
        className="flex items-center gap-2 cursor-pointer transition-all active:opacity-80 active:scale-[0.96]"
      >
        {currentTeam && <TeamLogo team={currentTeam} size="sm" />}
        <TeamWordmark name={teamName} />
        <span
          className="flex items-center transition-transform duration-200 ease-out"
          style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)' }}
        >
          <ChevronDown size={16} className="text-[var(--muted)]" />
        </span>
      </button>

      {open && (
        <>
          {/* Mobile backdrop — fades in only (close is instant). */}
          <div
            className="fixed inset-0 z-40 sm:hidden animate-fade-in"
            onClick={() => setOpen(false)}
          />
          <div
            className="fixed sm:absolute left-4 right-4 sm:left-0 sm:right-auto top-16 sm:top-full z-50 sm:mt-2.5 w-auto sm:w-[300px] rounded-2xl overflow-hidden animate-dropdown-in"
            style={{
              background: 'var(--card)',
              border: '1px solid color-mix(in srgb, var(--border) 80%, transparent)',
              boxShadow: '0 20px 60px rgba(0,0,0,0.18), 0 8px 20px rgba(0,0,0,0.1)',
            }}
          >
            {/* Team list */}
            <div className="p-2">
              {approvedTeams.map((team) => {
                const isActive = team.team_id === currentTeamId;
                const isSwitching = switchingTo === team.team_id;
                const color = getTeamColor(team);

                return (
                  <button
                    key={team.team_id}
                    onClick={() => handleSwitch(team)}
                    className={`w-full flex items-center gap-3 px-3 py-3 rounded-xl cursor-pointer transition-all duration-150 active:scale-[0.98] ${
                      isActive ? '' : 'hover:bg-[var(--surface)]'
                    }`}
                    style={isActive ? {
                      background: `color-mix(in srgb, ${color} 10%, var(--card))`,
                      boxShadow: `inset 0 0 0 1.5px color-mix(in srgb, ${color} 25%, transparent)`,
                    } : undefined}
                  >
                    <TeamLogo team={team} size="md" />
                    <div className="flex-1 min-w-0 text-left">
                      <Text size="sm" weight={isActive ? 'bold' : 'medium'} className="truncate">
                        {team.team_name}
                      </Text>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span
                          className="inline-block w-[6px] h-[6px] rounded-full"
                          style={{ background: isActive ? '#22c55e' : 'var(--dim)' }}
                        />
                        <Text size="2xs" color={isActive ? 'muted' : 'dim'} className="capitalize">
                          {team.role}
                        </Text>
                      </div>
                    </div>

                    {isSwitching ? (
                      <Spinner size="sm" />
                    ) : isActive ? (
                      <div
                        className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
                        style={{ background: color }}
                      >
                        <Check size={14} className="text-white" />
                      </div>
                    ) : (
                      <div className="w-6 h-6 rounded-full border-[1.5px] border-[var(--border)] shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
