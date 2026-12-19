// ============================================================================
// cricclubs-sync.js — Scriptable script for iOS
// ----------------------------------------------------------------------------
// Phone-driven cricket sync. Replaces the (Cloudflare-blocked) GH Action and
// the iOS Shortcut path — both used plain HTTP GETs that can't pass cricclubs'
// Cloudflare JS challenge. Here we FETCH each page in a hidden WKWebView (a real
// browser engine that runs the challenge JS and clears it), then parse it in a
// second hidden WKWebView (vanilla DOM, no cheerio on iOS), and upsert to
// Supabase via PostgREST.
//
// Setup: see README.md adjacent to this file.
// ============================================================================

// ── 1. CONFIG ────────────────────────────────────────────────────────────────
// Edit these for your project / team. (Mirror the constants at the top of
// scripts/cricclubs-sync/sync.ts — cricclubs URLs need all three of league,
// teamId, clubId, not just one.)
// Runtime detection: if the script name contains "force", enable force_resync.
// This lets you create a second Scriptable shortcut named "CricClubs Force Sync"
// that imports the same GitHub URL but auto-enables force mode.
const FORCE_MODE = /force/i.test(Script.name());

const CONFIG = {
  supabase_url:      'https://mcklzjmaivtwdhjauwtv.supabase.co',                  // your Supabase project URL
  team_id:           '8284208d-fb02-44bf-bb8c-3c5411d35386',                      // cricket_teams.id for Sunrisers Manteca
  team_name:         'Sunrisers Manteca',                                         // exact name (no "MTCA " prefix — that's auto-added when matching)
  cricclubs_base:    'https://cricclubs.com/MountainHouseTracyCricketAssociationMTCA',
  cricclubs_team_id: 1109,                                                        // cricclubs teamId query param (changes per season)
  club_id:           14653,                                                       // cricclubs clubId query param
  // league_id is now fetched from the ACTIVE season's cricclubs_league_id in the database
  // season dates are derived from the season's start_date/end_date or default to current year
  force_resync:      FORCE_MODE,                                                 // true: re-ingest scorecards already in DB (schedule auto-completes either way)
  scorecard_timeout_sec: 30,
  user_agent:        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

// Exact display name cricclubs uses for us. Only ever used for an EXACT
// equality check against a row we already suspect is ours (e.g. as a
// fallback when a bracket/playoff row's team cell has no
// viewTeam.do?teamId= link to check instead) — never for fuzzy/substring
// matching against an unknown opponent, which is the name-collision problem
// numeric team ids exist to avoid ("Sky Risers" vs "Risers" vs "Valley Risers").
const MY_CRICCLUBS_NAME = `MTCA ${CONFIG.team_name.replace(/^MTCA\s+/i, '')}`;

// Runtime config populated from DB — set by loadSeasonConfig()
let SEASON_CONFIG = {
  league_id: null,
  season_from: null,  // MM/DD/YYYY
  season_to: null,    // MM/DD/YYYY
  season_name: null,
};

// ── 2. SERVICE-ROLE KEY (iOS Keychain) ──────────────────────────────────────
// One-time setup: uncomment the next two lines, paste your key, run once,
// then re-comment. The key persists in iOS Keychain (sandboxed per-app).
//   const SETUP_KEY = 'eyJ...your-service-role-key...';
//   if (SETUP_KEY) Keychain.set('cricclubs_sync_sr_key', SETUP_KEY);

if (!Keychain.contains('cricclubs_sync_sr_key')) {
  await new Alert({
    title: 'Service-role key missing',
    message: 'See script header. Uncomment SETUP_KEY block, paste your Supabase service-role key, run once, then re-comment.',
  }).present();
  Script.complete();
  // Unreachable but keeps linters happy.
  throw new Error('Service-role key not configured');
}
const SR_KEY = Keychain.get('cricclubs_sync_sr_key');

// ── 3. HTTP HELPERS ──────────────────────────────────────────────────────────
// cricclubs serves a Cloudflare JavaScript challenge ("Just a moment...") to
// plain HTTP GETs (`new Request` / Shortcuts' "Get Contents of URL"), which
// can't execute JS — they receive only the ~6 KB interstitial. So we load each
// page in a hidden WKWebView, a real browser engine that runs the challenge JS
// and clears it (exactly like Safari). One shared WebView is reused across all
// pages so the cf_clearance cookie persists → only the first fetch pays the
// challenge cost; the rest are fast.
// Race a promise against a timeout so a stuck WebView call (loadURL /
// evaluateJavaScript occasionally never resolve mid-navigation) can't hang the
// whole sync — it rejects, withRetry retries, and the run keeps moving.
function raceTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => Timer.schedule(ms, false, () => reject(new Error(`timeout:${label}`)))),
  ]);
}

async function fetchHtml(url, timeoutSec = CONFIG.scorecard_timeout_sec) {
  // Fresh WebView per fetch. Reusing one across navigations can hang or read
  // the PREVIOUS page (stale) before the new load completes. WKWebView shares
  // its cookie store across instances, so the cf_clearance cookie from the
  // first fetch still applies — only the first page pays the challenge cost.
  const wv = new WebView();
  await raceTimeout(wv.loadURL(url), timeoutSec * 1000, 'loadURL');
  // Poll until the interstitial resolves into the real page (or timeout). The
  // challenge page is titled "Just a moment..." and is tiny; real cricclubs
  // pages are tens of KB with ordinary titles.
  const deadline = Date.now() + timeoutSec * 1000;
  const PROBE =
    'JSON.stringify({t:document.title,n:document.documentElement.outerHTML.length,r:document.readyState})';
  for (;;) {
    let probe;
    try { probe = JSON.parse(await raceTimeout(wv.evaluateJavaScript(PROBE), 6000, 'probe')); }
    catch (_) { probe = { t: '', n: 0, r: 'loading' }; }
    const challenged =
      /just a moment|attention required|checking your browser|cloudflare|please wait/i.test(probe.t);
    if (probe.r === 'complete' && !challenged && probe.n > 15000) {
      return await raceTimeout(wv.evaluateJavaScript('document.documentElement.outerHTML'), 6000, 'html');
    }
    if (Date.now() > deadline) {
      throw new Error(`Cloudflare/timeout: ${url.split('?')[0]} (title="${probe.t}", len=${probe.n})`);
    }
    await new Promise((r) => Timer.schedule(1000, false, r));
  }
}

// Build cricclubs URLs with all three required query params.
//
// TWO fixture fetches:
//
//   fixturesUrl()      — team-filtered. Only matches WE PLAY... in theory. In
//                        practice CricClubs' teamId filter does not reliably
//                        include auto-generated playoff/bracket fixtures the
//                        way it includes round-robin ones — a semi-final we
//                        are confirmed to play can come back 0 rows here (seen
//                        2026-09-14, Spring semis). So this feed alone is not
//                        sufficient once playoffs start.
//   leagueFixturesUrl() — no teamId, so the WHOLE league. Required for umpiring:
//                        MTCA assigns us to officiate matches we are not playing,
//                        and those never appear in the team-filtered feed. Also
//                        now used to backfill playoff fixtures fixturesUrl()
//                        misses — see the merge in main(), which only folds in
//                        rows where team_home_id/team_away_id equals our OWN
//                        numeric cricclubs_team_id. That numeric-id check is
//                        what refreshFixtures() may safely trust; it must never
//                        see a row where "the opponent" was resolved as merely
//                        "whichever side isn't us" over an unfiltered feed —
//                        its date+venue fallback would happily rebind one of
//                        our schedule rows to a stranger's match.
function fixturesUrl() {
  return `${CONFIG.cricclubs_base}/fixtures.do`
    + `?league=${SEASON_CONFIG.league_id}`
    + `&teamId=${CONFIG.cricclubs_team_id}`
    + `&clubId=${CONFIG.club_id}`;
}
function leagueFixturesUrl() {
  return `${CONFIG.cricclubs_base}/fixtures.do`
    + `?league=${SEASON_CONFIG.league_id}`
    + `&clubId=${CONFIG.club_id}`;
}
// Same team-filtered gap as fixturesUrl() above, confirmed 2026-09-22 on the
// Spring semifinal: CricClubs' teamId filter on listMatches.do also drops
// completed playoff/bracket matches, so a finished semifinal can come back
// absent from this feed forever — no scorecard ever gets fetched, which
// means no cricclubs_matches/batting/bowling rows (league-stats never sees
// it) AND autoCompleteAll() has nothing to match the schedule row against
// (it stays "upcoming"). leagueMatchListUrl() below is the same no-teamId
// backfill fixturesUrl() got, merged in by main() for any match not already
// present in the team-filtered list.
function matchListUrl() {
  return `${CONFIG.cricclubs_base}/listMatches.do`
    + `?league=${SEASON_CONFIG.league_id}`
    + `&teamId=${CONFIG.cricclubs_team_id}`
    + `&clubId=${CONFIG.club_id}`
    + `&fromDate=${encodeURIComponent(SEASON_CONFIG.season_from)}`
    + `&toDate=${encodeURIComponent(SEASON_CONFIG.season_to)}`;
}
// League-wide completed-matches feed (no teamId) — backfills playoff matches
// matchListUrl() misses. Unlike FIXTURES_PARSER, MATCH_LIST_PARSER has no
// numeric-teamId link to filter on (listMatches.do's markup exposes only a
// text "A v B" matchup header), so the merge in main() can only match by
// EXACT name against MY_CRICCLUBS_NAME — the same fallback branch the
// fixtures backfill already uses when a row's team cell has no teamId link.
function leagueMatchListUrl() {
  return `${CONFIG.cricclubs_base}/listMatches.do`
    + `?league=${SEASON_CONFIG.league_id}`
    + `&clubId=${CONFIG.club_id}`
    + `&fromDate=${encodeURIComponent(SEASON_CONFIG.season_from)}`
    + `&toDate=${encodeURIComponent(SEASON_CONFIG.season_to)}`;
}
function scorecardUrl(matchId) {
  return `${CONFIG.cricclubs_base}/viewScorecard.do`
    + `?matchId=${matchId}`
    + `&clubId=${CONFIG.club_id}`;
}
// Scorecard's "Info" tab — the only page that carries Player of the Match.
function infoUrl(matchId) {
  return `${CONFIG.cricclubs_base}/info.do`
    + `?matchId=${matchId}`
    + `&clubId=${CONFIG.club_id}`;
}

