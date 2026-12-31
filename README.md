# League of Ordinary Gentlemen · Keeper Tracker

**Live site:** https://pyandrew.github.io/football-sleeper-tracker/

A live dashboard for The League of Ordinary Gentlemen, a 10-team, half-PPR keeper league on Sleeper. It shows standings, season stats, every roster with its future keeper costs, and all draft-pick trades. It updates itself: each visit reads the latest data straight from Sleeper, so there's no server, no database and nothing to run each week.

---

## How it works

- **Data source:** [Sleeper's public API](https://docs.sleeper.com/). It's free, read-only, needs no login or key, and can be called straight from the browser. Nobody can change anything in the league through it.
- **What it loads on each visit:** the league settings, managers, rosters, draft results, traded picks, every week's transactions, and each scored week's matchups.
- **Player list:** Sleeper's full NFL player list is about 5 MB, so a trimmed copy (name, position, NFL team, injury status) is saved in the browser for 1 hour.
- **Hosting:** GitHub Pages serves the static files from `main`. A push goes live in about a minute.
- **Cache busting:** the stylesheet and two script tags in `index.html` and in `draft/index.html` end in `?v=N`. Bump the number in all six places on any change to `styles.css`, `app.js` or `config.js` so every browser loads the new version instead of an old saved one. The same number shows at the end of the page footer as "Site vN", so you can confirm a refresh picked up the latest version.

---

## The page

Dark mode only, styled to match Sleeper.

### Header and top bar
- The title, plus a status line showing when the data was last loaded from Sleeper.
- **Pinned top bar:** stays at the top while scrolling.
  - Pills for each manager, in standings order, that jump to that team's roster.
  - After a divider: plain links to **Keeper rules**, **Full league rules** (`rules.html`) and **League history** (the league's separate history site, built from its ESPN years).
- A floating **↑ Back to top** button appears after scrolling down.

### Score ticker
A strip of this week's matchups just under the top bar, above the lineup alerts. It runs through the regular season and playoffs. (Sleeper marks the league "post_season" during the playoffs; the ticker and lineup alerts run for both.)
- **Upcoming:** every game shows 0.0–0.0 until the week's first NFL game kicks off, and the header shows the day of that first game (e.g. "Week 15 · First game Thu"). Sleeper gives dates, not kickoff times.
- **Columns:** each card has Score (white header, leader in green), then a divider, then Left (starters still to play) and Proj (projected final), both in grey. Before kickoff, Left is dropped (everyone's still to play) and only Proj shows. Once both sides are done the card shows the score only; the Score header stays so every card is the same height.
- **Projected final:** matches the Sleeper app. It's Sleeper's own player projections (`api.sleeper.com/projections`) scored with the league's scoring settings: actual points for players whose game is over, the higher of actual and projection while their game is on, and the projection before kickoff.
- **Live:** actual scores from Sleeper. Each card shows the leader and margin, then "Final" once both sides are done.
- **Order:** before kickoff, highest combined season points for first ("Marquee matchups first"). Once games start, games still in progress come first, then finished ones, closest margin first within each group ("Nail-biters first").
- **Updates:** new scores on each page reload. There's no auto-refresh.

### Lineup alerts
A red banner just above the standings. It scrolls with the page and isn't pinned. It calls out starting-lineup problems that can still be fixed in the current regular-season week:
- an empty starting slot
- a starter on a bye
- a starter listed as Out, Doubtful, on IR, on PUP or suspended

A starter only counts while his game hasn't kicked off. Problems found after kickoff aren't shown, and neither are open roster spots. The banner hides when nothing needs fixing. Injury statuses come from Sleeper's player list, which each browser refreshes hourly, and bye weeks and kickoff status come from Sleeper's NFL schedule.

### Draft preview page (`/draft/`)
Once the regular season is over, a blue **"{next season} draft preview"** banner sits above the team sections and links to `draft/`, the draft preview's own page (no standings, just a back link). `draft/index.html` is a copy of the main page's shell that sets `DRAFT_PAGE` and loads the shared `styles.css`, `config.js` and `app.js` from the folder above. The old `?draft` link still works.
- **Board:** a linear draft board, one column per team and one row per round (`rounds` in `config.js`). Until the real order is set it uses the reverse of the final standings, with picks 1-6 tagged "lottery" and 7-10 "playoffs". A traded-away pick shows "→ traded to new owner" at the top of the box. The box is only striped when the team has no pick at all in that round; if it got another pick back, the box stays green (or gold with keeper options). Each column only shows that team's own players. Extra picks a team got from another team in that round show as extra green "Draft pick · 4.06 · from Jason" cards in the team's own slot.
- **Draft picks:** picks with no keeper option are green and say "Draft pick".
- **Keeper options:** every player who can be kept is placed on his team's pick in the round his first keep would cost (next season's column in the team tables), with his position in the site's position colours. Nothing is bumped: if several players cost the same round they all show in that slot with an orange border (a clash: only one can be kept there). Undrafted pickups all cost an 8th, so the 8th round is deliberately huge. Players whose round was traded away show in red in their team's own slot for that round (now owned by someone else).
- **Desktop:** the page uses the full window width with equal columns so all 10 teams fit. Every round shows at once (the page scrolls, not the board), and the team header row sticks to the top of the window. Hovering a pick tints that team's whole column and lights up its header and round label.
- **Team view:** the same name buttons as the tracker run across the top (plus "Full board"); clicking a name replaces the board with that team's draft, round by round: a summary (picks, picks with keeper options, draft picks, clashes, rounds with no pick in red), each pick's number, every keeper option with position, NFL team and why it costs that round ("drafted 3rd · via trade", "undrafted pickup"), clash notes, picks traded in ("from X") and out ("own pick traded to X"). This is the easiest view on a phone. "Full board" brings the board back. The chosen team goes in the link (`draft/#andrew-r`, the manager name in lower case with dashes, the same anchors the main tracker uses for each team section: `#andrew-r`; old `#team-<roster id>` links still work), so a team's view can be shared or bookmarked.
- **Rounds note:** under the "Projected" note, a second card says the draft runs `rounds` rounds and that a team with fewer picks (after trades) fills its roster from free agency after the draft.
- **Phones:** a note asks for a desktop browser for the full board.

### Champion and last-place banners
Once Sleeper records the championship result, a gold banner appears under the team links, above everything else: "{season} League Champion", the winner's name and team name, the final opponent and score, and their regular-season record and seed. It stays up through the off-season until the league ID is switched to the next season.

Once the toilet-bowl final is played, a smaller brown 💩 banner sits under it: "{season} Toilet Bowl · Last place", the last-place manager's name (no team name), who beat them and the score, and their regular-season record. Last place is worked out from the scores (the lower score in the week-17 game between the two week-16 losers), so it doesn't rely on how Sleeper labels winners in the losers bracket.

### Playoffs
- **Live games:** this week's bracket cards show the live score with the leader in green (players left and projections are in the ticker) until Sleeper finalises the week; then the final score.
- **Winners:** once a game is final, the winner gets a small green **W** tag after their name (on both the bracket cards and the ticker) and the loser is dimmed. The championship winner also gets 🏆.
Appears automatically from the first playoff week (week 16), between the lineup alerts and the standings, and stays up after the final. Add `?playoffs` to the address to preview it early.
- **Bracket:** the 4-team winners bracket from Sleeper, with the semifinals in week 16 and the Championship 🏆 plus the 3rd-place game in week 17. During a week the matchups show without scores; each final score appears once that week is over. Live scoring stays in Sleeper.
- **Show toilet bowl / consolation:** a checkbox reveals Sleeper's losers bracket (seeds 7–10). It's hidden by default; the checkbox shows it. With `toiletBowl: true` in `config.js` (this league), it's labelled as a toilet bowl: week 16 "Toilet bowl 1/2", then week 17 "7th place" (the week-16 winners) and "Last place 💩" (the week-16 losers). Which week-17 game is which, and who won each game, is worked out from the scores, since Sleeper's losers-bracket "w" can mean "advances". Set `toiletBowl: false` for a regular consolation bracket.
- **Limbo bowl:** teams in neither bracket (5th and 6th with the current settings) get their own "Limbo bowl" heading above the toilet bowl, with a slim dashed strip: seed, name, and "no games weeks 16–17". Hovering (or tapping) the names in the strip pops up a small image, set by `limboImage` in `config.js` (currently `limbo.png`). To change it, upload a new image to the repo, point `limboImage` at its file name, and bump `?v=`.
- **2027 draft order:** slots 1–6 show "Lottery", and 7–10 fill in with names as results come in (3rd place, 4th place, runner-up, champion).
- **Lineup alerts:** during the playoffs they only cover teams with a bracket game that week, and they switch off after the final.

### Standings
Five views, switched with the **Table / Points / Schedule / By week / Results** buttons.

**Table:** one row per team, ranked by record, then points for. A dashed line under 4th place marks the playoff cut.

- **Playoff marks:** shown before the manager's name and updated each week: **\*** clinched the top seed, **X** clinched a playoff spot, **E** eliminated. A tie in wins counts as a threat, since points for decides it and can still change, so a mark only appears once it's certain. Once the regular season ends, the final order settles every mark: \* for 1st, X for the other playoff teams, E for everyone else. A legend sits under the table.

| Column | What it shows |
|---|---|
| # / Manager / Team | Rank, manager's first name (links to their roster), and Sleeper team name |
| Record | Wins-losses (-ties) |
| M/E # | Baseball-style **magic number** (green) for teams in a playoff spot: your wins plus losses by the first team out until you clinch. **Elimination number** (orange) for teams outside: your losses plus wins by the last team in until you're out. Shown all regular season. Hides once the regular season ends |
| Diff | Points for minus points against. Green if positive, red if negative |
| Luck | Actual wins minus expected wins. Green if lucky, red if unlucky |

- **Expected wins:** each week, a team's score is compared with every other team's score that week. Beating 7 of 9 is worth 0.78 of a win, and ties count half. Expected wins are those weekly shares added up.
- **Best possible lineup:** for each week, the highest-scoring rostered players are fitted to the league's starting slots (QB, 2 RB, 3 WR, TE, K, DEF). Flex slots are supported if the league adds them.
- **Team-name nudge:** managers who never set a Sleeper team name (it falls back to their username) get a dotted underline. Hovering or tapping shows 😴 and the tooltip "Booo, set a team name". It disappears on its own once they set one.
- **Footnotes:** the calculated columns (M/E #, Luck) have small superscript numbers that match a numbered list of explanations under the table, below the key for the playoff marks. To change the season-long setting for M/E #, edit `showME` in `app.js`.

**Points:** the same order as the table, with the scoring columns.

| Column | What it shows |
|---|---|
| # / Manager / Record | As in the table |
| Points for | Season points for, with rank (1st in green) |
| Behind | Points for behind the team directly above when they have the same record, since points for breaks ties. The top team of each tied group shows a green **▲ lead**. Blank for teams not tied with anyone |
| Avg (low–high) | Average points per game, with the season's lowest and highest scores in small text |
| Bench pts | Total points scored by players on the bench, with rank (1st = most, in orange) |
| Pts left on bench | Points the best possible lineup would have added each week, with rank (1st = fewest, the best lineup calls, in orange) |

- **Compare:** clicking or tapping a team's row highlights it, changes the Behind header to "vs Name", and shows every other team's points-for difference from that team (green = more, red = fewer). Clicking the same team again goes back. Manager names on this tab aren't links, so the click compares instead of jumping to the roster.

Footnotes under it explain Behind, Bench pts and Pts left on bench. On a phone all columns show and the table scrolls sideways with # and Manager pinned.

**By week:** a bump chart of every team's standings position after each regular-season week.
- One coloured line per team, with the dashed playoff line. Each team's current record is shown next to its name on the right.
- Hovering (or tapping on a phone) a line highlights it, fades the others, and labels each earlier week's dot with that team's record at the time. The labels only exist while the line is selected, so the chart stays clean otherwise.

**Results:** a grid with one row per team and one column per week. Each square is a W or L, shaded darker for close games and brighter for blowouts (full colour at a 60+ point margin). Hovering or tapping a square shows the opponent and margin in the line under the grid, e.g. "Andrew R, week 1: beat Richard by 9.0", and the hover tooltip shows the score, e.g. "Andrew R 154.6 – 145.6 Richard". Each row ends with the team's record.

**Schedule:** remaining regular-season schedule difficulty.
- **All teams:** each team's remaining opponents' average points per game, as **Opp Season Avg** and **Opp 4 Week Avg** (their last 4 games). Each column is tagged Hard (3 toughest), Avg or Easy (3 easiest). Teams are in standings order, with the # column and the dashed playoff line. Each team's next 5 opponents are listed (+N more). 🔥 marks a manager or opponent scoring 10+ points above their season average over the last 4 weeks, and 🥶 marks 10+ below.
- **One team:** pick a team to see its season: results and scores for played weeks, then remaining opponents with their record and averages. A **Remaining games only** checkbox hides the played weeks.
- **Early season:** the averages, tags and 🔥/🥶 only appear once 4 weeks have been played. Before then, the tab just lists each team's next opponents.

### Recent moves
Every trade, waiver claim and free-agent pickup this season, grouped by week with the newest first. Each move shows who got which players and picks and who was dropped.
- **Default view:** the current and previous week. A **Show full season** checkbox reveals every week.
- **Week dividers:** a green divider marks each week. Each finished week has a summary line: total moves, the count of each type, the busiest manager, and the biggest waiver bid.

### Team sections
One section per team, with the manager, team name, record and Sleeper username, plus draft badges:
- **This season's draft slot** (solid grey), e.g. "2026 draft: pick 7". It's read from the league's newest completed Sleeper draft and stays up until the next draft. In a snake draft it's the 1st-round position.
- **Next season's position** (dashed), once it's known: "lottery (picks 1–6)" once a team is eliminated, "picks 7–10, set by the playoffs" once it clinches, and the exact pick once the final is played (teal), e.g. "pick 10 · Champion 👑". The years in the examples below are from the 2026 season; all of them roll forward each season.

**Roster table:** every rostered player, defenses included.

| Column | What it shows |
|---|---|
| Player | Name, NFL team in small grey text (e.g. DAL), and an IR tag if on injured reserve |
| Pos | Position as coloured text matching Sleeper's Matchup page: QB `#fc2b6d`, RB `#20ceb8`, WR `#59a7ff`, TE `#feae58`, K `#c96cff`, DEF `#bf5f40` |
| How acquired | Drafted, Trade, Waiver (drafted) or Waiver (undrafted) |
| Drafted | Original draft round with the draft year in small text (e.g. 3rd 2026), or "Undrafted" with the pickup season |
| Next 4 seasons | Keeper cost each year: the round, with the keep number in small text (e.g. 9th 1st, 6th 2nd). "—" means the player can't be kept that year |

- **Position summary:** under the roster, a count of each position (QB 4, RB 4, WR 7…) and the total roster size.
- **Draft pick trades:** for each round in the next two drafts where a team has traded picks, it shows how many picks the team holds in that round. Details say who each pick was traded to and which trade it was part of, or where an extra pick came from. Teams with no pick trades see "One pick in every round".

### Keeper rules section
A summary of the keeper rules from `config.js`, plus a link to the full rules page.

### Phone layout (screens under 640px)
- The top bar is one row you swipe sideways, instead of several pinned rows.
- The Standings view buttons get their own full-width row under the title, with the Schedule team picker on the line below, so nothing runs past the screen edge.
- In the standings, the # and Manager columns stay in place while swiping. The Team column is hidden.
- In rosters, the player name column stays in place while swiping through the keeper years.
- The small keep numbers and draft years are hidden.
- On touch screens, tapping does what hovering does: pin a chart line, show a results-grid square's details, or show the 😴.

---

## Keeper cost logic

Based on the league's written rules and the commissioner's clarifications (see `rules.html`):

- **Cost per keep:** a keeper costs a pick earlier than the player's original draft round, and the steps add up with each keep. The 1st keep is 1 round earlier, the 2nd is 4 in total (1 + 3), the 3rd is 9 (+5), and the 4th is 16 (+7). A player can be kept at most 4 times.
- **Undrafted pickups:** the first keep costs an 8th, then moves up the same way.
- **Dropped players:** a drafted player who was dropped and picked up again keeps his original draft-round cost.
- **Traded players:** keeper costs move with the player in a trade.
- **What the table doesn't do:** it shows the base cost only. Collisions (two keepers needing the same round) and traded-away picks can push a keeper to an earlier round, which the page notes.

The offsets, the undrafted round and the seasons shown are all in `config.js`.

---

## Files

| File | Purpose |
|---|---|
| `index.html` | Page layout and all styles (including the phone layout) |
| `app.js` | Loads Sleeper data, works out every stat and keeper cost, and draws the page |
| `config.js` | League ID, manager names, keeper rule numbers, seasons shown, and the rules summary text. Edit this to change names or rules |
| `rules.html` | The full league rules, plus commissioner clarifications |
| `favicon.svg` | Football tab icon |

## Working on the site

- **Preview first:** design or layout changes are previewed and approved before going live. Small requested fixes and text tweaks go straight out.
- **`preview` branch:** a scratch branch for testing a change against live league data before it goes to `main`. It's overwritten each time and is never merged.
- **Deploying:** push to `main`, and GitHub Pages publishes it in about a minute. Remember to bump `?v=` when `app.js` or `config.js` changes.

---

## New season checklist

Do these each year, once the commissioner renews the league on Sleeper for the new season.

### Every season
- [ ] **New league ID:** copy it from the new league's Sleeper URL into `leagueId` in `config.js`. Sleeper links each new league back to the previous one (`previous_league_id`), but not forwards, so the site keeps showing last season's league until this is changed.
- [ ] **Seasons shown:** move `keeperSeasons` (the next 4 seasons) and `pickSeasons` (the next 2 drafts) in `config.js` forward one year. This step goes away once the one-time setup below works them out from the league's season.
- [ ] **Check by hand:** compare a few keeper costs (a player on his 2nd+ keep, a new draft pick and an undrafted pickup) against the league rules before telling the league.
- [ ] **Bump the cache version:** raise the `?v=` number on the two script tags in `index.html`. Changing the league ID edits `config.js`, so without a bump some browsers would keep showing last season.

### One-time setup (before the first season with returning keepers)
Build these once so they work for every season after:

- [ ] **Keeper history across seasons:** walk the chain of `previous_league_id` links back through every past season. Count each player's keeps from the picks marked as keepers in each season's draft, and set `priorKeeps` on each roster row in `app.js`. Until this is done, a player on a repeat keep shows and is costed as a 1st keep, which makes it too cheap.
- [ ] **Original acquisition year:** use the season a player was first drafted, or first picked up if undrafted, found across all past seasons. This keeps the year in the Drafted column and the keeper cost tied to his original round and year, not the current season.
- [ ] **Automatic seasons:** work out `keeperSeasons` and `pickSeasons` from the league's current season instead of hard-coding them.
- [ ] **Max-keeps limit:** once a player has used all 4 keeps (counted across seasons), show "—" for every future year.
- [ ] **Speed check:** history loads add a few requests per past season. If the page gets slow after many seasons, save past seasons' keeper history in the browser, like the player list, since it never changes.
