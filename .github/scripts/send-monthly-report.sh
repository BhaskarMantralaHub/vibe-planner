#!/usr/bin/env bash
# Monthly Expense Report — sends a personalized monthly summary to each player.
# Invoked from .github/workflows/monthly-expense-report.yml.
# Reads env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY,
#                 RECIPIENT_INPUT (default "*" = all active players).

set -e

# Bash 5.2 expands & in ${var//pat/repl} replacements; escaped names contain &amp;.
shopt -u patsub_replacement 2>/dev/null || true

echo "=== Monthly Expense Report ==="

# Every DB string interpolated into the email HTML goes through esc (jq) or
# escape_html (bash): member-writable text must never become markup.
JQ_ESC='def esc: tostring | gsub("&";"&amp;") | gsub("<";"&lt;") | gsub(">";"&gt;") | gsub("\"";"&quot;") | gsub("'"'"'";"&#39;");'
escape_html() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g' -e "s/'/\&#39;/g"; }

SB_HEADERS=(-H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" -H "Accept: application/json")

# Resolve the team. This report is for Sunrisers Manteca specifically.
# CRITICAL: the multi-team migration made is_active per-team, so seasons,
# players, etc. MUST be scoped by team_id — otherwise another team's active
# season (with no data) can win an unordered limit=1 and the report goes blank.
TEAM_SLUG="sunrisers-manteca"
TEAM=$(curl -s "${SB_HEADERS[@]}" \
  -G "$SUPABASE_URL/rest/v1/cricket_teams" \
  --data-urlencode "select=id,name" \
  --data-urlencode "slug=eq.$TEAM_SLUG" \
  --data-urlencode "limit=1")
TEAM_ID=$(echo "$TEAM" | jq -r '.[0].id // empty')
if [ -z "$TEAM_ID" ]; then
  echo "No team found for slug $TEAM_SLUG. Skipping."
  exit 0
fi
echo "Team: $(echo "$TEAM" | jq -r '.[0].name // "?"') ($TEAM_ID)"

# Fetch the active season for THIS team (is_active = true, set by user in UI)
SEASON=$(curl -s "${SB_HEADERS[@]}" \
  -G "$SUPABASE_URL/rest/v1/cricket_seasons" \
  --data-urlencode "select=id,name,year,season_type,fee_amount" \
  --data-urlencode "team_id=eq.$TEAM_ID" \
  --data-urlencode "is_active=eq.true" \
  --data-urlencode "limit=1")

# Fallback: most recent season for this team if none is marked active
if [ "$(echo "$SEASON" | jq length)" -eq 0 ]; then
  echo "No active season found, falling back to most recent..."
  SEASON=$(curl -s "${SB_HEADERS[@]}" \
    -G "$SUPABASE_URL/rest/v1/cricket_seasons" \
    --data-urlencode "select=id,name,year,season_type,fee_amount" \
    --data-urlencode "team_id=eq.$TEAM_ID" \
    --data-urlencode "order=year.desc,created_at.desc" \
    --data-urlencode "limit=1")
fi

echo "Season: $(echo "$SEASON" | jq '.[0] | {name, year}')"

SEASON_ID=$(echo "$SEASON" | jq -r '.[0].id // empty')
SEASON_NAME=$(echo "$SEASON" | jq -r '.[0].name // "Current Season"')
FEE_AMOUNT=$(echo "$SEASON" | jq -r '.[0].fee_amount // "60"')

if [ -z "$SEASON_ID" ]; then
  echo "No season found. Skipping."
  exit 0
fi
echo "Season: $SEASON_NAME ($SEASON_ID), Fee: $FEE_AMOUNT"

# Fetch players (scoped to this team — multi-team)
PLAYERS=$(curl -s "${SB_HEADERS[@]}" \
  -G "$SUPABASE_URL/rest/v1/cricket_players" \
  --data-urlencode "select=id,name,email,is_active,is_guest,jersey_number,designation" \
  --data-urlencode "team_id=eq.$TEAM_ID" \
  --data-urlencode "is_active=eq.true" \
  --data-urlencode "is_guest=eq.false")
echo "Players (team-wide): $(echo "$PLAYERS" | jq length)"

# Season-roster filter — the report goes to who is PLAYING this season, not
# the whole club. A club member sitting the season out must get neither the
# email nor a line in its fee list. Mirrors lib/season-roster.ts exactly:
# members = roster rows with left_at null; SEASON guests are excluded (they
# owe no fee); a season with NO roster rows falls back to the team-wide list,
# which is also what the app shows for an un-seeded season.
# Everything downstream (recipient list AND fee stats) derives from $PLAYERS,
# so this one filter scopes both.
ROSTER=$(curl -s "${SB_HEADERS[@]}" \
  -G "$SUPABASE_URL/rest/v1/cricket_season_players" \
  --data-urlencode "select=player_id,is_guest" \
  --data-urlencode "season_id=eq.$SEASON_ID" \
  --data-urlencode "left_at=is.null")
if [ "$(echo "$ROSTER" | jq length)" -gt 0 ]; then
  PLAYERS=$(jq -c -n --argjson players "$PLAYERS" --argjson roster "$ROSTER" '
    ($roster | map(select(.is_guest | not) | .player_id)) as $billable
    | $players | map(select(.id as $id | $billable | index($id) != null))')
  echo "Players on this season's roster: $(echo "$PLAYERS" | jq length)"
else
  echo "Season has no roster rows — keeping the team-wide list (fallback)"
fi

# Fetch expenses
EXPENSES=$(curl -s "${SB_HEADERS[@]}" \
  -G "$SUPABASE_URL/rest/v1/cricket_expenses" \
  --data-urlencode "select=*" \
  --data-urlencode "season_id=eq.$SEASON_ID" \
  --data-urlencode "deleted_at=is.null" \
  --data-urlencode "order=expense_date.desc")
echo "Expenses: $(echo "$EXPENSES" | jq length)"

# Fetch fees
FEES=$(curl -s "${SB_HEADERS[@]}" \
  -G "$SUPABASE_URL/rest/v1/cricket_season_fees" \
  --data-urlencode "select=*" \
  --data-urlencode "season_id=eq.$SEASON_ID")
echo "Fees: $(echo "$FEES" | jq length)"

# Fetch sponsorships
SPONSORS=$(curl -s "${SB_HEADERS[@]}" \
  -G "$SUPABASE_URL/rest/v1/cricket_sponsorships" \
  --data-urlencode "select=*" \
  --data-urlencode "season_id=eq.$SEASON_ID" \
  --data-urlencode "deleted_at=is.null")
echo "Sponsors: $(echo "$SPONSORS" | jq length)"

# Fetch upcoming matches for current month
MONTH_START=$(date +%Y-%m-01)
MONTH_END=$(date -d "$(date +%Y-%m-01) +1 month -1 day" +%Y-%m-%d 2>/dev/null || date -v+1m -v1d -v-1d +%Y-%m-%d)
MATCHES=$(curl -s "${SB_HEADERS[@]}" \
  -G "$SUPABASE_URL/rest/v1/cricket_schedule_matches" \
  --data-urlencode "select=opponent,match_date,match_time,venue,is_home,umpire" \
  --data-urlencode "season_id=eq.$SEASON_ID" \
  --data-urlencode "deleted_at=is.null" \
  --data-urlencode "match_date=gte.$MONTH_START" \
  --data-urlencode "match_date=lte.$MONTH_END" \
  --data-urlencode "order=match_date.asc")
echo "Matches this month: $(echo "$MATCHES" | jq length)"

# Fetch ALL splits in the active season (not just current month) so older
# unsettled splits surface alongside this month's. The "Your splits" section
# is suppressed only when the recipient's net balance across all of these is
# zero — see build_splits_section below.
SPLITS=$(curl -s "${SB_HEADERS[@]}" \
  -G "$SUPABASE_URL/rest/v1/cricket_splits" \
  --data-urlencode "select=id,paid_by,description,category,amount,split_date,cricket_split_shares(player_id,share_amount)" \
  --data-urlencode "season_id=eq.$SEASON_ID" \
  --data-urlencode "deleted_at=is.null" \
  --data-urlencode "order=split_date.desc")
echo "Splits in season: $(echo "$SPLITS" | jq length)"

# Fetch ALL settlements (no date filter) so we know about every payment that
# could clear a balance against a season split — including settlements for
# splits that pre-date the active season.
SETTLEMENTS=$(curl -s "${SB_HEADERS[@]}" \
  -G "$SUPABASE_URL/rest/v1/cricket_split_settlements" \
  --data-urlencode "select=from_player,to_player,amount,settled_date")
echo "Settlements (all): $(echo "$SETTLEMENTS" | jq length)"

# ── Umpiring duties ───────────────────────────────────────────────────────
# Every fetch below is DEFENSIVE, because this script runs under `set -e` and
# these tables may not exist yet (the window between deploying code and running
# the migration). curl still exits 0 on a Postgres error and returns
# {"code":"42P01",...}; piping that to jq at top level exits non-zero, which
# under `set -e` KILLS THE WHOLE SCRIPT — nobody gets an email, including the
# expenses and fees sections that have nothing to do with umpiring.
#
# The `if` wrapper is what makes this safe: a failing command inside an `if`
# condition does not trigger `set -e`.
TODAY_PT=$(TZ=America/Los_Angeles date +%F)

DUTIES_RAW=$(curl -s "${SB_HEADERS[@]}" \
  -G "$SUPABASE_URL/rest/v1/cricket_umpiring_duties" \
  --data-urlencode "select=id,match_date,match_time,venue,team_a,team_b,role_slot,status,assigned_player_id,assigned_player_name" \
  --data-urlencode "team_id=eq.$TEAM_ID" \
  --data-urlencode "season_id=eq.$SEASON_ID" \
  --data-urlencode "deleted_at=is.null" \
  --data-urlencode "order=match_date.asc" || echo '[]')
if echo "$DUTIES_RAW" | jq -e 'type == "array"' >/dev/null 2>&1; then
  DUTIES="$DUTIES_RAW"
else
  echo "⚠️  Umpiring duties unavailable (table missing or API error) — section omitted"
  DUTIES='[]'
fi
echo "Umpiring duties in season: $(echo "$DUTIES" | jq length)"

DUTY_TARGET=1
TARGET_RAW=$(curl -s "${SB_HEADERS[@]}" \
  -G "$SUPABASE_URL/rest/v1/cricket_umpiring_settings" \
  --data-urlencode "select=duty_target" \
  --data-urlencode "season_id=eq.$SEASON_ID" || echo '[]')
if echo "$TARGET_RAW" | jq -e 'type == "array" and length > 0' >/dev/null 2>&1; then
  DUTY_TARGET=$(echo "$TARGET_RAW" | jq -r '.[0].duty_target // 1')
fi
echo "Umpiring duty target: $DUTY_TARGET"

# Build a map of player_id -> name for splits payer lookups (includes guests/inactive
# so we don't show "Unknown" for past contributors).
ALL_PLAYERS=$(curl -s "${SB_HEADERS[@]}" \
  -G "$SUPABASE_URL/rest/v1/cricket_players" \
  --data-urlencode "select=id,name")
PLAYER_NAME_MAP=$(echo "$ALL_PLAYERS" | jq -c 'map({(.id): .name}) | add // {}')

# Build report
REPORT=$(jq -n \
  --argjson players "$PLAYERS" \
  --argjson expenses "$EXPENSES" \
  --argjson fees "$FEES" \
  --argjson sponsors "$SPONSORS" \
  --arg season_name "$SEASON_NAME" \
  --arg fee_amount "$FEE_AMOUNT" '

  ($fee_amount | tonumber) as $feeAmt |
  ($fees | map(.amount_paid | tostring | tonumber) | add // 0) as $totalFees |
  ($sponsors | map(.amount | tostring | tonumber) | add // 0) as $totalSponsors |
  ($totalFees + $totalSponsors) as $totalCollected |
  ($expenses | map(.amount | tostring | tonumber) | add // 0) as $totalSpent |
  ($totalCollected - $totalSpent) as $poolBalance |

  # Category breakdown
  (if ($expenses | length) > 0 then
    $expenses | group_by(.category) | map({
      category: .[0].category,
      total: (map(.amount | tostring | tonumber) | add),
      count: length
    }) | sort_by(-.total)
  else [] end) as $categories |

  # Fee status
  ($fees | map({(.player_id): (.amount_paid | tostring | tonumber)}) | add // {}) as $feeMap |
  ($players | map(select(($feeMap[.id] // 0) >= $feeAmt))) as $paidPlayers |
  ($players | map(select(($feeMap[.id] // 0) < $feeAmt))) as $unpaidPlayers |

  # Recent expenses
  $expenses as $recent_all |

  {
    season_name: $season_name,
    fee_amount: $feeAmt,
    total_fees: $totalFees,
    total_sponsors: $totalSponsors,
    sponsors: ($sponsors | map({name: .sponsor_name, amount: (.amount | tostring | tonumber), date: (.sponsored_date | split("T")[0]), notes: (.notes // "")}) | sort_by(-.amount)),
    total_collected: $totalCollected,
    total_spent: $totalSpent,
    pool_balance: $poolBalance,
    player_count: ($players | length),
    paid_count: ($paidPlayers | length),
    unpaid_names: ($unpaidPlayers | map(.name)),
    categories: $categories,
    recent_all: $recent_all,
    expense_count: ($expenses | length),
    paid_players: ($paidPlayers | map({name: .name, jersey: .jersey_number, designation: .designation})),
    unpaid_players: ($unpaidPlayers | map({name: .name, jersey: .jersey_number}))
  }
')

echo "Report summary:"
echo "$REPORT" | jq '{total_collected, total_spent, pool_balance, player_count, paid_count, expense_count}'

# money — format a number as 1,234.56 (no sign; callers add "-" or "+").
# jq has no printf, so the cents are rounded to an int and rebuilt by hand.
JQ_MONEY='def money: (. * 100 | round) as $c | (if $c < 0 then -$c else $c end) as $a | (($a - ($a % 100)) / 100 | tostring) as $w | ($a % 100) as $f | ($w | length) as $n | ([range(0; $n)] | map($w[.:(.+1)] + (if . < $n - 1 and (($n - . - 1) % 3 == 0) then "," else "" end)) | join("")) + "." + (if $f < 10 then "0" else "" end) + ($f | tostring);'
JQ_DATES='def mon: ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][(.[5:7] | tonumber) - 1]; def shortdate: (split("T")[0]) as $d | "\($d | mon) \($d[8:10] | tonumber)";'

# Shared look: every section is its own white card on a light grey page.
CARD_OPEN="<tr><td style='padding:0 0 12px'><table role='presentation' width='100%' cellpadding='0' cellspacing='0' border='0' style='background:#ffffff;border:1px solid #e5e5ea;border-radius:16px'><tr><td style='padding:20px 24px'>"
CARD_CLOSE="</td></tr></table></td></tr>"
# card_title "Title" "right-hand note (optional)"
card_title() {
  printf "%s" "<table role='presentation' width='100%' cellpadding='0' cellspacing='0' border='0'><tr><td style='font-size:17px;line-height:22px;font-weight:700;color:#1d1d1f'>$1</td><td align='right' style='font-size:13px;line-height:22px;color:#6e6e73;white-space:nowrap'>$2</td></tr></table>"
}
LINK_STYLE="color:#0066cc;text-decoration:none;font-size:14px;font-weight:600"

TC=$(echo "$REPORT" | jq -r "$JQ_MONEY"'.total_collected | money')
TS=$(echo "$REPORT" | jq -r "$JQ_MONEY"'.total_spent | money')
FA=$(echo "$REPORT" | jq -r "$JQ_MONEY"'.fee_amount | money | sub("\\.00$"; "")')
BAL=$(echo "$REPORT" | jq -r "$JQ_MONEY"'(if .pool_balance < 0 then "-" else "" end) + "$" + (.pool_balance | money)')
BAL_COLOR=$(echo "$REPORT" | jq -r 'if .pool_balance >= 0 then "#1a7f37" else "#d70015" end')
PC=$(echo "$REPORT" | jq -r '.player_count')
PAID=$(echo "$REPORT" | jq -r '.paid_count')
EC=$(echo "$REPORT" | jq -r '.expense_count')
PAID_PCT=$(echo "$REPORT" | jq -r 'if .player_count > 0 then (.paid_count * 100 / .player_count | round) else 0 end')

MONTH_NAME=$(date +"%B %Y")
MONTH_SHORT=$(date +"%B")
MATCH_COUNT=$(echo "$MATCHES" | jq length)
SAFE_SEASON=$(escape_html "$SEASON_NAME")

# Matches — a small date block, then opponent and "time · Home/Away".
MATCH_ROWS=""
if [ "$MATCH_COUNT" -gt 0 ]; then
  MATCH_ROWS=$(echo "$MATCHES" | jq -r "$JQ_ESC$JQ_DATES"'
    length as $n | to_entries[] | .key as $i | .value |
    (.match_date | split("T")[0]) as $d |
    (if .match_time then (.match_time | split(":") | (.[0] | tonumber) as $h | "\($h % 12 | if . == 0 then 12 else . end):\(.[1]) \(if $h >= 12 then "PM" else "AM" end)") else "" end) as $t |
    (if .is_home == true then "Home" elif .is_home == false then "Away" else "" end) as $ha |
    ([$t, $ha] | map(select(. != "")) | join(" · ")) as $meta |
    (if $i < $n - 1 then "border-bottom:1px solid #f0f0f2;" else "" end) as $line |
    "<tr><td width=\"44\" align=\"center\" valign=\"middle\" style=\"padding:10px 12px 10px 0;\($line)\"><div style=\"font-size:11px;line-height:14px;font-weight:600;color:#c2410c;text-transform:uppercase\">\($d | mon)</div><div style=\"font-size:20px;line-height:22px;font-weight:700;color:#1d1d1f\">\($d[8:10] | tonumber)</div></td>" +
    "<td valign=\"middle\" style=\"padding:10px 0;\($line)\"><div style=\"font-size:15px;line-height:20px;font-weight:600;color:#1d1d1f\">vs \(.opponent // "" | esc)</div><div style=\"font-size:13px;line-height:18px;color:#6e6e73\">\($meta)</div></td></tr>"
  ')
fi

# Where the money went — a stacked bar by category, its legend, then the
# three biggest items. The full list lives in the app ("All N expenses").
CAT_LABELS='{"ground":"Jerseys","equipment":"Cricket Kit","tournament":"Tournament","food":"Food & Drinks","other":"Other"}'
CAT_COLORS='["#c2410c","#f59e0b","#0071e3","#34c759","#aeaeb2","#8e8e93"]'
CAT_BAR=$(echo "$REPORT" | jq -r --argjson C "$CAT_COLORS" '
  .total_spent as $tot | .categories | to_entries |
  map(((.value.total / $tot * 100) | round | if . < 1 then 1 else . end) as $p |
    "<td width=\"\($p)%\" style=\"height:10px;background:\($C[.key] // "#8e8e93");font-size:0;line-height:0\">&nbsp;</td>") | join("")
' 2>/dev/null || echo "")
CAT_ROWS=$(echo "$REPORT" | jq -r --argjson L "$CAT_LABELS" --argjson C "$CAT_COLORS" "$JQ_ESC$JQ_MONEY"'
  .categories | to_entries[] |
  "<tr><td width=\"20\" style=\"padding:5px 0\"><div style=\"width:10px;height:10px;border-radius:3px;background:\($C[.key] // "#8e8e93")\"></div></td><td style=\"padding:5px 0;font-size:14px;line-height:20px;color:#1d1d1f\">\(($L[.value.category] // .value.category) | esc)</td><td align=\"right\" style=\"padding:5px 0;font-size:14px;line-height:20px;font-weight:600;color:#1d1d1f;white-space:nowrap\">$\(.value.total | money)</td></tr>"
' 2>/dev/null || echo "")
TOP_ROWS=$(echo "$REPORT" | jq -r --argjson L "$CAT_LABELS" "$JQ_ESC$JQ_MONEY$JQ_DATES"'
  (.recent_all | map(.amount = (.amount | tostring | tonumber)) | sort_by(-.amount) | .[:3]) as $top | ($top | length) as $n |
  $top | to_entries[] | .key as $i | .value |
  (($L[.category] // .category) | esc) as $cat |
  ((.description // "") | esc) as $desc |
  (if $desc != "" then $desc else $cat end) as $title |
  (if $i < $n - 1 then "border-bottom:1px solid #f0f0f2;" else "" end) as $line |
  "<tr><td style=\"padding:8px 0;\($line)\"><div style=\"font-size:14px;line-height:20px;font-weight:500;color:#1d1d1f\">\($title)</div><div style=\"font-size:12px;line-height:16px;color:#8e8e93\">\(.expense_date | shortdate) · \($cat)</div></td><td align=\"right\" valign=\"top\" style=\"padding:8px 0;\($line)font-size:14px;line-height:20px;font-weight:600;color:#1d1d1f;white-space:nowrap\">$\(.amount | money)</td></tr>"
' 2>/dev/null || echo "")

# Season fee — a progress bar and only the names still to pay.
UNPAID_CHIPS=$(echo "$REPORT" | jq -r "$JQ_ESC"'
  .unpaid_players | sort_by(.name) | map("<span style=\"display:inline-block;margin:0 6px 6px 0;padding:4px 10px;border-radius:999px;background:#f5f5f7;font-size:13px;line-height:18px;color:#1d1d1f\">\(.name | esc)</span>") | join("")
' 2>/dev/null || echo "")

SPONSOR_COUNT=$(echo "$REPORT" | jq '.sponsors | length')
SPONSOR_ROWS=$(echo "$REPORT" | jq -r "$JQ_ESC$JQ_MONEY$JQ_DATES"'
  .sponsors | length as $n | to_entries[] | .key as $i | .value |
  (if $i < $n - 1 then "border-bottom:1px solid #f0f0f2;" else "" end) as $line |
  "<tr><td style=\"padding:8px 0;\($line)\"><div style=\"font-size:14px;line-height:20px;font-weight:500;color:#1d1d1f\">\(.name | esc)</div><div style=\"font-size:12px;line-height:16px;color:#8e8e93\">\(.date | shortdate)\(if .notes != "" then " · " + (.notes | esc) else "" end)</div></td><td align=\"right\" valign=\"top\" style=\"padding:8px 0;\($line)font-size:14px;line-height:20px;font-weight:600;color:#1a7f37;white-space:nowrap\">+$\(.amount | money)</td></tr>"
' 2>/dev/null || echo "")

# Build HTML. "Hey team!" and <!--FOR_YOU--> are swapped per recipient in send_email.
HTML="<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1.0'><title>$MONTH_NAME report</title></head>
<body style='margin:0;padding:0;background:#f2f2f7'>
<table role='presentation' width='100%' cellpadding='0' cellspacing='0' border='0' style='background:#f2f2f7'><tr><td align='center' style='padding:24px 12px 32px;font-family:-apple-system,BlinkMacSystemFont,&quot;Segoe UI&quot;,&quot;Helvetica Neue&quot;,Arial,sans-serif;color:#1d1d1f'>
<table role='presentation' width='560' cellpadding='0' cellspacing='0' border='0' style='width:100%;max-width:560px'>

<!-- Header + balance -->
<tr><td style='padding:0 0 12px'><table role='presentation' width='100%' cellpadding='0' cellspacing='0' border='0' style='background:#ffffff;border:1px solid #e5e5ea;border-radius:16px'>
  <tr><td align='center' style='padding:24px 24px 20px'>
    <img src='https://viberstoolkit.com/sunrisers-logo.png' width='64' height='64' alt='Sunrisers Manteca crest' style='display:block;width:64px;height:64px;border:0'>
    <div style='padding-top:8px;font-size:17px;line-height:22px;font-weight:700;color:#c2410c'>Sunrisers Manteca</div>
    <div style='padding-top:2px;font-size:13px;line-height:18px;color:#6e6e73'>$SAFE_SEASON &middot; $MONTH_NAME report</div>
  </td></tr>
  <tr><td style='height:1px;background:#e5e5ea;font-size:1px;line-height:1px'>&nbsp;</td></tr>
  <tr><td style='padding:20px 24px 24px'>
    <div style='font-size:22px;line-height:28px;font-weight:700;color:#1d1d1f'>Hey team!</div>
    <div style='padding-top:4px;font-size:15px;line-height:22px;color:#3a3a3c'>Here&#39;s how $MONTH_SHORT went for the team.</div>
    <table role='presentation' width='100%' cellpadding='0' cellspacing='0' border='0' style='margin-top:20px;background:#f5f5f7;border-radius:14px'><tr><td style='padding:18px'>
      <div style='font-size:13px;line-height:18px;color:#6e6e73'>Team pool balance</div>
      <div style='padding-top:2px;font-size:34px;line-height:40px;font-weight:700;color:$BAL_COLOR'>$BAL</div>
      <div style='padding-top:10px;font-size:13px;line-height:18px;color:#6e6e73'><b style='color:#1d1d1f'>\$$TC</b> collected &nbsp;&nbsp; <b style='color:#1d1d1f'>\$$TS</b> spent</div>
    </td></tr></table>
  </td></tr>
</table></td></tr>

<!--FOR_YOU-->

$(if [ "$MATCH_COUNT" -gt 0 ]; then
  printf "%s" "$CARD_OPEN$(card_title "Matches in $MONTH_SHORT" "")
  <table role='presentation' width='100%' cellpadding='0' cellspacing='0' border='0' style='margin-top:8px'>$MATCH_ROWS</table>
  <div style='padding-top:10px'><a href='https://viberstoolkit.com/cricket/schedule/' style='$LINK_STYLE'>Full schedule &rarr;</a></div>
$CARD_CLOSE"
fi)

$(if [ "$EC" -gt 0 ]; then
  printf "%s" "$CARD_OPEN$(card_title "Where the money went" "This season &middot; \$$TS")
  <table role='presentation' width='100%' cellpadding='0' cellspacing='0' border='0' style='margin-top:14px;border-radius:999px;overflow:hidden'><tr>$CAT_BAR</tr></table>
  <table role='presentation' width='100%' cellpadding='0' cellspacing='0' border='0' style='margin-top:12px'>$CAT_ROWS</table>
  <div style='margin:14px 0 4px;height:1px;background:#f0f0f2;font-size:1px;line-height:1px'>&nbsp;</div>
  <div style='padding-top:6px;font-size:12px;line-height:16px;font-weight:600;color:#8e8e93'>Biggest items</div>
  <table role='presentation' width='100%' cellpadding='0' cellspacing='0' border='0'>$TOP_ROWS</table>
  <div style='padding-top:8px'><a href='https://viberstoolkit.com/cricket/?view=expenses' style='$LINK_STYLE'>All $EC expenses &rarr;</a></div>
$CARD_CLOSE"
fi)

$CARD_OPEN$(card_title "Season fee" "\$$FA per player")
  <div style='padding-top:12px;font-size:15px;line-height:20px;color:#1d1d1f'><b style='color:#1a7f37'>$PAID of $PC</b> players have paid</div>
  <table role='presentation' width='100%' cellpadding='0' cellspacing='0' border='0' style='margin-top:8px;background:#f0f0f2;border-radius:999px'><tr><td width='$PAID_PCT%' style='height:8px;background:#34c759;border-radius:999px;font-size:0;line-height:0'>&nbsp;</td><td style='font-size:0;line-height:0'>&nbsp;</td></tr></table>
  $(if [ -n "$UNPAID_CHIPS" ]; then
    printf "%s" "<div style='padding-top:14px;font-size:13px;line-height:18px;color:#6e6e73'>Still to pay</div><div style='padding-top:6px'>$UNPAID_CHIPS</div>"
  else
    printf "%s" "<div style='padding-top:12px;font-size:14px;line-height:20px;color:#1a7f37'>Everyone has paid. Thank you!</div>"
  fi)
$CARD_CLOSE

$(if [ "$SPONSOR_COUNT" -gt 0 ]; then
  printf "%s" "$CARD_OPEN$(card_title "Thanks to our sponsors" "")
  <table role='presentation' width='100%' cellpadding='0' cellspacing='0' border='0' style='margin-top:6px'>$SPONSOR_ROWS</table>
$CARD_CLOSE"
fi)

<!-- Footer -->
<tr><td align='center' style='padding:8px 8px 0'>
  <a href='https://viberstoolkit.com/cricket/' style='$LINK_STYLE'>Open the team app</a>
  <div style='padding-top:8px;font-size:12px;line-height:18px;color:#8e8e93'>Sunrisers Manteca &middot; <a href='https://viberstoolkit.com/cricket/' style='color:#8e8e93;text-decoration:underline'>viberstoolkit.com/cricket</a></div>
</td></tr>

</table>
</td></tr></table>
</body></html>"

# Send individualized emails (one per player with personalized greeting)
SUBJECT="Sunrisers Manteca Cricket Team — $MONTH_NAME Monthly Report"
SENT_COUNT=0
FAIL_COUNT=0
FAILED_LIST=""

# Build the "Your splits" section HTML for a given player_id.
# Returns empty string when:
#   (a) player has no splits this month (no participation), OR
#   (b) player's net monthly balance is settled (|balance| < 1¢ after settlements)
# Splits stay private-per-recipient: each email shows only that player's data.
#
# Net balance math:
#   For each split where pid paid:        balance += (total - their_share)   [others owe pid]
#   For each split where pid is sharer:   balance -= their_share             [pid owes payer]
#   Settlement to pid (to_player == pid): balance -= amount                  [debt to pid paid down]
#   Settlement from pid (from_player==pid): balance += amount                [pid paid down their debt]
# |balance| ≈ 0 means settled.
build_splits_section() {
  local PID="$1"
  echo "$SPLITS" | jq -r \
    --arg pid "$PID" \
    --argjson nameMap "$PLAYER_NAME_MAP" \
    --argjson settlements "$SETTLEMENTS" "$JQ_ESC$JQ_MONEY$JQ_DATES"'

    [.[] | select(.paid_by == $pid)] as $paid |
    [.[] | select(any(.cricket_split_shares[]?; .player_id == $pid))] as $shared |
    ($paid | length) as $paidCount |
    ($paid | map(.amount | tostring | tonumber) | add // 0) as $paidTotal |
    ($shared | length) as $sharedCount |
    ($shared | map(.cricket_split_shares[] | select(.player_id == $pid) | .share_amount | tostring | tonumber) | add // 0) as $sharedTotal |

    # Net balance from splits alone
    ($paid | map(
      .amount as $total |
      ([.cricket_split_shares[]? | select(.player_id == $pid) | .share_amount | tostring | tonumber] | add // 0) as $myShareIfAny |
      ($total | tostring | tonumber) - $myShareIfAny
    ) | add // 0) as $owedToMe |

    ($shared | map(
      if .paid_by == $pid then 0
      else ([.cricket_split_shares[]? | select(.player_id == $pid) | .share_amount | tostring | tonumber] | add // 0)
      end
    ) | add // 0) as $iOwe |

    # Apply settlements (this-month-onward) involving pid
    ($settlements | map(
      if .to_player == $pid then -((.amount | tostring | tonumber))
      elif .from_player == $pid then ((.amount | tostring | tonumber))
      else 0 end
    ) | add // 0) as $settlementDelta |

    ($owedToMe - $iOwe + $settlementDelta) as $netBalance |

    # Hide if (a) no participation OR (b) settled (|balance| < 1¢)
    if ($paidCount + $sharedCount) == 0 or (($netBalance | fabs) < 0.01) then "" else
      ([.[] | select(.paid_by == $pid or any(.cricket_split_shares[]?; .player_id == $pid))]
        | unique_by(.id) | sort_by(.split_date) | reverse) as $mine |
      $mine[0] as $latest |
      (($nameMap[$latest.paid_by] // "Someone") | esc) as $payer |
      (if $latest.paid_by == $pid then "You paid" else "\($payer) paid" end) as $who |
      (($latest.description // $latest.category // "a split") | esc) as $what |
      (($mine | length) - 1) as $more |
      (if $netBalance < 0 then "You owe $\($netBalance | money) in splits"
       else "You&#39;re owed $\($netBalance | money) in splits" end) as $title |
      ("\($who) for \($what)"
        + (if $latest.split_date then " · " + ($latest.split_date | shortdate) else "" end)
        + (if $more > 0 then " · +\($more) more" else "" end)) as $sub |
      "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr>" +
      "<td width=\"36\" valign=\"middle\" style=\"padding-right:12px\"><img src=\"https://viberstoolkit.com/email/report-money.png\" width=\"36\" height=\"36\" alt=\"\" style=\"display:block;width:36px;height:36px;border:0\"></td>" +
      "<td valign=\"middle\"><div style=\"font-size:15px;line-height:20px;font-weight:600;color:#1d1d1f\">\($title)</div><div style=\"font-size:13px;line-height:18px;color:#6e6e73\">\($sub)</div></td>" +
      "</tr></table>"
    end
  '
}

# ── Per-recipient umpiring section ────────────────────────────────────────
# PRIVACY CONTRACT, same as build_splits_section: this renders ONLY the
# recipient's own duties. Team-wide numbers appear as AGGREGATES ONLY — never
# "still pending: Ravi, Akash", which would leak other players' standing to
# everyone on the roster. The only names in the output are the recipient's own.
#
# Hidden entirely when the recipient has nothing to act on and nothing to show,
# so the email doesn't carry a dead section for people with no involvement.
build_umpiring_section() {
  local PID="$1"
  echo "$DUTIES" | jq -r \
    --arg pid "$PID" \
    --arg today "$TODAY_PT" \
    --argjson target "$DUTY_TARGET" "$JQ_ESC$JQ_DATES"'
    # Only the recipient'"'"'s rows.
    (map(select(.assigned_player_id == $pid))) as $mine |
    ([$mine[] | select(.status == "completed")] | length) as $doneCount |
    ([$mine[] | select(.status == "claimed" and .match_date >= $today)]
      | sort_by(.match_date)) as $upcoming |
    # Team-wide, aggregate only.
    ([.[] | select(.status == "open" and .match_date >= $today)] | length) as $openSlots |

    if ($doneCount == 0 and ($upcoming | length) == 0 and $openSlots == 0) then "" else
      (if ($upcoming | length) > 0 then
        ($upcoming[0] | "Next: " + (((.team_a | sub("^MTCA ";"")) | esc) + " v " + ((.team_b | sub("^MTCA ";"")) | esc))
          + " · " + (.match_date | shortdate) + (if .match_time then ", " + (.match_time | esc) else "" end))
      # The nudge only fires when there is both a gap AND something to claim —
      # asking someone to sign up when nothing is open is just noise.
      elif $doneCount < $target and $openSlots > 0 then
        ($openSlots | tostring) + (if $openSlots == 1 then " duty still needs" else " duties still need" end)
          + " an umpire. Please help if you can."
      elif $doneCount >= $target then "Target reached. Thank you!"
      else "No open duties right now." end) as $sub |
      "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr>" +
      "<td width=\"36\" valign=\"middle\" style=\"padding-right:12px\"><img src=\"https://viberstoolkit.com/email/report-umpire.png\" width=\"36\" height=\"36\" alt=\"\" style=\"display:block;width:36px;height:36px;border:0\"></td>" +
      "<td valign=\"middle\"><div style=\"font-size:15px;line-height:20px;font-weight:600;color:#1d1d1f\">Umpiring: \($doneCount) of \($target) done</div><div style=\"font-size:13px;line-height:18px;color:#6e6e73\">\($sub)</div></td>" +
      "</tr></table>"
    end
  '
}

send_email() {
  local EMAIL="$1"
  local NAME="$2"
  local PID="$3"
  local FIRST=$(echo "$NAME" | awk '{print $1}')
  local SAFE_FIRST=$(escape_html "$FIRST")
  local SPLITS_SECTION=""
  local UMPIRING_SECTION=""
  if [ -n "$PID" ]; then
    SPLITS_SECTION=$(build_splits_section "$PID")
    # `local VAR=$(...)` masks the command's exit status, so a jq failure here
    # cannot trip `set -e` and kill the whole run. Same reason the splits
    # section above is safe.
    UMPIRING_SECTION=$(build_umpiring_section "$PID")
  fi
  # One "Just for you" card holds both personal rows; it is left out when
  # the recipient has neither open splits nor umpiring to show.
  local FOR_YOU=""
  if [ -n "$SPLITS_SECTION$UMPIRING_SECTION" ]; then
    local ROWS="$SPLITS_SECTION"
    if [ -n "$SPLITS_SECTION" ] && [ -n "$UMPIRING_SECTION" ]; then
      ROWS="$ROWS<div style='margin:14px 0;height:1px;background:#f0f0f2;font-size:1px;line-height:1px'>&nbsp;</div>"
    fi
    ROWS="$ROWS$UMPIRING_SECTION"
    local BTN_LABEL="See umpiring duties"
    local BTN_HREF="https://viberstoolkit.com/cricket/umpiring"
    if [ -n "$SPLITS_SECTION" ]; then
      BTN_LABEL="Settle up in the app"
      BTN_HREF="https://viberstoolkit.com/cricket/#splits"
    fi
    FOR_YOU="$CARD_OPEN$(card_title "Just for you" "Only you see this")<div style='padding-top:14px'>$ROWS</div>"
    FOR_YOU="$FOR_YOU<table role='presentation' width='100%' cellpadding='0' cellspacing='0' border='0' style='margin-top:18px'><tr><td align='center' style='background:#0071e3;border-radius:12px'><a href='$BTN_HREF' style='display:block;padding:12px 16px;color:#ffffff;font-size:15px;line-height:20px;font-weight:600;text-decoration:none'>$BTN_LABEL</a></td></tr></table>$CARD_CLOSE"
  fi
  # Bash parameter substitution (safe — no sed special char issues)
  local PERSONALIZED_HTML="${HTML//Hey team!/Hey $SAFE_FIRST!}"
  PERSONALIZED_HTML="${PERSONALIZED_HTML//<!--FOR_YOU-->/$FOR_YOU}"

  local PAYLOAD=$(jq -n \
    --arg to "$EMAIL" \
    --arg subject "$SUBJECT" \
    --arg html "$PERSONALIZED_HTML" \
    '{from: "Sunrisers Manteca <noreply@viberstoolkit.com>", to: [$to], subject: $subject, html: $html}')

  # Send with retry on rate limit (up to 2 retries)
  local SUCCESS=false
  for ATTEMPT in 1 2 3; do
    RESPONSE=$(curl -s -X POST "https://api.resend.com/emails" \
      -H "Authorization: Bearer $RESEND_API_KEY" \
      -H "Content-Type: application/json" \
      -d "$PAYLOAD")

    if echo "$RESPONSE" | jq -e '.id' > /dev/null 2>&1; then
      echo "  ✅ $NAME → $EMAIL"
      SENT_COUNT=$((SENT_COUNT + 1))
      SUCCESS=true
      break
    fi

    ERROR_MSG=$(echo "$RESPONSE" | jq -r '.message // "Unknown error"')
    if echo "$ERROR_MSG" | grep -qi "rate\|too many"; then
      echo "  ⏳ Rate limited, retry $ATTEMPT/3 for $NAME..."
      sleep 2
    else
      break
    fi
  done

  if [ "$SUCCESS" = false ]; then
    echo "  ❌ $NAME → $EMAIL — $ERROR_MSG"
    FAIL_COUNT=$((FAIL_COUNT + 1))
    FAILED_LIST="${FAILED_LIST}  - $NAME ($EMAIL): $ERROR_MSG\n"
  fi
}

RECIPIENT_INPUT="${RECIPIENT_INPUT:-*}"
if [ -z "$RECIPIENT_INPUT" ]; then
  RECIPIENT_INPUT="*"
fi

# Build recipient list (avoid subshell so counters persist).
# Format: email|name|player_id  — player_id powers the per-player splits section.
RECIPIENT_LIST=""
if [ "$RECIPIENT_INPUT" = "*" ]; then
  echo "Sending to ALL active players..."
  RECIPIENT_LIST=$(echo "$PLAYERS" | jq -r '.[] | select(.email != null and .email != "") | "\(.email)|\(.name)|\(.id)"')
else
  echo "Sending to: $RECIPIENT_INPUT"
  IFS=',' read -ra INPUT_EMAILS <<< "$RECIPIENT_INPUT"
  for IEMAIL in "${INPUT_EMAILS[@]}"; do
    IEMAIL=$(echo "$IEMAIL" | xargs)
    IINFO=$(echo "$PLAYERS" | jq -r --arg e "$IEMAIL" '[.[] | select(.email != null and (.email | ascii_downcase) == ($e | ascii_downcase))] | .[0] // {} | "\(.name // "there")|\(.id // "")"')
    printf -v RECIPIENT_LIST '%s%s|%s\n' "$RECIPIENT_LIST" "$IEMAIL" "$IINFO"
  done
  RECIPIENT_LIST=$(echo -e "$RECIPIENT_LIST")
fi

if [ -z "$RECIPIENT_LIST" ]; then
  echo "⚠️ No recipients with email addresses found. Skipping send."
else
  # Send emails (no subshell — counters work correctly).
  # NOTE: do NOT use PPID — it's a readonly bash builtin (parent process ID).
  while IFS='|' read -r PEMAIL PNAME PLAYER_ID; do
    [ -z "$PEMAIL" ] && continue
    send_email "$PEMAIL" "$PNAME" "$PLAYER_ID"
    sleep 0.3  # Rate limit: Resend allows 5 req/sec
  done <<< "$RECIPIENT_LIST"
fi

echo ""
echo "==============================="
echo "  DELIVERY SUMMARY"
echo "  ✅ Sent: $SENT_COUNT"
echo "  ❌ Failed: $FAIL_COUNT"
if [ -n "$FAILED_LIST" ]; then
  echo ""
  echo "  Failed recipients:"
  echo -e "$FAILED_LIST"
fi
echo "==============================="

echo "Done!"