// Bounded retry with linear backoff. Used per-scorecard so one cellular hiccup
// doesn't abort the season's sync.
async function withRetry(fn, retries = 2, delayMs = 2000) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try { return await fn(); }
    catch (e) {
      lastErr = e;
      if (attempt < retries) {
        await new Promise((r) => Timer.schedule(delayMs * (attempt + 1), false, r));
      }
    }
  }
  throw lastErr;
}

async function supabase(table, opts = {}) {
  const url = `${CONFIG.supabase_url}/rest/v1/${table}${opts.query ?? ''}`;
  const req = new Request(url);
  req.method = opts.method ?? 'GET';
  req.headers = {
    apikey: SR_KEY,
    Authorization: `Bearer ${SR_KEY}`,
    'Content-Type': 'application/json',
    ...(opts.prefer && { Prefer: opts.prefer }),
  };
  if (opts.body) req.body = JSON.stringify(opts.body);
  req.timeoutInterval = 20;
  const text = await req.loadString();
  if (req.response.statusCode >= 400) {
    throw new Error(`${table} ${req.response.statusCode}: ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

// ── 4. PARSERS (WKWebView + vanilla DOM) ────────────────────────────────────
// We load each cricclubs page into a hidden WebView and run a self-contained
// parser function in the page context. The parser returns a JSON string which
// we parse back on the Scriptable side. This mirrors the Node parser exactly
// but uses document.querySelectorAll instead of cheerio.

async function parseInWebView(html, parserBody) {
  const wv = new WebView();
  await wv.loadHTML(html);
  const result = await wv.evaluateJavaScript(`(function(){${parserBody}})()`);
  return result;
}

// Fixtures parser — upcoming matches from fixtures.do
// Mirrors supabase/functions/cricclubs-ingest/parser.ts parseFixtures()
// Selects rows in #schedule-table1 with id="deleteRow{N}" → that {N} is the
// stable cricclubs_fixture_id used to link a fixture to a schedule row.
const FIXTURES_PARSER = String.raw`
  function clean(s) { return (s ?? '').replace(/\s+/g, ' ').trim(); }
  function parseUSDate(raw) {
    const m = (raw || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    return m ? (m[3] + '-' + m[1] + '-' + m[2]) : null;
  }
  function parseTime12To24(raw) {
    const m = (raw || '').match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!m) return null;
    let h = Number(m[1]);
    const ampm = m[3].toUpperCase();
    if (ampm === 'PM' && h !== 12) h += 12;
    if (ampm === 'AM' && h === 12) h = 0;
    return String(h).padStart(2, '0') + ':' + m[2];
  }
  // Numeric cricclubs team id out of a cell's <a href="...viewTeam.do?teamId=NNNN">.
  // Matching umpire assignments by NAME is hostile: the "MTCA " prefix is
  // applied inconsistently, and this league contains "Sky Risers", "Risers" and
  // "Valley Risers" alongside "Sunrisers". An id also survives a rename, where
  // a name match would fail silently forever.
  function teamIdFromCell(td) {
    const a = td.querySelector('a');
    const m = ((a && a.getAttribute('href')) || '').match(/[?&]teamId=(\d+)/);
    return m ? Number(m[1]) : null;
  }
  const rows = Array.from(document.querySelectorAll('#schedule-table1 tbody tr[id^="deleteRow"]'));
  const out = [];
  for (const tr of rows) {
    const idMatch = (tr.getAttribute('id') || '').match(/deleteRow(\d+)/);
    if (!idMatch) continue;
    const fixtureId = Number(idMatch[1]);
    const tds = Array.from(tr.querySelectorAll(':scope > td'));
    if (tds.length < 9) continue;
    const team1 = clean(tds[4].textContent);
    const team2 = clean(tds[5].textContent);
    if (!team1 || !team2) continue;
    out.push({
      cricclubs_fixture_id: fixtureId,
      match_type:           clean(tds[1].textContent) || null,
      match_date:           parseUSDate(clean(tds[2].textContent)),
      match_time_24h:       parseTime12To24(clean(tds[3].textContent)),
      team_home:            team1,
      team_away:            team2,
      venue:                clean(tds[6].textContent) || null,
      umpire1:              clean(tds[7].textContent) || null,
      umpire2:              clean(tds[8].textContent) || null,
      team_home_id:         teamIdFromCell(tds[4]),
      team_away_id:         teamIdFromCell(tds[5]),
      umpire1_team_id:      teamIdFromCell(tds[7]),
      umpire2_team_id:      teamIdFromCell(tds[8]),
    });
  }
  return JSON.stringify(out);
`;

// Match list parser — completed matches from listMatches.do
// Mirrors scripts/cricclubs-sync/parser.ts parseMatchList(). cricclubs renders
// each result as a `div.row.team-data[id^="deleteRow{N}"]` block (NOT a table):
//   .sch-time     → h2 (day), h5 (mon/yr), h5>strong (format)
//   .schedule-logo → <li> with a <span> = each team's score (order = team A, B)
//   .schedule-text → h4 (league-division), h3 (matchup "A v B"), h4 (result)
// scorecard_url is left null here — main sets it via the scorecardUrl() helper
// (cricclubs hrefs are club-relative, so an absolute URL must be constructed).
const MATCH_LIST_PARSER = String.raw`
  function clean(s) { return (s ?? '').replace(/\s+/g, ' ').trim(); }
  const rows = Array.from(document.querySelectorAll('div.row.team-data[id^="deleteRow"]'));
  const matches = [];
  for (const row of rows) {
    const idMatch = (row.getAttribute('id') || '').match(/deleteRow(\d+)/);
    if (!idMatch) continue;
    const cricclubsMatchId = Number(idMatch[1]);

    // Date + format from .sch-time
    const timeEl = row.querySelector('.sch-time');
    let day = '', monYr = '', matchFormat = null;
    if (timeEl) {
      const h2 = timeEl.querySelector('h2');
      day = clean(h2 ? h2.textContent : '');
      const h5s = Array.from(timeEl.querySelectorAll('h5'));
      const monEl = h5s.find((h) => !h.querySelector('strong'));
      monYr = clean(monEl ? monEl.textContent : '');
      const fmtEl = timeEl.querySelector('h5 strong');
      matchFormat = fmtEl ? clean(fmtEl.textContent) : null;
    }
    let matchDate = null;
    if (day && monYr) {
      const d = new Date(day + ' ' + monYr);
      if (!isNaN(d.getTime())) matchDate = d.toISOString().slice(0, 10);
    }

    // Team scores from .schedule-logo — only <li> that carry a <span> are scores
    const scoreLis = Array.from(row.querySelectorAll('.schedule-logo li'))
      .filter((li) => li.querySelector('span'));
    const teamScores = scoreLis.map((li) => {
      const span = li.querySelector('span');
      const p = li.querySelector('p');
      return { score: clean(span ? span.textContent : ''), overs: clean(p ? p.textContent : '') };
    });

    // Headers from .schedule-text (h4/h3 in document order)
    const textEl = row.querySelector('.schedule-text');
    const headers = textEl
      ? Array.from(textEl.querySelectorAll('h4, h3')).map((h) => clean(h.textContent))
      : [];
    const leagueDivision = headers[0] || null;
    const matchup = headers[1] || '';
    const resultText = headers[2] || '';

    const mm = matchup.match(/^(.+?)\s+v\s+(.+)$/i);
    const teamA = mm && mm[1] ? mm[1].trim() : null;
    const teamB = mm && mm[2] ? mm[2].trim() : null;

    let winner = null;
    if (teamA && resultText.startsWith(teamA)) winner = teamA;
    else if (teamB && resultText.startsWith(teamB)) winner = teamB;

    const scoreA = teamScores[0];
    const scoreB = teamScores[1];

    matches.push({
      cricclubs_match_id: cricclubsMatchId,
      match_date:         matchDate,
      match_format:       matchFormat,
      league_division:    leagueDivision,
      team_a:             teamA,
      team_b:             teamB,
      team_a_score:       scoreA ? (scoreA.score + ' (' + scoreA.overs + ')') : '',
      team_b_score:       scoreB ? (scoreB.score + ' (' + scoreB.overs + ')') : '',
      result_text:        resultText,
      winner_team:        winner,
      scorecard_url:      null,
    });
  }
  return JSON.stringify(matches);
`;

// Scorecard parser — returns full innings + toss + team names
// Mirrors scripts/cricclubs-sync/parser.ts parseScorecard()
const SCORECARD_PARSER = String.raw`
  function clean(s) { return (s ?? '').replace(/\s+/g, ' ').trim(); }
  function cleanName(s) { return clean((s ?? '').replace(/[†*]/g, '')); }
  function cells(tr) {
    return Array.from(tr.querySelectorAll('td, th')).map((c) => clean(c.textContent));
  }
  // Stable CricClubs player id from the first viewPlayer link inside an
  // element (batting name cell / bowling name cell / did-not-bat link).
  // Names change; playerId does not, so resolution prefers this.
  function playerIdFrom(el) {
    if (!el) return null;
    // Batting name cell also contains dismissal links (fielder/bowler)
    // inside .scorecard-out-text — never take those as the batter's id.
    const a = el.tagName === 'A' ? el
      : Array.from(el.querySelectorAll('a[href*="viewPlayer.do"]'))
          .find((x) => !x.closest('.scorecard-out-text'));
    const href = a ? (a.getAttribute('href') || '') : '';
    const m = href.match(/playerId=(\d+)/);
    return m ? m[1] : null;
  }

  // Teams from <title> — "<round label>: <team A> vs <team B> - <club name>".
  // The round label was only ever stripped for "League:" — a playoff
  // scorecard's title reads "Semi Final: MTCA X vs MTCA Y", so the
  // un-stripped label swallowed into team_a ("Semi Final: MTCA X"), corrupting
  // opponent resolution everywhere downstream (league-stats display AND
  // schedule auto-complete, both of which compare team_a against our own
  // exact team name). Enumerated to match normalizeMatchType()'s known
  // vocabulary rather than a generic "anything before a colon" strip, which
  // risks eating a team name.
  const title = clean(document.querySelector('title')?.textContent);
  const titleMatch = title.match(/^(?:(?:League|Practice|Semi Final|Final):\s*)?(.+?)\s+vs\s+(.+?)(?:\s+-\s+|$)/i);
  const team_a = titleMatch ? titleMatch[1].trim() : null;
  const team_b = titleMatch ? titleMatch[2].trim() : null;

  // Toss — regex on raw HTML (it's inside a JSON-encoded JS var, not in DOM)
  const rawHtml = document.documentElement.outerHTML;
  const tossMatch = rawHtml.match(/<strong>\s*([^<]+?)\s+won the toss\s+and\s+elected to\s+(bat|bowl)/i);
  const toss_winner = tossMatch ? clean(tossMatch[1]) : null;
  const toss_decision = tossMatch ? tossMatch[2].toLowerCase() : null;

  // Innings tables — iterate, look for batting headers ("R B 4s 6s SR")
  const tables = Array.from(document.querySelectorAll('table.table'));
  const innings = [];
  let inningsNumber = 1;
  let i = 0;
  while (i < tables.length) {
    const tableTrs = Array.from(tables[i].querySelectorAll('tr'));
    const tableRows = tableTrs.map(cells);
    const headerText = (tableRows[0] || []).join(' ');

    if (/\bR\b.*\bB\b.*\b4s\b.*\b6s\b.*\bSR\b/.test(headerText)) {
      const headerCell0 = tableRows[0][0] || '';
      const teamName = (headerCell0.match(/^(.+?)\s+innings/i) || [])[1]?.trim() || '';
      const batting = [];
      let extras = null;
      let total = null;

      for (let r = 1; r < tableRows.length; r++) {
        const row = tableRows[r];
        const first = row[0] || '';
        if (/^Extras\b/i.test(first)) {
          const txt = row[1] || '';
          const m = txt.match(/b\s*(\d+).*?lb\s*(\d+).*?w\s*(\d+).*?nb\s*(\d+)/i);
          extras = {
            byes: m ? Number(m[1]) : 0,
            leg_byes: m ? Number(m[2]) : 0,
            wides: m ? Number(m[3]) : 0,
            no_balls: m ? Number(m[4]) : 0,
            total: Number(row[2]) || 0,
          };
          continue;
        }
        if (/^Total\b/i.test(first)) {
          const txt = row[1] || '';
          const wkt = txt.match(/(\d+)\s*wickets?/i);
          const ov = txt.match(/([\d.]+)\s*overs/i);
          total = {
            runs: Number(row[2]) || null,
            wickets: wkt ? Number(wkt[1]) : null,
            overs: ov ? parseFloat(ov[1]) : null,
          };
          continue;
        }
        if (row.length >= 7 && row[2] !== '' && row[2] !== undefined) {
          const nameAndDismissal = row[0] || '';
          const dismissal = row[1] || '';
          let name = nameAndDismissal;
          if (dismissal && nameAndDismissal.endsWith(dismissal)) {
            name = nameAndDismissal.slice(0, -dismissal.length).trim();
          }
          const isWk = /†/.test(name);
          const isCaptain = /\*/.test(name);
          batting.push({
            raw_name: cleanName(name),
            cricclubs_player_id: playerIdFrom(tableTrs[r].querySelectorAll('td, th')[0]),
            is_captain: isCaptain,
            is_wicketkeeper: isWk,
            dismissal,
            runs: Number(row[2]) || 0,
            balls: Number(row[3]) || 0,
            fours: Number(row[4]) || 0,
            sixes: Number(row[5]) || 0,
            strike_rate: row[6] ? parseFloat(row[6]) : null,
            not_out: /not out|retired not out/i.test(dismissal),
          });
        }
      }

      // Optional Did-Not-Bat table next
      let didNotBat = [];
      const dnbTable = tables[i + 1];
      if (dnbTable) {
        const txt = clean(dnbTable.textContent);
        if (/^Did not bat:/i.test(txt)) {
          const links = Array.from(dnbTable.querySelectorAll('a[href*="viewPlayer.do"]'));
          didNotBat = links.map((a) => ({
            raw_name: cleanName(a.textContent),
            cricclubs_player_id: playerIdFrom(a),
          })).filter((d) => d.raw_name);
          // Keep any unlinked names the link list missed.
          const linkedNames = new Set(didNotBat.map((d) => d.raw_name));
          for (const s of txt.replace(/^Did not bat:\s*/i, '').split(',')) {
            const name = cleanName(s.trim());
            if (name && !linkedNames.has(name)) {
              didNotBat.push({ raw_name: name, cricclubs_player_id: null });
            }
          }
          i += 1;
        }
      }

      // Bowling table next
      let bowling = [];
      const bowlTable = tables[i + 1];
      if (bowlTable) {
        const bowlTrs = Array.from(bowlTable.querySelectorAll('tr'));
        const bowlRows = bowlTrs.map(cells);
        const bowlHeader = (bowlRows[0] || []).join(' ');
        if (/Bowling/i.test(bowlHeader)) {
          for (let r = 1; r < bowlRows.length; r++) {
            const br = bowlRows[r];
            if (br.length < 8) continue;
            const name = br[1] || '';
            if (!name) continue;
            const isCaptain = /\*/.test(name);
            bowling.push({
              raw_name: cleanName(name),
              cricclubs_player_id: playerIdFrom(bowlTrs[r].querySelectorAll('td, th')[1]),
              is_captain: isCaptain,
              overs: parseFloat(br[2]) || 0,
              maidens: Number(br[3]) || 0,
              dots: Number(br[4]) || 0,
              runs: Number(br[5]) || 0,
              wickets: Number(br[6]) || 0,
              economy: br[7] ? parseFloat(br[7]) : null,
            });
          }
          i += 1;
        }
      }

      innings.push({
        innings_number: inningsNumber,
        batting_team: teamName,
        bowling_team: teamName === team_a ? (team_b || '') : (team_a || ''),
        total, extras, batting, did_not_bat: didNotBat, bowling,
      });
      inningsNumber = 2;
    }
    i += 1;
  }

  return JSON.stringify({ team_a, team_b, toss_winner, toss_decision, innings });
`;

// Info-tab parser — a two-column "Topic | Details" table; we want the
// "Player of the Match:" row's value. Returns null when cricclubs has none.
const INFO_PARSER = String.raw`
  function clean(s) { return (s ?? '').replace(/\s+/g, ' ').trim(); }
  for (const tr of document.querySelectorAll('tr')) {
    const tds = tr.querySelectorAll('td, th');
    if (tds.length < 2) continue;
    if (!/^(player|man) of the match/i.test(clean(tds[0].textContent))) continue;
    const name = clean(tds[1].textContent);
    return JSON.stringify(name || null);
  }
  return JSON.stringify(null);
`;

// ── 5. UPSERT HELPERS ────────────────────────────────────────────────────────
const normalizeName = (n) => (n ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

// Roster lookup so we can resolve player names to cricket_players.id for
// batting/bowling rows (lets league-stats join correctly).
async function loadRoster() {
  // cricket_players uses is_active (boolean) for soft-delete, NOT the
  // deleted_at column the other cricket_* tables use. Matches the Node/Edge
  // loadRoster (full-sync.ts) — filtering on deleted_at here 400s.
  const rows = await supabase('cricket_players', {
    query: `?team_id=eq.${CONFIG.team_id}&is_active=eq.true&select=id,name,cricclub_id`,
  });
  const byName = new Map();
  const byCricclubId = new Map();
  const nameById = new Map();
  for (const r of rows) {
    byName.set(normalizeName(r.name), r.id);
    nameById.set(r.id, r.name);
    if (r.cricclub_id) byCricclubId.set(String(r.cricclub_id).trim(), r.id);
  }
  // latestMatchDateById: newest match_date each roster player appears
  // in (preloaded from DB, advanced as scorecards process). Only a
  // player's latest match may rename them, so an old scorecard that
  // still shows an old name can never revert a rename or loop repair.
  return { byName, byCricclubId, nameById, latestMatchDateById: new Map(),
    idsWithCricclubId: new Set([...byCricclubId.values()]) };
}
// Fully dynamic resolution — no hardcoded name aliases. Resolve by
// stable CricClubs playerId (players can rename anytime; cricclubs_name
// is stored exactly as shown on CricClubs). Exact roster-name match is
// only a fallback when the scorecard HTML has no playerId link.
function resolvePlayerId(rawName, cricclubsPlayerId, roster, team) {
  // playerId present = authoritative: unknown id means not our roster
  // player, even if the name happens to match one.
  if (cricclubsPlayerId) {
    return roster.byCricclubId.get(String(cricclubsPlayerId)) ?? null;
  }
  // Name fallback only for our team: an opposition namesake must not
  // link to a roster player (byName also carries historical names).
  if (team !== MY_CRICCLUBS_NAME) return null;
  return roster.byName.get(normalizeName(rawName)) ?? null;
}

// Sortable latest-match key: date, tie-broken by CricClubs match id so
// same-date matches have one deterministic "latest".
const latestKey = (matchDate, cricclubsMatchId) =>
  `${matchDate}|${String(cricclubsMatchId ?? 0).padStart(12, '0')}`;

// Preload each roster player's latest match_date from stored rows, so
// rename/repair decisions key off the player's latest match only.
async function loadLatestMatchDates(roster) {
  const ambiguousHistKeys = new Set();
  for (const [table, teamColumn] of [
    ['cricclubs_batting', 'batting_team'],
    ['cricclubs_bowling', 'bowling_team'],
  ]) {
    // Paginate: PostgREST caps rows per response, and a truncated
    // preload could miss a player's latest match.
    const rows = [];
    for (let offset = 0; ; ) {
      const page = await supabase(table, {
        query: `?team_id=eq.${CONFIG.team_id}` +
          `&${teamColumn}=eq.${encodeURIComponent(MY_CRICCLUBS_NAME)}` +
          `&player_id=not.is.null&select=player_id,cricclubs_name,cricclubs_matches(match_date,cricclubs_match_id)` +
          `&order=id.asc&limit=1000&offset=${offset}`,
      });
      if (!page?.length) break;
      rows.push(...page);
      offset += page.length;
    }
    for (const r of rows) {
      // Seed run-local fallback aliases from stored linked names, so a
      // row linked by name-fallback under a player's old name still
      // links after the roster renames (next run would otherwise
      // unlink it and loop repair). Current roster names win; a
      // historical name shared by two players is dropped as ambiguous.
      const histKey = normalizeName(r.cricclubs_name);
      if (histKey && roster.nameById.has(r.player_id)
        && !ambiguousHistKeys.has(histKey)) {
        const existing = roster.byName.get(histKey);
        if (!existing) roster.byName.set(histKey, r.player_id);
        else if (existing !== r.player_id
          && normalizeName(roster.nameById.get(existing)) !== histKey) {
          // Shared by two players: drop and tombstone so a later row
          // for either player cannot resurrect it.
          roster.byName.delete(histKey);
          ambiguousHistKeys.add(histKey);
        }
      }
      const m = r.cricclubs_matches;
      if (!m?.match_date || !roster.nameById.has(r.player_id)) continue;
      const key = latestKey(m.match_date, m.cricclubs_match_id);
      const prev = roster.latestMatchDateById.get(r.player_id);
      if (!prev || key > prev) roster.latestMatchDateById.set(r.player_id, key);
    }
  }
}

// Roster display name stays in sync with CricClubs (no two names, no
// confusion): when a scorecard row resolves by playerId ->
// cricclub_id and the CricClubs name differs from cricket_players.name,
// PATCH the roster name to the CricClubs name. Fully dynamic — no
// hardcoded names/aliases. Only playerId-resolved roster players on
// OUR team are renamed; name-fallback rows, guests, and opposition
// never rename anyone. Only the player's latest match may rename
// them. Manual admin edits to the roster name are overwritten on the
// next sync that processes that player's latest scorecard — intended.
// A failed rename is logged and skipped, never fails the match.
// Returns [{ from, to }] / [{ error }] entries for logging.
async function syncRosterNames(parsed, matchDate, cricclubsMatchId, roster) {
  const renames = [];
  const seen = new Set();
  const entries = [];
  for (const inn of parsed.innings) {
    if (inn.batting_team === MY_CRICCLUBS_NAME) {
      entries.push(...inn.batting, ...inn.did_not_bat);
    }
    if (inn.bowling_team === MY_CRICCLUBS_NAME) entries.push(...inn.bowling);
  }
  for (const e of entries) {
    if (!e.cricclubs_player_id) continue;
    const playerId = roster.byCricclubId.get(String(e.cricclubs_player_id));
    if (!playerId || seen.has(playerId)) continue;
    const cricclubsName = (e.raw_name ?? '').trim().replace(/\s+/g, ' ');
    if (!cricclubsName) continue;
    seen.add(playerId);
    // Advance latest-match tracking even when names already match, so
    // an older scorecard later in this run cannot revert anything.
    const latest = roster.latestMatchDateById.get(playerId);
    // Undated scorecard can't prove it's the player's latest — never
    // let it rename when a dated latest is known.
    if (!matchDate && latest) continue;
    const key = matchDate ? latestKey(matchDate, cricclubsMatchId) : null;
    if (key && latest && key < latest) continue;
    if (key && (!latest || key > latest)) {
      roster.latestMatchDateById.set(playerId, key);
    }
    const currentName = roster.nameById.get(playerId);
    if (currentName === cricclubsName) continue;
    try {
      await supabase('cricket_players', {
        method: 'PATCH',
        query: `?id=eq.${playerId}&team_id=eq.${CONFIG.team_id}`,
        body: { name: cricclubsName },
      });
    } catch (err) {
      renames.push({ error: `${currentName} → ${cricclubsName}: ${err.message}` });
      continue;
    }
    // Keep the old name in byName for this run only, so fallback rows
    // still carrying it link instead of unlinking. Never overwrite a
    // different player's fallback entry on a name collision.
    const nameKey = normalizeName(cricclubsName);
    if (!roster.byName.has(nameKey) || roster.byName.get(nameKey) === playerId) {
      roster.byName.set(nameKey, playerId);
    }
    roster.nameById.set(playerId, cricclubsName);
    renames.push({ from: currentName, to: cricclubsName });
  }
  return renames;
}

// When a player's CricClubs name changes, re-syncing an old match inserts
// a second row under the new name (the upsert key includes
// cricclubs_name), double-counting stats. Called AFTER the upsert (so a
// failed upsert never loses the old row): remove stale rows in the same
// match/innings/team —
//  - linked row whose player_id now arrives under a different name, or
//  - unlinked row (our team only) whose name no longer appears on the
//    scorecard at all (old name of a renamed player; guests still on the
//    scorecard keep their name in the incoming set, so they are safe).
// Read-first: one GET per innings, DELETE only rows actually stale.
async function deleteStaleRenamedRows(table, teamColumn, rows) {
  if (!rows.length) return;
  const { match_row_id, innings_number } = rows[0];
  const team = rows[0][teamColumn];
  const existing = await supabase(table, {
    query: `?match_row_id=eq.${match_row_id}` +
      `&innings_number=eq.${innings_number}` +
      `&${teamColumn}=eq.${encodeURIComponent(team)}` +
      `&select=id,cricclubs_name,player_id`,
  });
  if (!existing?.length) return;
  const incomingNames = new Set(rows.map((r) => r.cricclubs_name));
  const incomingNameByPlayer = new Map(
    rows.filter((r) => r.player_id).map((r) => [r.player_id, r.cricclubs_name]),
  );
  for (const ex of existing) {
    const renamedLinked = ex.player_id
      && incomingNameByPlayer.has(ex.player_id)
      && incomingNameByPlayer.get(ex.player_id) !== ex.cricclubs_name;
    const staleUnlinked = !ex.player_id
      && team === MY_CRICCLUBS_NAME
      && !incomingNames.has(ex.cricclubs_name);
    if (renamedLinked || staleUnlinked) {
      await supabase(table, { method: 'DELETE', query: `?id=eq.${ex.id}` });
    }
  }
}

// Status guard helper: skip writes that would regress a completed match
// to live (e.g. if cricclubs serves a stale partial scorecard).
// Returns the existing match row id when the scorecard is already
// ingested (caller may still run link repair), else null.
async function ingestedMatchRowId(matchId) {
  const rows = await supabase('cricclubs_matches', {
    query: `?cricclubs_match_id=eq.${matchId}&team_id=eq.${CONFIG.team_id}&select=id`,
  });
  if (!rows?.length) return null;
  // Already has a row — check if batting rows exist (means innings ingested).
  const inn = await supabase('cricclubs_batting', {
    query: `?match_row_id=eq.${rows[0].id}&select=id&limit=1`,
  });
  return inn?.length ? rows[0].id : null;
}

// Normal (non-force) sync must still repair linking: if any of OUR rows
// in an already-ingested match is unlinked (player renamed on CricClubs,
// or synced before playerId resolution existed), re-ingesting that one
// scorecard relinks by playerId and stale-cleanup removes duplicates.
// Same for roster-name sync: if a linked row's cricclubs_name differs
// from the roster name on the player's latest match, re-ingesting
// propagates the rename (rename itself only happens via playerId in
// syncRosterNames). Older rows keeping a stale name never trigger
// repair. Bounded: only matches already in the fetched list. Guest
// players not on the roster stay unlinked, so their match re-checks
// each run (one extra fetch, logged).
async function needsLinkRepair(matchRowId, matchDate, cricclubsMatchId, roster) {
  for (const [table, teamColumn] of [
    ['cricclubs_batting', 'batting_team'],
    ['cricclubs_bowling', 'bowling_team'],
  ]) {
    const rows = await supabase(table, {
      query: `?match_row_id=eq.${matchRowId}` +
        `&${teamColumn}=eq.${encodeURIComponent(MY_CRICCLUBS_NAME)}` +
        `&select=player_id,cricclubs_name`,
    });
    for (const r of rows ?? []) {
      if (!r.player_id) return true;
      // Normalized compare: a case-only difference does not trigger
      // repair (stored rows can't prove playerId backing, so it could
      // loop); casing still syncs whenever a scorecard processes.
      // Name mismatch only triggers repair on the player's latest
      // match; stale names on older rows are harmless (stats join by
      // player_id) and must not loop repair or revert a rename.
      const rosterName = roster.nameById.get(r.player_id);
      const latest = roster.latestMatchDateById.get(r.player_id);
      if (rosterName && roster.idsWithCricclubId.has(r.player_id) && matchDate && latest
        && latestKey(matchDate, cricclubsMatchId) >= latest
        && normalizeName(rosterName) !== normalizeName(r.cricclubs_name)) return true;
    }
  }
  return false;
}

// Fills player_of_match from the Info tab while it's still NULL. Runs for
// skipped matches too, so existing rows backfill and a late cricclubs award
// is picked up on a later run. Returns the name written, or null.
async function syncPlayerOfMatch(matchId) {
  const filter = `?team_id=eq.${CONFIG.team_id}&cricclubs_match_id=eq.${matchId}`;
  const rows = await supabase('cricclubs_matches', { query: `${filter}&select=player_of_match` });
  if (!rows?.length || rows[0].player_of_match) return null;
  const html = await withRetry(() => fetchHtml(infoUrl(matchId)), 1, 2500);
  const name = JSON.parse(await parseInWebView(html, INFO_PARSER));
  if (!name) return null;
  await supabase('cricclubs_matches', {
    method: 'PATCH',
    query: filter,
    body: { player_of_match: name },
  });
  return name;
}

async function upsertScorecard(listEntry, parsed, rawHtml, roster) {
  // 1. Match row
  const matchPayload = {
    team_id: CONFIG.team_id,
    cricclubs_match_id: listEntry.cricclubs_match_id,
    // Which LEAGUE this match belongs to — the only reliable link from a
    // scorecard back to a season, via cricket_seasons.cricclubs_league_id.
    // Was omitted here while ingest-html.mts set it, so every match synced from
    // the phone (the canonical path) landed with a NULL league id and could not
    // be attributed to a season at all. Season-filtered stats are impossible
    // without it, and the gap is silent — the match itself looks fine.
    cricclubs_league_id: SEASON_CONFIG.league_id,
    match_date: listEntry.match_date,
    match_format: listEntry.match_format,
    league_name: extractLeagueName(listEntry.league_division),
    division: extractDivision(listEntry.league_division),
    team_a: parsed.team_a || listEntry.team_a || '',
    team_b: parsed.team_b || listEntry.team_b || '',
    team_a_score: listEntry.team_a_score || null,
    team_b_score: listEntry.team_b_score || null,
    result_text: listEntry.result_text || null,
    winner_team: listEntry.winner_team || null,
    toss_winner: parsed.toss_winner,
    toss_decision: parsed.toss_decision,
    scorecard_url: listEntry.scorecard_url,
    parsed_at: new Date().toISOString(),
  };
  // PostgREST merge-duplicates needs an explicit on_conflict target; without it
  // it falls back to the PK (auto-gen uuid, not in payload) → degrades to a
  // plain INSERT → 409 on the UNIQUE(team_id, cricclubs_match_id) on every
  // re-run, aborting the whole upsert before winner_team/scorecard_url or the
  // schedule auto-complete are written. Keys mirror ingest-html.mts.
  const matchRow = await supabase('cricclubs_matches', {
    method: 'POST',
    query: '?on_conflict=team_id,cricclubs_match_id',
    prefer: 'resolution=merge-duplicates,return=representation',
    body: matchPayload,
  });
  const matchRowId = matchRow[0].id;

  // 2. Raw HTML sibling
  await supabase('cricclubs_match_html', {
    method: 'POST',
    query: '?on_conflict=match_row_id',
    prefer: 'resolution=merge-duplicates',
    body: { match_row_id: matchRowId, raw_html: rawHtml },
  });

  // 3. Batting + bowling per innings
  let battingCount = 0;
  let bowlingCount = 0;
  for (const inn of parsed.innings) {
    const batRows = inn.batting.map((b, idx) => ({
      match_row_id: matchRowId,
      team_id: CONFIG.team_id,
      innings_number: inn.innings_number,
      batting_team: inn.batting_team,
      cricclubs_name: b.raw_name,
      player_id: resolvePlayerId(b.raw_name, b.cricclubs_player_id, roster, inn.batting_team),
      batting_position: idx + 1,
      runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes,
      strike_rate: b.strike_rate,
      dismissal: b.dismissal || null,
      not_out: b.not_out,
      is_captain: b.is_captain,
      is_wicketkeeper: b.is_wicketkeeper,
      did_not_bat: false,
    }));
    for (const dnb of inn.did_not_bat) {
      batRows.push({
        match_row_id: matchRowId,
        team_id: CONFIG.team_id,
        innings_number: inn.innings_number,
        batting_team: inn.batting_team,
        cricclubs_name: dnb.raw_name,
        player_id: resolvePlayerId(dnb.raw_name, dnb.cricclubs_player_id, roster, inn.batting_team),
        batting_position: null,
        runs: 0, balls: 0, fours: 0, sixes: 0,
        strike_rate: null,
        dismissal: null,
        not_out: false,
        is_captain: false,
        is_wicketkeeper: false,
        did_not_bat: true,
      });
    }
    if (batRows.length) {
      await supabase('cricclubs_batting', {
        method: 'POST',
        query: '?on_conflict=match_row_id,innings_number,batting_team,cricclubs_name',
        prefer: 'resolution=merge-duplicates',
        body: batRows,
      });
      await deleteStaleRenamedRows('cricclubs_batting', 'batting_team', batRows);
      battingCount += batRows.length;
    }

    const bowlRows = inn.bowling.map((b) => ({
      match_row_id: matchRowId,
      team_id: CONFIG.team_id,
      innings_number: inn.innings_number,
      bowling_team: inn.bowling_team,
      cricclubs_name: b.raw_name,
      player_id: resolvePlayerId(b.raw_name, b.cricclubs_player_id, roster, inn.bowling_team),
      overs: b.overs, maidens: b.maidens, dots: b.dots,
      runs: b.runs, wickets: b.wickets, economy: b.economy,
      is_captain: b.is_captain,
    }));
    if (bowlRows.length) {
      await supabase('cricclubs_bowling', {
        method: 'POST',
        query: '?on_conflict=match_row_id,innings_number,bowling_team,cricclubs_name',
        prefer: 'resolution=merge-duplicates',
        body: bowlRows,
      });
      await deleteStaleRenamedRows('cricclubs_bowling', 'bowling_team', bowlRows);
      bowlingCount += bowlRows.length;
    }
  }

  // 4. Roster names follow CricClubs names (playerId-resolved only).
  const renames = await syncRosterNames(parsed, listEntry.match_date, listEntry.cricclubs_match_id, roster);

  return { battingCount, bowlingCount, renames };
}

function extractLeagueName(leagueDivision) {
  if (!leagueDivision) return null;
  return leagueDivision.split(/\s*-\s*Division/i)[0]?.trim() ?? null;
}
function extractDivision(leagueDivision) {
  if (!leagueDivision) return null;
  const m = leagueDivision.match(/Division\s+(\w+)/i);
  return m ? `Division ${m[1]}` : null;
}

// Auto-complete ALL unresolved past schedule rows against every cricclubs match
// for the team — a single global pass run once at the end (mirrors the working
// ingest-html.mts autoComplete). This is deliberately decoupled from the
// per-scorecard loop: a match that was skipped (already ingested) or whose
// scorecard fetch failed this run still gets its schedule row completed on any
// later run, instead of being missed forever. Never overwrites a row that
// already has a result (admin-entered wins are sacred), and leaves a still-live
// same-day match alone until cricclubs publishes a winner.
async function autoCompleteAll() {
  const myName = `MTCA ${CONFIG.team_name.replace(/^MTCA\s+/i, '')}`;
  const todayPT = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());

  const rows = await supabase('cricket_schedule_matches', {
    query: `?team_id=eq.${CONFIG.team_id}&result=is.null&deleted_at=is.null`
      + `&match_date=lte.${todayPT}&select=id,opponent,match_date`,
  }) || [];
  if (!rows.length) return 0;

  const cms = await supabase('cricclubs_matches', {
    query: `?team_id=eq.${CONFIG.team_id}`
      + `&select=match_date,team_a,team_b,winner_team,team_a_score,team_b_score,result_text`,
  }) || [];
  const idx = new Map();
  for (const cm of cms) {
    if (!cm.match_date) continue;
    const opp = cm.team_a === myName ? cm.team_b : cm.team_a;
    idx.set(`${cm.match_date}|${normalizeOpponent(opp)}`, cm);
  }

  let completed = 0;
  for (const s of rows) {
    const cm = idx.get(`${s.match_date}|${normalizeOpponent(s.opponent)}`);
    if (!cm) continue;
    if (s.match_date === todayPT && !cm.winner_team && !cm.result_text) continue; // still live
    const usAreA = cm.team_a === myName;
    const myScore = usAreA ? cm.team_a_score : cm.team_b_score;
    const oppScore = usAreA ? cm.team_b_score : cm.team_a_score;
    const result = cm.winner_team
      ? (cm.winner_team.toLowerCase().startsWith(myName.toLowerCase()) ? 'won' : 'lost')
      : 'draw';
    try {
      await supabase('cricket_schedule_matches', {
        method: 'PATCH',
        query: `?id=eq.${s.id}&result=is.null`,
        body: {
          status: 'completed',
          result,
          team_score: stripOvers(myScore),
          team_overs: extractOvers(myScore),
          opponent_score: stripOvers(oppScore),
          opponent_overs: extractOvers(oppScore),
          result_summary: cm.result_text ?? null,
        },
      });
      completed += 1;
    } catch (e) {
      console.warn(`autoComplete failed: ${e.message}`);
    }
  }
  return completed;
}
function stripOvers(s) { return s?.split(/\s*\(/)[0]?.trim() ?? null; }
function extractOvers(s) {
  const m = s?.match(/\(([\d.]+)/);
  return m ? m[1] : null;
}

// ── 5b. FIXTURE REFRESH ─────────────────────────────────────────────────────
// Ports supabase/functions/cricclubs-ingest/refresh.ts → refreshFixtures().
// For each cricclubs fixture, find the matching cricket_schedule_matches row
// (1) by cricclubs_fixture_id, (2) by opponent+nearest-date within ±14 days,
// (3) by date+venue. PATCH only the fields that differ; never touch rows
// with a non-null result (admin-entered wins are sacred).
//
// `fixtures` is now the team-filtered feed PLUS any league-wide rows main()
// verified carry our numeric cricclubs_team_id as home or away (see the
// leagueFixturesUrl() comment above) — needed because playoff fixtures don't
// reliably show up in the team-filtered feed alone.

const stripClubPrefix = (s) => (s ?? '').replace(/^MTCA\s+/i, '').trim();
const normalizeOpponent = (s) => (s ?? '').toLowerCase().replace(/^mtca\s+/i, '').trim();
function normalizeMatchType(raw) {
  if (!raw) return null;
  const lc = raw.toLowerCase();
  // ORDER IS LOAD-BEARING. "Semi Final" contains "final", so semi must be
  // tested first or every semi-final would be recorded as a final.
  if (lc.includes('semi')) return 'semi_final';
  if (lc.includes('final')) return 'final';
  if (lc.includes('league')) return 'league';
  if (lc.includes('practice')) return 'practice';
  return null;
}
function combineUmpires(u1, u2) {
  const a = u1?.trim() || null;
  const b = u2?.trim() || null;
  if (!a && !b) return null;
  if (!a) return b;
  if (!b) return a;
  return a === b ? a : `${a}, ${b}`;
}
function daysBetween(a, b) {
  const da = new Date(`${a}T00:00:00Z`).getTime();
  const db = new Date(`${b}T00:00:00Z`).getTime();
  return Math.abs(da - db) / 86400000;
}

function buildFixtureUpdate(current, fixture, myCricclubsName) {
  const upd = {};
  // match_date can be null (TBD) — only update if the value changed (including null → date)
  if (fixture.match_date !== current.match_date) upd.match_date = fixture.match_date;
  if (fixture.match_time_24h && fixture.match_time_24h !== current.match_time) upd.match_time = fixture.match_time_24h;
  if (fixture.venue && fixture.venue !== current.venue) upd.venue = fixture.venue;
  const mt = normalizeMatchType(fixture.match_type);
  if (mt && mt !== current.match_type) upd.match_type = mt;
  const isHome = fixture.team_home === myCricclubsName;
  if (current.is_home !== isHome) upd.is_home = isHome;
  const umpire = combineUmpires(fixture.umpire1, fixture.umpire2);
  if (umpire !== (current.umpire ?? null)) upd.umpire = umpire;
  const cricclubsOpponent = fixture.team_home === myCricclubsName ? fixture.team_away : fixture.team_home;
  const opponentStripped = stripClubPrefix(cricclubsOpponent);
  if (opponentStripped && opponentStripped !== current.opponent) upd.opponent = opponentStripped;
  if (current.cricclubs_fixture_id !== fixture.cricclubs_fixture_id) upd.cricclubs_fixture_id = fixture.cricclubs_fixture_id;
  return upd;
}

async function refreshFixtures(fixtures) {
  const myCricclubsName = MY_CRICCLUBS_NAME;
  const scheduleRows = await supabase('cricket_schedule_matches', {
    query: `?team_id=eq.${CONFIG.team_id}&status=eq.upcoming&result=is.null&deleted_at=is.null&select=id,opponent,match_date,match_time,venue,match_type,is_home,umpire,cricclubs_fixture_id,status`,
  }) || [];

  // Resolve season for inserting new fixtures
  const seasonRows = await supabase('cricket_seasons', {
    query: `?team_id=eq.${CONFIG.team_id}&cricclubs_league_id=eq.${SEASON_CONFIG.league_id}&select=id,name`,
  }) || [];
  const seasonId = seasonRows[0]?.id ?? null;
  if (!seasonId) {
    console.warn(`fixtures: no season with cricclubs_league_id=${SEASON_CONFIG.league_id} — cannot create new fixtures`);
  }

  const byFixtureId = new Map();
  for (const r of scheduleRows) {
    if (r.cricclubs_fixture_id != null) byFixtureId.set(r.cricclubs_fixture_id, r);
  }
  const claimed = new Set();
  let matched = 0;
  let updated = 0;
  let created = 0;
  const changes = [];

  for (const fx of fixtures) {
    // Skip TBD fixtures — can't match or create without a date
    if (!fx.match_date) continue;
    const opponent = fx.team_home === myCricclubsName ? fx.team_away : fx.team_home;
    if (!opponent) continue;

    let target = byFixtureId.get(fx.cricclubs_fixture_id) ?? null;

    if (!target && fx.match_date) {
      // Opponent + nearest date within 14 days (legacy rows without fixture_id)
      const candidates = scheduleRows
        .filter((r) => !claimed.has(r.id))
        .filter((r) => r.cricclubs_fixture_id == null)
        .filter((r) => normalizeOpponent(r.opponent) === normalizeOpponent(opponent))
        .map((r) => ({ row: r, distance: daysBetween(r.match_date, fx.match_date) }))
        .filter((c) => c.distance <= 14)
        .sort((a, b) => a.distance - b.distance);
      if (candidates.length) target = candidates[0].row;
    }
    if (!target && fx.match_date && fx.venue) {
      // Date+venue fallback (heals admin name typos)
      target = scheduleRows
        .filter((r) => !claimed.has(r.id))
        .filter((r) => r.cricclubs_fixture_id == null)
        .filter((r) => r.match_type === 'league')
        .find((r) => r.match_date === fx.match_date && r.venue === fx.venue) ?? null;
    }

    if (target) {
      // UPDATE existing row
      claimed.add(target.id);
      matched += 1;

      const upd = buildFixtureUpdate(target, fx, myCricclubsName);
      if (Object.keys(upd).length === 0) continue;

      try {
        await supabase('cricket_schedule_matches', {
          method: 'PATCH',
          query: `?id=eq.${target.id}&status=eq.upcoming&result=is.null`,
          body: upd,
        });
        updated += 1;
        changes.push({ action: 'updated', opponent, date: fx.match_date, fields: Object.keys(upd).filter((k) => k !== 'cricclubs_fixture_id') });
      } catch (e) {
        console.warn(`fixture update failed: ${e.message}`);
      }
    } else if (seasonId) {
      // INSERT new fixture — no existing row matched
      const isHome = fx.team_home === myCricclubsName;
      const newRow = {
        team_id: CONFIG.team_id,
        season_id: seasonId,
        opponent: opponent.replace(/^MTCA\s+/i, ''),  // strip MTCA prefix for cleaner display
        match_date: fx.match_date,
        match_time: fx.match_time_24h || '10:00',
        venue: fx.venue || 'TBD',
        match_type: normalizeMatchType(fx.match_type),
        is_home: isHome,
        overs: 20,
        status: 'upcoming',
        cricclubs_fixture_id: fx.cricclubs_fixture_id,
      };

      try {
        await supabase('cricket_schedule_matches', {
          method: 'POST',
          body: newRow,
        });
        created += 1;
        changes.push({ action: 'created', opponent: newRow.opponent, date: fx.match_date });
      } catch (e) {
        console.warn(`fixture insert failed: ${e.message}`);
      }
    }
  }

  return { fixturesOnCricclubs: fixtures.length, matched, updated, created, changes };
}

// ── 5b. UMPIRING DUTIES ──────────────────────────────────────────────────────
// Ports scripts/cricclubs-sync/ingest-html.mts → syncUmpiringDuties().
//
// MTCA assigns each league match TWO umpire slots, naming a TEAM per slot. When
// a slot names us, one of our players must stand — usually at a match we are NOT
// playing. That is why this reads the LEAGUE-WIDE fixture feed, not the
// team-filtered one.
//
// Everything here is written to be safe against a bad parse:
//   • an empty feed skips reconciliation entirely
//   • surplus rows are FLAGGED, never cancelled or deleted
//   • reconciliation happens per FIXTURE, not per slot
//   • only MTCA's own facts are patched, from an explicit allow-list

/**
 * Which season these duties belong to, and our numeric cricclubs team id.
 *
 * Resolved by matching SEASON_CONFIG.league_id (loaded from the active season)
 * against cricket_seasons.cricclubs_league_id.
 *
 * The league id is the exact fact: we just fetched league N's fixtures, so the
 * duties belong to whichever season IS league N. This ensures duties are filed
 * to the correct season regardless of which season is marked active.
 *
 * When MTCA publishes a new league (e.g., Fall), set the league ID via
 * Team Admin → CricClubs Sync, and duties will land on that season.
 *
 * Returns null rather than guessing. Filing duties under the wrong season hides
 * them from the people who owe them and shows phantom duties to everyone else,
 * with nothing erroring.
 */
async function resolveUmpiringContext() {
  const seasons = await supabase('cricket_seasons', {
    query: `?team_id=eq.${CONFIG.team_id}`
      + `&cricclubs_league_id=eq.${SEASON_CONFIG.league_id}`
      + '&select=id,name,cricclubs_league_id',
  });
  const rows = seasons ?? [];
  if (rows.length !== 1) {
    console.warn(
      `umpiring: expected exactly 1 season with cricclubs_league_id=${SEASON_CONFIG.league_id}, `
      + `found ${rows.length} — skipping duty sync.\n`
      + '  Either the league ID is stale, or no season records this league yet. Set\n'
      + '  cricket_seasons.cricclubs_league_id on the season MTCA published as league '
      + `${SEASON_CONFIG.league_id}.`,
    );
    return null;
  }
  const season = rows[0];

  const settings = await supabase('cricket_umpiring_settings', {
    query: `?season_id=eq.${season.id}&select=cricclubs_team_id`,
  });
  const cricclubsTeamId = (settings ?? [])[0]?.cricclubs_team_id ?? null;
  if (cricclubsTeamId == null) {
    console.warn(
      'umpiring: cricket_umpiring_settings.cricclubs_team_id is not set for this season — skipping.\n'
      + "  Set it to the team's numeric cricclubs id (in any viewTeam.do?teamId=NNNN link).",
    );
    return null;
  }
  return { seasonId: season.id, cricclubsTeamId: Number(cricclubsTeamId) };
}

/** One duty row per umpire SLOT that names us. Mirrors parser.ts. */
function extractUmpiringDuties(fixtures, ourTeamId) {
  const duties = [];
  const skipped = [];

  for (const fx of fixtures) {
    const slots = [
      { slot: 1, id: fx.umpire1_team_id, raw: fx.umpire1 },
      { slot: 2, id: fx.umpire2_team_id, raw: fx.umpire2 },
    ];
    // Matched by NUMERIC id, never by name — see teamIdFromCell.
    const ours = slots.filter((s) => Number(s.id) === Number(ourTeamId));
    if (ours.length === 0) continue;

    // match_date is NOT NULL in the table; guard here rather than letting
    // Postgres reject the row.
    if (!fx.match_date) {
      skipped.push(`fixture ${fx.cricclubs_fixture_id} (${fx.team_home} v ${fx.team_away}): unparseable date`);
      continue;
    }

    for (const s of ours) {
      duties.push({
        cricclubs_fixture_id: fx.cricclubs_fixture_id,
        role_slot: s.slot,
        match_date: fx.match_date,
        match_time_24h: fx.match_time_24h,
        venue: fx.venue,
        team_a: fx.team_home,
        team_b: fx.team_away,
        match_type: fx.match_type,
        umpire_team_cricclubs_id: s.id,
        umpire_team_raw: s.raw,
      });
    }
  }
  return { duties, skipped };
}

async function syncUmpiringDuties(leagueFixtures) {
  const result = { inserted: 0, patched: 0, remapped: 0, flagged: 0, skipped: false };

  // Mass-destruction guard: an empty feed is indistinguishable from cricclubs
  // changing their HTML, so it must never drive reconciliation.
  if (!leagueFixtures || leagueFixtures.length === 0) {
    console.warn('umpiring: league fixture feed is empty — skipping entirely');
    result.skipped = true;
    return result;
  }

  const ctx = await resolveUmpiringContext();
  if (!ctx) { result.skipped = true; return result; }
  const { seasonId, cricclubsTeamId } = ctx;

  const { duties, skipped } = extractUmpiringDuties(leagueFixtures, cricclubsTeamId);
  for (const s of skipped) console.warn(`umpiring: skipped — ${s}`);

  // ALL rows including soft-deleted: a handed-away duty must stay a tombstone
  // rather than being re-inserted as a fresh open slot.
  const existing = await supabase('cricket_umpiring_duties', {
    query: `?team_id=eq.${CONFIG.team_id}&season_id=eq.${seasonId}`
      + '&select=id,cricclubs_fixture_id,role_slot,match_date,match_time,venue,'
      + 'team_a,team_b,match_type,status,source,mtca_removed_at,deleted_at',
  }) ?? [];

  const keyOf = (fixtureId, slot) => `${fixtureId}|${slot}`;
  const byKey = new Map();
  for (const d of existing) {
    if (d.cricclubs_fixture_id != null) byKey.set(keyOf(d.cricclubs_fixture_id, d.role_slot), d);
  }

  // Group BOTH sides by fixture. Slot-level logic would destroy a live claim
  // every time MTCA merely shuffles us between the Umpire1 and Umpire2 columns.
  const feedByFixture = new Map();
  for (const d of duties) {
    const list = feedByFixture.get(d.cricclubs_fixture_id) ?? [];
    list.push(d);
    feedByFixture.set(d.cricclubs_fixture_id, list);
  }
  const liveByFixture = new Map();
  for (const d of existing) {
    if (d.cricclubs_fixture_id == null) continue;   // hand-added — invisible to sync
    if (d.deleted_at !== null) continue;            // handed away
    if (d.source !== 'mtca') continue;              // swapped in by an admin
    const list = liveByFixture.get(d.cricclubs_fixture_id) ?? [];
    list.push(d);
    liveByFixture.set(d.cricclubs_fixture_id, list);
  }

  for (const [fixtureId, feedDuties] of feedByFixture) {
    const liveRows = liveByFixture.get(fixtureId) ?? [];
    const feedSlots = new Set(feedDuties.map((d) => d.role_slot));
    const liveSlots = new Set(liveRows.map((d) => d.role_slot));

    const missingInDb = feedDuties.filter((d) => !liveSlots.has(d.role_slot));
    const surplusInDb = liveRows.filter((d) => !feedSlots.has(d.role_slot));

    // Role-slot swap: same count, different columns. Remap the existing row
    // instead of insert-and-orphan, so a claim survives.
    while (missingInDb.length > 0 && surplusInDb.length > 0) {
      const target = surplusInDb.shift();
      const wanted = missingInDb.shift();
      try {
        await supabase('cricket_umpiring_duties', {
          method: 'PATCH',
          query: `?id=eq.${target.id}`,
          body: { role_slot: wanted.role_slot },
        });
        result.remapped += 1;
      } catch (e) {
        console.warn(`umpiring remap failed (fixture ${fixtureId}): ${e.message}`);
      }
    }

    // Genuinely new slots.
    for (const d of missingInDb) {
      if (byKey.has(keyOf(fixtureId, d.role_slot))) continue;   // tombstoned — leave it
      try {
        await supabase('cricket_umpiring_duties', {
          method: 'POST',
          body: {
            team_id: CONFIG.team_id,
            season_id: seasonId,
            cricclubs_fixture_id: d.cricclubs_fixture_id,
            role_slot: d.role_slot,
            match_date: d.match_date,
            match_time: d.match_time_24h,
            venue: d.venue,
            team_a: d.team_a,
            team_b: d.team_b,
            // cricket_umpiring_duties.match_type allows only
            // league | semi_final | final — deliberately NOT 'practice', since
            // MTCA never assigns umpires to practice matches. A 'practice'
            // value would therefore fail the CHECK and be logged by the catch
            // below. Left identical to ingest-html.mts rather than guarded,
            // because a divergence between the two sync paths is worse than a
            // loud failure on input that cannot occur on fixtures.do.
            match_type: normalizeMatchType(d.match_type),
            umpire_team_cricclubs_id: d.umpire_team_cricclubs_id,
            umpire_team_raw: d.umpire_team_raw,
            source: 'mtca',
            status: 'open',
          },
        });
        result.inserted += 1;
      } catch (e) {
        console.warn(`umpiring insert failed (fixture ${fixtureId} slot ${d.role_slot}): ${e.message}`);
      }
    }

    // MTCA's own facts on rows we already hold. An explicit allow-list, never a
    // blanket upsert of the parsed object — the freeze trigger would silently
    // revert human columns anyway, and a wide payload hides that it tried.
    for (const d of feedDuties) {
      const cur = byKey.get(keyOf(fixtureId, d.role_slot))
        ?? liveRows.find((r) => r.role_slot === d.role_slot);
      if (!cur || cur.deleted_at !== null) continue;

      const upd = {};
      if (d.match_date !== cur.match_date) upd.match_date = d.match_date;
      if (d.match_time_24h !== cur.match_time) upd.match_time = d.match_time_24h;
      if (d.venue !== cur.venue) upd.venue = d.venue;
      if (d.team_a !== cur.team_a) upd.team_a = d.team_a;
      if (d.team_b !== cur.team_b) upd.team_b = d.team_b;
      const mt = normalizeMatchType(d.match_type);
      if (mt !== cur.match_type) upd.match_type = mt;
      // MTCA names us again — clear any earlier "removed" flag.
      if (cur.mtca_removed_at !== null) upd.mtca_removed_at = null;
      if (Object.keys(upd).length === 0) continue;

      try {
        await supabase('cricket_umpiring_duties', {
          method: 'PATCH',
          query: `?id=eq.${cur.id}`,
          body: upd,
        });
        result.patched += 1;
      } catch (e) {
        console.warn(`umpiring patch failed (fixture ${fixtureId} slot ${d.role_slot}): ${e.message}`);
      }
    }

    // Surplus after remapping: MTCA reassigned this slot away from us.
    // FLAG ONLY. Never cancel or delete — the duty may already be claimed, and
    // the reassignment may be a swap we agreed to. An admin decides.
    for (const d of surplusInDb) {
      if (d.mtca_removed_at !== null) continue;
      try {
        await supabase('cricket_umpiring_duties', {
          method: 'PATCH',
          query: `?id=eq.${d.id}`,
          body: { mtca_removed_at: new Date().toISOString() },
        });
        result.flagged += 1;
      } catch (e) {
        console.warn(`umpiring flag failed (fixture ${fixtureId}): ${e.message}`);
      }
    }
  }

  // Fixtures we hold duties for that are NO LONGER IN THE FEED are deliberately
  // left alone. Absence is indistinguishable from the match moving to the past
  // table, the page being truncated, or a parse failure.
  return result;
}

// ── 6. MAIN ──────────────────────────────────────────────────────────────────

/**
 * Load season config from the database — finds the ACTIVE season with a
 * cricclubs_league_id set, and derives date ranges from season name or uses
 * reasonable defaults.
 */
async function loadSeasonConfig() {
  const seasons = await supabase('cricket_seasons', {
    query: `?team_id=eq.${CONFIG.team_id}&is_active=eq.true&select=id,name,cricclubs_league_id,start_date,end_date`,
  }) || [];

  const active = seasons.find((s) => s.cricclubs_league_id != null);
  if (!active) {
    throw new Error(
      'No active season with cricclubs_league_id set. Go to Team Admin → CricClubs Sync and connect the season.',
    );
  }

  // Use explicit dates from DB. These are set via Team Admin → CricClubs Sync → Connect.
  if (!active.start_date || !active.end_date) {
    throw new Error(
      'Season dates not set. Go to Team Admin → CricClubs Sync → Manage connection and set the date range.',
    );
  }

  // Convert YYYY-MM-DD to MM/DD/YYYY for CricClubs URL
  const toMmDdYyyy = (ymd) => {
    const [y, m, d] = ymd.split('-');
    return `${m}/${d}/${y}`;
  };
  const from = toMmDdYyyy(active.start_date);
  const to = toMmDdYyyy(active.end_date);

  SEASON_CONFIG.league_id = active.cricclubs_league_id;
  SEASON_CONFIG.season_from = from;
  SEASON_CONFIG.season_to = to;
  SEASON_CONFIG.season_name = active.name;

  return active;
}

const log = [];
const startMs = Date.now();

// Ingest counters live out here (not inside the try) so the end-of-run log
// save below can still read them after a FATAL — null means the scorecard
// loop was never reached, which is itself useful signal in the saved row.
let ingested = null;
let skipped = null;
let failed = null;

try {
  // Show mode in first log line
  if (FORCE_MODE) {
    log.push('🔄 FORCE MODE — re-ingesting all scorecards');
  }

  // Load season config from DB first
  log.push('⚙️ Loading season config…');
  const season = await loadSeasonConfig();
  log.push(`📋 ${SEASON_CONFIG.season_name} (league ${SEASON_CONFIG.league_id})`);

  // 6.1a — refresh fixtures (upcoming matches: date/time/venue/umpire/opponent)
  log.push('📅 Fetching fixtures…');
  const fixturesHtml = await withRetry(() => fetchHtml(fixturesUrl(), 20));
  const fixtures = JSON.parse(await parseInWebView(fixturesHtml, FIXTURES_PARSER));

  // Also fetch the league-wide feed once — it backfills playoff fixtures the
  // team-filtered feed above can miss (see the leagueFixturesUrl() comment),
  // and below it's reused for umpiring duties. A failure here is logged and
  // does not abort the schedule refresh or scorecard sync — it degrades to
  // "no playoff backfill, no umpiring" for this run only.
  log.push('🧢 Fetching league fixtures…');
  let leagueFixtures = [];
  try {
    const leagueHtml = await withRetry(() => fetchHtml(leagueFixturesUrl(), 20));
    leagueFixtures = JSON.parse(await parseInWebView(leagueHtml, FIXTURES_PARSER));
  } catch (e) {
    console.warn(`league fixtures fetch failed: ${e.message}`);
    log.push(`🧢 League fixtures fetch failed — ${e.message}`);
  }

  // Only rows we can verify are actually ours are trustworthy enough to hand
  // to refreshFixtures() — see its comment above. Prefer the numeric
  // cricclubs_team_id (survives a club rename); fall back to an EXACT match
  // against our own known display name, in case a bracket/playoff row's team
  // cell renders as plain text with no viewTeam.do?teamId= link (unconfirmed
  // — this exact-string check is safe where a fuzzy/substring opponent check
  // would not be: we are testing "is this literally us", not guessing which
  // of many strangers a row belongs to).
  const seenFixtureIds = new Set(fixtures.map((fx) => fx.cricclubs_fixture_id));
  const playoffFixturesForUs = leagueFixtures.filter((fx) =>
    !seenFixtureIds.has(fx.cricclubs_fixture_id)
    && (fx.team_home_id === CONFIG.cricclubs_team_id
      || fx.team_away_id === CONFIG.cricclubs_team_id
      || fx.team_home === MY_CRICCLUBS_NAME
      || fx.team_away === MY_CRICCLUBS_NAME));
  // Temporary diagnostic — remove once the playoff-backfill gap is confirmed
  // fixed on a real run. Shows whether the league-wide parse itself came back
  // empty (selector/DOM issue) versus non-empty but not matching our team.
  log.push(`🔍 debug: team-filtered=${fixtures.length} · league-wide=${leagueFixtures.length} · playoff-backfill=${playoffFixturesForUs.length}`);
  const fixSummary = await refreshFixtures(fixtures.concat(playoffFixturesForUs));
  log.push(`📆 ${fixSummary.matched}/${fixSummary.fixturesOnCricclubs} matched · ${fixSummary.updated} updated · ${fixSummary.created} created`);
  for (const c of fixSummary.changes.slice(0, 8)) {
    const fields = c.fields ? `: ${c.fields.join(', ')}` : '';
    log.push(`   ↳ ${c.action} ${c.opponent} (${c.date})${fields}`);
  }

  // 6.1c — umpiring duties, from the league-wide fixture feed fetched above.
  try {
    const duty = await syncUmpiringDuties(leagueFixtures);
    if (duty.skipped) {
      log.push('🧢 Umpiring: skipped (see console for why)');
    } else {
      log.push(
        `🧢 Umpiring: ${duty.inserted} new · ${duty.patched} updated`
        + ` · ${duty.remapped} slot-remapped · ${duty.flagged} flagged`,
      );
    }
  } catch (e) {
    console.warn(`umpiring sync failed: ${e.message}`);
    log.push(`🧢 Umpiring: failed — ${e.message}`);
  }

  // 6.1b — fetch match list, parse completed scorecards
  log.push('🔄 Fetching match list…');
  const listHtml = await withRetry(() => fetchHtml(matchListUrl()));
  const teamMatches = JSON.parse(await parseInWebView(listHtml, MATCH_LIST_PARSER));

  // League-wide backfill for completed playoff matches the team-filtered feed
  // drops (see leagueMatchListUrl() comment above). A failure here degrades to
  // "no playoff backfill" for this run only — it does not abort the sync.
  log.push('🔄 Fetching league match list…');
  let leagueMatches = [];
  try {
    const leagueListHtml = await withRetry(() => fetchHtml(leagueMatchListUrl()));
    leagueMatches = JSON.parse(await parseInWebView(leagueListHtml, MATCH_LIST_PARSER));
  } catch (e) {
    console.warn(`league match list fetch failed: ${e.message}`);
    log.push(`🔄 League match list fetch failed — ${e.message}`);
  }
  const seenMatchIds = new Set(teamMatches.map((m) => m.cricclubs_match_id));
  const playoffMatchesForUs = leagueMatches.filter((m) =>
    !seenMatchIds.has(m.cricclubs_match_id)
    && (m.team_a === MY_CRICCLUBS_NAME || m.team_b === MY_CRICCLUBS_NAME));
  log.push(`🔍 debug: team-filtered=${teamMatches.length} · league-wide=${leagueMatches.length} · playoff-backfill=${playoffMatchesForUs.length}`);
  const matches = teamMatches.concat(playoffMatchesForUs);
  log.push(`📋 ${matches.length} matches found`);

  // 6.2 — load roster once (used across all scorecards)
  const roster = await loadRoster();
  await loadLatestMatchDates(roster);
  log.push(`👥 Roster: ${roster.nameById.size} players`);

  // 6.3 — per-scorecard ingest with skip + retry
  // (counters declared at module scope above so the log save can read them)
  ingested = 0;
  skipped = 0;
  failed = 0;
  for (const m of matches) {
    // Parser already returns ISO match_date + winner_team; fall back to the
    // result-text heuristic if cricclubs omitted the matchup/result headers.
    m.winner_team = m.winner_team ?? inferWinner(m);
    // cricclubs hrefs are club-relative; build the canonical absolute URL so the
    // app's completed-match card can link to the scorecard (needs non-null url).
    m.scorecard_url = scorecardUrl(m.cricclubs_match_id);
    const tag = `${m.team_a} vs ${m.team_b}`;
    try {
      const existingRowId = CONFIG.force_resync
        ? null
        : await ingestedMatchRowId(m.cricclubs_match_id);
      if (existingRowId && !(await needsLinkRepair(existingRowId, m.match_date, m.cricclubs_match_id, roster))) {
        skipped += 1;
      } else {
        if (existingRowId) log.push(`🔧 ${tag}: unlinked Sunrisers rows — repairing links`);
        const html = await withRetry(() => fetchHtml(scorecardUrl(m.cricclubs_match_id)), 2, 2500);
        const parsed = JSON.parse(await parseInWebView(html, SCORECARD_PARSER));
        const counts = await upsertScorecard(m, parsed, html, roster);
        log.push(`✓ ${tag} (bat:${counts.battingCount} bowl:${counts.bowlingCount})`);
        for (const r of counts.renames ?? []) log.push(r.error ? `⚠️ Roster rename failed: ${r.error}` : `✏️ Roster renamed: ${r.from} → ${r.to}`);
        ingested += 1;
      }
    } catch (e) {
      failed += 1;
      log.push(`✗ ${tag}: ${String(e.message ?? e).slice(0, 60)}`);
      continue;
    }
    // Separate try: a missing/slow Info tab must not count the match as failed.
    try {
      const potm = await syncPlayerOfMatch(m.cricclubs_match_id);
      if (potm) log.push(`🏆 ${tag}: ${potm}`);
    } catch (e) {
      log.push(`⚠️ POTM ${tag}: ${String(e.message ?? e).slice(0, 60)}`);
    }
  }

  log.push(`✅ ${ingested} ingested · ${skipped} skipped · ${failed} failed`);

  // 6.4 — single global schedule auto-complete pass over ALL past unresolved
  // rows (not coupled to the per-scorecard loop, so skipped/failed matches
  // still complete on a later run).
  const completedCount = await autoCompleteAll();
  log.push(`🏁 ${completedCount} schedule rows completed`);
} catch (e) {
  log.push(`❌ FATAL: ${String(e.message ?? e).slice(0, 100)}`);
}

const elapsedSec = Math.round((Date.now() - startMs) / 1000);
log.push(`⏱  ${elapsedSec}s`);

// ── 6.5. PERSIST RUN LOG ─────────────────────────────────────────────────────
// The notification below is the only place this log used to exist, and iOS
// truncates long notifications — the ✗ failure lines were exactly the part
// that got cut, so a failed ingest was undiagnosable from the phone. Save
// the full log to cricclubs_sync_logs every run (FATAL runs included) so it
// can be read back from the database afterwards. This runs BEFORE the
// notification is built so the notification itself reports whether the save
// landed. Wrapped in its own try/catch: a logging failure must never break
// the sync or swallow the notification — it just appends a warning line.
try {
  await supabase('cricclubs_sync_logs', {
    method: 'POST',
    body: {
      team_id: CONFIG.team_id,
      mode: CONFIG.force_resync ? 'force' : 'normal',
      ingested,
      skipped,
      failed,
      log: log.join('\n'),
    },
  });
  log.push('💾 Log saved to cricclubs_sync_logs');
} catch (e) {
  console.warn(`sync log save failed: ${String(e.message ?? e)}`);
  log.push(`⚠️ Log save failed — ${String(e.message ?? e).slice(0, 60)}`);
}

// ── 7. NOTIFY ────────────────────────────────────────────────────────────────
const notif = new Notification();
notif.title = 'CricClubs Sync';
notif.body = log.join('\n');
notif.sound = 'default';
await notif.schedule();

Script.setShortcutOutput(log.join('\n'));  // shows in Shortcut "Get Result"
Script.complete();

// ── Helpers ──
function inferWinner(m) {
  // listMatches.do format: "MTCA X won by ..." in result_text.
  if (!m.result_text) return null;
  const w = m.result_text.match(/^(.+?)\s+won by\b/i);
  return w ? w[1].trim() : null;
}
