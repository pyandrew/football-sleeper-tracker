(() => {
  "use strict";
  const C = window.TRACKER_CONFIG;
  const API = "https://api.sleeper.app/v1";
  const app = document.getElementById("app");
  const statusEl = document.getElementById("status");
  // ?draft shows next season's draft board on its own page instead of the tracker.
  // The draft preview lives at /draft/ (draft/index.html sets DRAFT_PAGE); the old ?draft link still works too.
  const DRAFT_PAGE = !!window.DRAFT_PAGE || /[?&]draft\b/.test(location.search);
  const HOME = window.DRAFT_PAGE ? "../" : "./";
  // Site version = the ?v= cache-bust number on this script tag, shown in the footer so a refresh is easy to confirm.
  const siteVersion = ((document.currentScript && /[?&]v=(\d+)/.exec(document.currentScript.src)) || [])[1];
  const footerEl = document.querySelector("footer");
  if (siteVersion && footerEl) footerEl.insertAdjacentHTML("beforeend", ` <span class="ver">· Site v${siteVersion}</span>`);

  const getJSON = async (url) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${r.status} loading ${url}`);
    return r.json();
  };
  // Link-friendly name for a manager ("Andrew R" -> "andrew-r"), used for #anchors on both pages.
  const slug = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ordinal = (n) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

  // Player list is ~5 MB; keep a trimmed copy in the browser for an hour (injury statuses change daily).
  async function loadPlayers() {
    const KEY = "kt_players_v2";
    try {
      const cached = JSON.parse(localStorage.getItem(KEY) || "null");
      if (cached && Date.now() - cached.t < 3600 * 1000) return cached.p;
    } catch (e) { /* ignore */ }
    const all = await getJSON(`${API}/players/nfl`);
    const p = {};
    for (const [id, x] of Object.entries(all)) {
      if (!["QB", "RB", "WR", "TE", "K", "DEF"].includes(x.position)) continue;
      p[id] = [x.full_name || `${x.first_name || ""} ${x.last_name || ""}`.trim() || id, x.position, x.team || "", x.last_name || x.full_name || id, x.injury_status || ""];
    }
    try { localStorage.setItem(KEY, JSON.stringify({ t: Date.now(), p })); } catch (e) { /* storage full: fine */ }
    return p;
  }

  async function load() {
    const L = C.leagueId;
    statusEl.textContent = "Loading league from Sleeper…";
    const [league, users, rosters, drafts, traded, state, players] = await Promise.all([
      getJSON(`${API}/league/${L}`), getJSON(`${API}/league/${L}/users`), getJSON(`${API}/league/${L}/rosters`),
      getJSON(`${API}/league/${L}/drafts`), getJSON(`${API}/league/${L}/traded_picks`), getJSON(`${API}/state/nfl`), loadPlayers()
    ]);
    const draft = drafts.sort((a, b) => Number(a.season) - Number(b.season))[0];
    const picks = draft ? await getJSON(`${API}/draft/${draft.draft_id}/picks`) : [];
    // Always read every week so the full trade history is there, in season or out.
    const weeks = await Promise.all(Array.from({ length: 19 }, (_, w) => getJSON(`${API}/league/${L}/transactions/${w}`).catch(() => [])));
    const tx = weeks.flat().filter((t) => t.status === "complete").sort((a, b) => a.status_updated - b.status_updated || (a.leg || 0) - (b.leg || 0));
    // Scored regular-season weeks, for the standings-by-week chart and season stats.
    const ls = league.settings || {};
    const lastWeek = Math.min(ls.last_scored_leg || 0, (ls.playoff_week_start || 99) - 1);
    const matchups = await Promise.all(Array.from({ length: lastWeek }, (_, i) => getJSON(`${API}/league/${L}/matchups/${i + 1}`).catch(() => [])));
    // Remaining regular-season weeks: only the pairings are used (for the Schedule tab).
    const regLast = (ls.playoff_week_start || 99) - 1;
    const upcoming = regLast < 30 ? await Promise.all(Array.from({ length: Math.max(0, regLast - lastWeek) }, (_, i) => getJSON(`${API}/league/${L}/matchups/${lastWeek + i + 1}`).catch(() => []))) : [];
    // NFL schedule for this week: who's on a bye and which games haven't kicked off yet.
    const schedule = await getJSON(`https://api.sleeper.com/schedule/nfl/regular/${league.season}`).catch(() => null);
    // Playoffs: the winners bracket and the playoff weeks' matchups (for final scores).
    const pStart = ls.playoff_week_start || 0;
    const forcePlayoffs = /[?&]playoffs\b/.test(location.search);
    const inPlayoffs = pStart && ((state && (state.display_week || state.week) >= pStart) || league.status === "complete" || forcePlayoffs);
    const bracket = inPlayoffs ? await getJSON(`${API}/league/${L}/winners_bracket`).catch(() => null) : null;
    const consolation = inPlayoffs ? await getJSON(`${API}/league/${L}/losers_bracket`).catch(() => null) : null;
    const pWeeks = bracket ? Math.max(1, ...bracket.map((b) => b.r || 1)) : 0;
    const playoffMatchups = bracket ? await Promise.all(Array.from({ length: pWeeks }, (_, i) => getJSON(`${API}/league/${L}/matchups/${pStart + i}`).catch(() => []))) : [];
    // This season's draft order (newest completed draft), shown in each team header until the next draft.
    const doneDrafts = drafts.filter((x) => x.status === "complete" && x.draft_order).sort((a, b) => Number(b.season) - Number(a.season));
    const curDraft = doneDrafts[0] ? { season: doneDrafts[0].season, order: doneDrafts[0].draft_order } : null;
    // Score ticker: this week's matchups plus Sleeper's player projections (for each team's projected final).
    let tickerWeek = null, tickerMatchups = null, tickerProj = null;
    const lastFantasyWeek = (ls.playoff_week_start || 99) - 1 + (bracket ? pWeeks : 2);
    if (state && state.week && (league.status === "in_season" || league.status === "post_season") && (state.display_week || state.week) <= lastFantasyWeek) {
      // Follow the week Sleeper's app shows (display_week), which only rolls over once the previous week is wrapped up.
      tickerWeek = state.display_week || state.week;
      tickerMatchups = await getJSON(`${API}/league/${L}/matchups/${tickerWeek}`).catch(() => null);
      // Sleeper's projections, scored with this league's settings (same numbers as the Sleeper app).
      const pos = ["QB", "RB", "WR", "TE", "K", "DEF"].map((p) => `position[]=${p}`).join("&");
      const raw = await getJSON(`https://api.sleeper.com/projections/nfl/${league.season}/${tickerWeek}?season_type=regular&${pos}`).catch(() => null);
      if (raw) {
        const sc = league.scoring_settings || {};
        tickerProj = {};
        for (const r of raw) { let p = 0; for (const k in r.stats || {}) if (sc[k]) p += r.stats[k] * sc[k]; tickerProj[r.player_id] = p; }
      }
    }
    return { league, users, rosters, picks, traded, tx, players, matchups, upcoming, state, schedule, curDraft, tickerWeek, tickerMatchups, tickerProj, bracket, consolation, playoffMatchups, forcePlayoffs, draftYear: draft ? draft.season : "" };
  }

  function build(d) {
    const userById = Object.fromEntries(d.users.map((u) => [u.user_id, u]));
    const teamName = (r) => { const u = userById[r.owner_id] || {}; return (u.metadata && u.metadata.team_name) || u.display_name || `Team ${r.roster_id}`; };
    const person = (r) => { const u = userById[r.owner_id] || {}; return C.names[u.display_name] || u.display_name || `Team ${r.roster_id}`; };
    const rid2person = Object.fromEntries(d.rosters.map((r) => [r.roster_id, person(r)]));
    const draftPick = Object.fromEntries(d.picks.map((p) => [p.player_id, p]));
    const P = (id) => d.players[id] || [id, "?", "", id];
    const shortName = (id) => { const p = P(id); return p[1] === "DEF" ? `${p[2] || p[0]} D` : p[3]; };
    const tradeLabel = (t) => { const ps = Object.keys(t.adds || {}).map(shortName); return ps.length ? `${ps.join(" + ")} trade` : "pick swap"; };

    const keepCost = (rd, i) => {
      const off = C.keepOffsets[i];
      if (rd === "FA") { const c = C.undraftedKeeperRound - (off - 1); return c >= 1 ? c : null; }
      const c = rd - off; return c >= 1 ? c : null;
    };

    const teams = d.rosters.map((r) => {
      const rows = [];
      for (const id of r.players || []) {
        const p = P(id);
        const adds = d.tx.filter((t) => t.adds && t.adds[id] === r.roster_id);
        const last = adds[adds.length - 1];
        const dp = draftPick[id];
        let how;
        if (last) how = last.type === "trade" ? "Trade" : (dp ? "Waiver (drafted)" : "Waiver (undrafted)");
        else how = dp && dp.picked_by === r.owner_id ? "Drafted" : (dp ? "Waiver (drafted)" : "Waiver (undrafted)");
        const ir = (r.reserve || []).includes(id);
        const rd = dp ? dp.round : "FA";
        rows.push({ name: p[0], pos: p[1], team: p[2], how, ir, rd, costs: C.keeperSeasons.map((_, i) => keepCost(rd, i)) });
      }
      rows.sort((a, b) => (a.rd === "FA" ? 99 : a.rd) - (b.rd === "FA" ? 99 : b.rd) || a.name.localeCompare(b.name));

      const pickRows = [];
      for (const season of C.pickSeasons) {
        const tp = d.traded.filter((p) => p.season === season);
        for (let rd = 1; rd <= C.rounds; rd++) {
          const own = tp.find((p) => p.round === rd && p.roster_id === r.roster_id);
          const ownKept = !own || own.owner_id === r.roster_id;
          const extras = tp.filter((p) => p.round === rd && p.owner_id === r.roster_id && p.roster_id !== r.roster_id);
          if (ownKept && !extras.length) continue;
          const movesOf = (orig) => d.tx.filter((x) => x.type === "trade" && (x.draft_picks || []).some((p) => p.season === season && p.round === rd && p.roster_id === orig));
          const parts = [];
          if (!ownKept) {
            const first = movesOf(r.roster_id).find((x) => x.draft_picks.some((p) => p.season === season && p.round === rd && p.roster_id === r.roster_id && p.previous_owner_id === r.roster_id));
            const fp = first && first.draft_picks.find((p) => p.season === season && p.round === rd && p.roster_id === r.roster_id);
            let s = `Own pick traded to ${rid2person[fp ? fp.owner_id : own.owner_id]}${first ? ` (${tradeLabel(first)})` : ""}`;
            if (fp && fp.owner_id !== own.owner_id) s += `, now with ${rid2person[own.owner_id]}`;
            parts.push(s);
          }
          for (const e of extras) {
            const via = movesOf(e.roster_id).filter((x) => x.draft_picks.some((p) => p.season === season && p.round === rd && p.roster_id === e.roster_id && p.owner_id === r.roster_id)).pop();
            const vp = via && via.draft_picks.find((p) => p.season === season && p.round === rd && p.roster_id === e.roster_id && p.owner_id === r.roster_id);
            const from = vp ? rid2person[vp.previous_owner_id] : rid2person[e.roster_id];
            parts.push(`Extra from ${from}${from !== rid2person[e.roster_id] ? ` (originally ${rid2person[e.roster_id]}'s)` : ""}${via ? ` (${tradeLabel(via)})` : ""}`);
          }
          pickRows.push({ season, rd, n: (ownKept ? 1 : 0) + extras.length, detail: parts.join("; ") });
        }
      }
      const s = r.settings || {};
      return {
        id: r.roster_id, owner: r.owner_id, person: person(r), team: teamName(r), noName: !(((userById[r.owner_id] || {}).metadata || {}).team_name), user: (userById[r.owner_id] || {}).display_name || "",
        w: s.wins || 0, l: s.losses || 0, t: s.ties || 0, pf: (s.fpts || 0) + (s.fpts_decimal || 0) / 100,
        rows, pickRows
      };
    });
    const recordSort = (a, b) => (b.w + b.t / 2) - (a.w + a.t / 2) || b.pf - a.pf;
    teams.sort(recordSort);

    // Week-by-week: running record for the rank chart, plus PA / high / low.
    const run = Object.fromEntries(teams.map((t) => [t.id, { id: t.id, w: 0, t: 0, pf: 0 }]));
    const stat = Object.fromEntries(teams.map((t) => [t.id, { pa: 0, hi: null, lo: null, g: 0, expW: 0, bench: 0, left: 0, ranks: [], results: [] }]));
    // Best possible lineup for a week, from the league's starting slots.
    const SLOT_OK = { QB: ["QB"], RB: ["RB"], WR: ["WR"], TE: ["TE"], K: ["K"], DEF: ["DEF"], FLEX: ["RB", "WR", "TE"], WRRB_FLEX: ["RB", "WR"], REC_FLEX: ["WR", "TE"], SUPER_FLEX: ["QB", "RB", "WR", "TE"] };
    const startSlots = (d.league.roster_positions || []).filter((x) => SLOT_OK[x]).sort((a, b) => SLOT_OK[a].length - SLOT_OK[b].length);
    const bestLineup = (m) => {
      const pts = m.players_points || {};
      const pool = (m.players || []).map((id) => [P(id)[1], pts[id] || 0]);
      let total = 0;
      for (const slot of startSlots) {
        let bi = -1;
        pool.forEach(([pos, p], i) => { if (SLOT_OK[slot].includes(pos) && (bi < 0 || p > pool[bi][1])) bi = i; });
        if (bi >= 0) { total += pool[bi][1]; pool.splice(bi, 1); }
      }
      return total;
    };
    for (const [wi, week] of d.matchups.entries()) {
      const games = {};
      for (const m of week) if (m.matchup_id != null) (games[m.matchup_id] = games[m.matchup_id] || []).push(m);
      for (const [a, b] of Object.values(games)) {
        if (!a || !b || !run[a.roster_id] || !run[b.roster_id]) continue;
        for (const [x, y] of [[a, b], [b, a]]) {
          const pts = x.points || 0, opp = y.points || 0, st = stat[x.roster_id], r = run[x.roster_id];
          r.pf += pts; st.pa += opp; st.g += 1;
          st.hi = st.hi == null ? pts : Math.max(st.hi, pts);
          st.lo = st.lo == null ? pts : Math.min(st.lo, pts);
          if (pts > opp) r.w += 1; else if (pts === opp) r.t += 1;
          st.results[wi] = { d: pts - opp, opp: rid2person[y.roster_id], pts, oppPts: opp };
        }
      }
      for (const x of week) {
        const st = stat[x.roster_id];
        if (!st) continue;
        const starters = new Set(x.starters || []), pts = x.players_points || {};
        st.bench += (x.players || []).filter((id) => !starters.has(id)).reduce((n, id) => n + (pts[id] || 0), 0);
        st.left += Math.max(0, bestLineup(x) - (x.points || 0));
      }
      // Expected wins: share of the other teams your score beat that week (ties count half).
      const scored = week.filter((x) => stat[x.roster_id]);
      for (const x of scored) {
        const others = scored.filter((o) => o !== x);
        if (!others.length) continue;
        const beat = others.reduce((n, o) => n + ((x.points || 0) > (o.points || 0) ? 1 : (x.points || 0) === (o.points || 0) ? 0.5 : 0), 0);
        stat[x.roster_id].expW += beat / others.length;
      }
      Object.values(run).sort(recordSort).forEach((r, i) => stat[r.id].ranks.push(i + 1));
    }
    teams.forEach((t) => Object.assign(t, stat[t.id]));

    const recent = d.tx.filter((t) => ["trade", "waiver", "free_agent"].includes(t.type)).reverse().map((t) => {
      const when = new Date(t.status_updated).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      const lines = [];
      const byRoster = {};
      for (const [id, rid] of Object.entries(t.adds || {})) (byRoster[rid] = byRoster[rid] || { add: [], drop: [], pick: [] }).add.push(P(id)[0]);
      for (const [id, rid] of Object.entries(t.drops || {})) (byRoster[rid] = byRoster[rid] || { add: [], drop: [], pick: [] }).drop.push(P(id)[0]);
      for (const p of t.draft_picks || []) (byRoster[p.owner_id] = byRoster[p.owner_id] || { add: [], drop: [], pick: [] }).pick.push(`${p.season} ${ordinal(p.round)}${p.roster_id !== p.owner_id ? ` (${rid2person[p.roster_id]}'s)` : ""}`);
      for (const [rid, v] of Object.entries(byRoster)) {
        const bits = [];
        if (v.add.length || v.pick.length) bits.push(`gets ${[...v.add, ...v.pick].join(", ")}`);
        if (t.type !== "trade" && v.drop.length) bits.push(`drops ${v.drop.join(", ")}`);
        if (bits.length) lines.push(`<b>${esc(rid2person[rid])}</b> ${esc(bits.join("; "))}`);
      }
      const kind = t.type === "trade" ? "Trade" : t.type === "waiver" ? "Waiver" : "Free agent";
      return { when, kind, lines, week: t.leg };
    }).sort((a, b) => (b.week || 0) - (a.week || 0)); // one block per week; stable sort keeps newest first inside each week

    const playoffTeams = (d.league.settings && d.league.settings.playoff_teams) || 4;
    // Clinch / elimination marks. A tie in wins counts as a threat (points for decides it and can still change),
    // so a team is only marked once it's certain.
    const ls = d.league.settings || {};
    const regWeeks = (ls.playoff_week_start || 99) - 1;
    const left = Math.max(0, Math.min(regWeeks, 18) - d.matchups.length);
    teams.forEach((t) => { t.curW = t.w + t.t / 2; t.maxW = t.curW + left; });
    teams.forEach((t, i) => {
      // Regular season over: the final order (record, then points for) settles every mark.
      if (left === 0) { t.mark = i === 0 ? "*" : i < playoffTeams ? "X" : "E"; return; }
      const others = teams.filter((o) => o !== t);
      const canCatch = others.filter((o) => o.maxW >= t.curW).length;
      const surelyAhead = others.filter((o) => o.curW > t.maxW).length;
      t.mark = canCatch === 0 ? "*" : canCatch < playoffTeams ? "X" : surelyAhead >= playoffTeams ? "E" : "";
    });
    // Baseball-style magic / elimination numbers, shown all regular season.
    // Magic (in a playoff spot): games + 1 - your wins - losses of the first team out.
    // Elim (outside): games + 1 - wins of the last team in - your losses.
    const showME = left > 0 && teams.length > playoffTeams;
    if (showME) {
      const lastIn = teams[playoffTeams - 1], firstOut = teams[playoffTeams];
      teams.forEach((t, i) => {
        t.me = i < playoffTeams ? { kind: "magic", n: regWeeks + 1 - t.w - firstOut.l } : { kind: "elim", n: regWeeks + 1 - lastIn.w - t.l };
      });
    }
    // Per-week summary of moves: counts by type, busiest manager(s), biggest waiver bid.
    const weekStats = {};
    for (const t of d.tx) {
      if (!["trade", "waiver", "free_agent"].includes(t.type) || !t.leg) continue;
      const w = (weekStats[t.leg] = weekStats[t.leg] || { trade: 0, waiver: 0, free_agent: 0, by: {}, top: null });
      w[t.type] += 1;
      for (const rid of t.roster_ids || []) w.by[rid] = (w.by[rid] || 0) + 1;
      const bid = t.type === "waiver" && t.settings && t.settings.waiver_bid;
      if (bid && (!w.top || bid > w.top.bid)) w.top = { bid, who: rid2person[(t.roster_ids || [])[0]], player: P(Object.keys(t.adds || {})[0] || "")[0] };
    }
    const weekSummary = {};
    for (const [leg, w] of Object.entries(weekStats)) {
      const total = w.trade + w.waiver + w.free_agent;
      const parts = [`<b>${total} move${total === 1 ? "" : "s"}</b>`];
      if (w.trade) parts.push(`${w.trade} trade${w.trade === 1 ? "" : "s"}`);
      if (w.waiver) parts.push(`${w.waiver} waiver${w.waiver === 1 ? "" : "s"}`);
      if (w.free_agent) parts.push(`${w.free_agent} free agent${w.free_agent === 1 ? "" : "s"}`);
      const most = Math.max(0, ...Object.values(w.by));
      const busiest = Object.entries(w.by).filter(([, n]) => n === most).map(([rid]) => esc(rid2person[rid]));
      if (most > 1) parts.push(`Busiest: <b>${busiest.join(", ")}</b> (${most})`);
      if (w.top) parts.push(`Top bid: <b>$${w.top.bid}</b> ${esc(w.top.who)} for ${esc(w.top.player)}`);
      weekSummary[leg] = parts.join(" · ");
    }
    // Lineup alerts: starting-lineup problems that can still be fixed (the player's game hasn't kicked off).
    const alerts = [];
    const curWeek = d.state && (d.state.display_week || d.state.week); // the week Sleeper's app shows
    // During the playoffs, only teams with a bracket game this week are checked.
    const pRound = curWeek && ls.playoff_week_start ? curWeek - ls.playoff_week_start + 1 : 0;
    const playoffAlive = d.bracket && pRound >= 1 ? new Set(d.bracket.filter((b) => b.r === pRound).flatMap((b) => [b.t1, b.t2]).filter(Boolean)) : null;
    if (d.schedule && curWeek && (d.league.status === "in_season" || d.league.status === "post_season") && (curWeek <= regWeeks || playoffAlive)) {
      const games = {};
      for (const g of d.schedule.filter((x) => x.week === curWeek)) { games[g.home] = g; games[g.away] = g; }
      const slots = d.league.roster_positions || [];
      const BAD = { Out: "Out", Doubtful: "Doubtful", IR: "on IR", PUP: "on PUP", Sus: "suspended" };
      const dayOf = (g) => (g && g.date ? new Date(g.date + "T12:00:00").toLocaleDateString(undefined, { weekday: "short" }) : "");
      for (const r of d.rosters) {
        if (curWeek > regWeeks && !(playoffAlive && playoffAlive.has(r.roster_id))) continue;
        const who = person(r);
        (r.starters || []).forEach((id, i) => {
          const slot = slots[i] || "";
          if (!id || id === "0") { alerts.push({ who, text: `has an <b>empty ${esc(slot)}</b> slot.` }); return; }
          const p = P(id), team = p[2] || (p[1] === "DEF" ? id : "");
          const g = games[team];
          if (team && !g) { alerts.push({ who, text: `is starting <b>${esc(p[0])}</b> (${esc(slot)}), who's on a <b>bye</b>.` }); return; }
          if (g && g.status === "pre_game" && BAD[p[4]]) alerts.push({ who, text: `is starting <b>${esc(p[0])}</b> (${esc(slot)}), who's <b>${BAD[p[4]]}</b>. <span class="muted">Kicks off ${dayOf(g)}.</span>` });
        });
      }
    }
    // Schedule tab: remaining opponents and how tough they are (season average and last-4-weeks average).
    const avgOf = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    const byId = Object.fromEntries(teams.map((t) => [t.id, t]));
    teams.forEach((t) => {
      const played = t.results.filter(Boolean).map((r) => r.pts);
      t.seasonAvg = avgOf(played);
      t.last4Avg = avgOf(played.slice(-4));
      t.upcoming = [];
    });
    (d.upcoming || []).forEach((week, k) => {
      const games = {};
      for (const x of week) if (x.matchup_id != null) (games[x.matchup_id] = games[x.matchup_id] || []).push(x);
      for (const [a, b] of Object.values(games)) {
        if (!a || !b || !byId[a.roster_id] || !byId[b.roster_id]) continue;
        byId[a.roster_id].upcoming.push({ week: d.matchups.length + k + 1, opp: byId[b.roster_id] });
        byId[b.roster_id].upcoming.push({ week: d.matchups.length + k + 1, opp: byId[a.roster_id] });
      }
    });
    teams.forEach((t) => {
      t.sosSeason = avgOf(t.upcoming.map((u) => u.opp.seasonAvg).filter((v) => v != null));
      t.sosLast4 = avgOf(t.upcoming.map((u) => u.opp.last4Avg).filter((v) => v != null));
    });
    // Playoff bracket model: seeds from final standings, scores only once a playoff week is final.
    let playoffs = null;
    const draftSlot = {}; // roster_id -> [pick, label], once the playoffs are decided
    if (d.bracket && d.bracket.length) {
      const seed = Object.fromEntries(teams.map((t, i) => [t.id, i + 1]));
      const lastScored = (d.league.settings || {}).last_scored_leg || 0;
      const pStartW = (d.league.settings || {}).playoff_week_start;
      const pts = (round, rid) => { const wk = d.playoffMatchups[round - 1] || []; const x = wk.find((y) => y.roster_id === rid); return x ? x.points : null; };
      const side = (b, which, round, kind) => {
        const rid = b[which], from = b[which + "_from"];
        const label = from ? `${from.w ? "Winner" : "Loser"} of ${kind} ${from.w || from.l}` : "TBD";
        const final = pStartW + round - 1 <= lastScored;
        return rid ? { rid, name: rid2person[rid], seed: seed[rid], score: final ? pts(round, rid) : null, won: b.w === rid } : { label };
      };
      const toGames = (br, kind) => (br || []).map((b) => ({ m: b.m, r: b.r, p: b.p, week: pStartW + b.r - 1, a: side(b, "t1", b.r, kind), b: side(b, "t2", b.r, kind), w: b.w, l: b.l }));
      const games = toGames(d.bracket, "semifinal");
      // Sleeper can take a while to fill in the bracket's winners after the week is scored, so fall back to the scores.
      games.forEach((g) => {
        if (g.w || !g.a.rid || !g.b.rid || g.a.score == null || g.b.score == null || g.a.score === g.b.score) return;
        g.w = g.a.score > g.b.score ? g.a.rid : g.b.rid;
        g.a.won = g.w === g.a.rid; g.b.won = g.w === g.b.rid;
      });
      const consGames = toGames(d.consolation, "consolation").map((g) => ({ ...g, cons: true }));
      // Toilet bowl: Sleeper's w/l in the losers bracket can mean "advances" rather than "won", so mark
      // the matchup winner from the scores instead.
      if (C.toiletBowl) consGames.forEach((g) => {
        const done = g.a.rid && g.b.rid && g.a.score != null && g.b.score != null && g.a.score !== g.b.score;
        g.w = done ? (g.a.score > g.b.score ? g.a.rid : g.b.rid) : null;
        if (g.a.rid) g.a.won = g.w === g.a.rid;
        if (g.b.rid) g.b.won = g.w === g.b.rid;
      });
      const champ = games.find((g) => g.p === 1), third = games.find((g) => g.p === 3);
      const draft = { 10: champ && champ.w ? rid2person[champ.w] : null, 9: champ && champ.l ? rid2person[champ.l] : null, 7: third && third.w ? rid2person[third.w] : null, 8: third && third.l ? rid2person[third.l] : null };
      if (champ && champ.w) { draftSlot[champ.w] = [10, "Champion 👑"]; draftSlot[champ.l] = [9, "Runner-up"]; }
      if (third && third.w) { draftSlot[third.w] = [7, "3rd place"]; draftSlot[third.l] = [8, "4th place"]; }
      // Teams in neither bracket (between the playoff teams and the consolation bracket) have no games left.
      const inBracket = new Set([...(d.bracket || []), ...(d.consolation || [])].flatMap((b) => [b.t1, b.t2]).filter((x) => typeof x === "number"));
      const idle = inBracket.size ? teams.filter((t) => !inBracket.has(t.id)).map((t) => ({ name: t.person, seed: seed[t.id] })) : [];
      // Champion banner (shown at the top once the final is decided, through the off-season).
      let banner = null;
      if (champ && champ.w) {
        const w = champ.a.rid === champ.w ? champ.a : champ.b, l = champ.a.rid === champ.w ? champ.b : champ.a;
        const t = teams.find((x) => x.id === champ.w) || {};
        banner = { season: d.league.season, name: w.name, team: t.team || "", noName: !!t.noName, opp: l.name, ws: w.score, ls: l.score, rec: `${t.w}-${t.l}${t.t ? "-" + t.t : ""}`, seed: w.seed };
      }
      // Last-place banner: the loser of the toilet-bowl game between the two round-1 losers. Worked out from
      // the scores, so it doesn't depend on how Sleeper labels "winner" in the losers bracket.
      let poo = null;
      const lose = (g) => (g.a.score != null && g.b.score != null && g.a.rid && g.b.rid ? (g.a.score < g.b.score ? g.a : g.b) : null);
      const r1Losers = new Set(consGames.filter((g) => g.r === 1).map(lose).filter(Boolean).map((x) => x.rid));
      const pooGame = r1Losers.size === 2 && consGames.find((g) => g.r === 2 && r1Losers.has(g.a.rid) && r1Losers.has(g.b.rid));
      const pooLoser = pooGame && lose(pooGame);
      if (pooLoser) {
        const other = pooGame.a === pooLoser ? pooGame.b : pooGame.a;
        const t = teams.find((x) => x.id === pooLoser.rid) || {};
        poo = { season: d.league.season, name: pooLoser.name, opp: other.name, ls: pooLoser.score, ws: other.score, rec: `${t.w}-${t.l}${t.t ? "-" + t.t : ""}` };
      }
      playoffs = { games, consGames, idle, banner, poo, champion: champ && champ.w ? rid2person[champ.w] : null, draft, curRound: pRound };
    }
    // Next season's draft position badge: playoff teams get picks 7-10 (exact once the final is played),
    // everyone else is in the lottery for picks 1-6. Follows the playoff marks until the regular season ends.
    const regOver = left === 0;
    const nextSeason = Number(d.league.season) + 1;
    teams.forEach((t, i) => {
      const slot = draftSlot[t.id];
      const inPlayoffs = regOver ? i < playoffTeams : t.mark === "X" || t.mark === "*";
      const out = regOver ? i >= playoffTeams : t.mark === "E";
      t.draftBadge = slot ? { text: `${nextSeason} draft: pick ${slot[0]} · ${slot[1]}`, exact: true }
        : inPlayoffs ? { text: `${nextSeason} draft: picks 7–10, set by the playoffs` }
        : out ? { text: `${nextSeason} draft: lottery (picks 1–6)` } : null;
    });
    // Form: 🔥 / 🥶 when a team's last 4 games average 10+ pts above / below its season average (from week 5).
    teams.forEach((t) => {
      const diff = d.matchups.length >= 4 && t.seasonAvg != null && t.last4Avg != null ? t.last4Avg - t.seasonAvg : 0;
      t.form = diff >= 10 ? "hot" : diff <= -10 ? "cold" : "";
    });
    teams.forEach((t) => {
      const slot = d.curDraft && d.curDraft.order[t.owner];
      t.curDraftBadge = slot ? `${d.curDraft.season} draft: pick ${slot}` : null;
    });
    // Ticker model: 0-0 before the week's first game, then live scores with starters left to play.
    let ticker = null;
    if (d.tickerWeek && d.tickerMatchups && d.tickerMatchups.length) {
      const status = {}, gameDate = {};
      for (const g of (d.schedule || []).filter((x) => x.week === d.tickerWeek)) { status[g.home] = g.status; status[g.away] = g.status; gameDate[g.home] = g.date; gameDate[g.away] = g.date; }
      const statuses = Object.values(status);
      const mode = !statuses.some((x) => x !== "pre_game") ? "upcoming" : statuses.every((x) => x === "complete") ? "final" : "live";
      const side = (x) => {
        const starters = (x.starters || []).filter((id) => id && id !== "0");
        const left = starters.filter((id) => { const team = P(id)[2] || id; return status[team] && status[team] !== "complete"; }).length;
        // Projected final, as Sleeper shows it: actual points once a player's game is over,
        // the better of actual and projection while it's on, and the projection before kickoff.
        let proj = null;
        if (d.tickerProj) {
          const pts = x.starters_points || [];
          proj = (x.starters || []).reduce((sum, id, i) => {
            if (!id || id === "0") return sum;
            const st = status[P(id)[2] || id], act = pts[i] || 0, pr = d.tickerProj[id] || 0;
            return sum + (st === "complete" || !st ? act : st === "in_game" ? Math.max(act, pr) : pr);
          }, 0);
        }
        return { rid: x.roster_id, name: rid2person[x.roster_id], score: x.points || 0, left, proj, seasonPF: (teams.find((t) => t.id === x.roster_id) || {}).pf || 0 };
      };
      const pairs = {};
      for (const x of d.tickerMatchups) if (x.matchup_id != null) (pairs[x.matchup_id] = pairs[x.matchup_id] || []).push(x);
      // Games still being played first, then finished ones; closest margin first within each group.
      // Before kickoff: biggest combined season points for first.
      const finished = (g) => Number(!(g[0].left || g[1].left));
      const games = Object.values(pairs).filter((p) => p.length === 2).map(([a, b]) => [side(a), side(b)])
        .sort(mode === "upcoming"
          ? (g, h) => (h[0].seasonPF + h[1].seasonPF) - (g[0].seasonPF + g[1].seasonPF)
          : (g, h) => finished(g) - finished(h) || Math.abs(g[0].score - g[1].score) - Math.abs(h[0].score - h[1].score));
      // Before kickoff the header shows the day of the week's first NFL game (Sleeper gives dates, not times).
      const firstDate = Object.values(gameDate).sort()[0];
      const firstDay = firstDate ? new Date(firstDate + "T12:00:00").toLocaleDateString(undefined, { weekday: "short" }) : "";
      if (games.length) ticker = { week: d.tickerWeek, mode, games, firstDay };
    }
    // Next season's draft board: linear order (reverse of the final standings for now; the lottery sets 1-6 and the
    // playoffs set 7-10 later), traded picks, and every keeper option placed on the pick it would use.
    let draftBoard = null;
    const showDraft = DRAFT_PAGE;
    if (showDraft && C.pickSeasons.length) {
      const season = C.pickSeasons[0];
      const order = teams.slice().reverse();                      // slot 1 = worst record
      const slotOf = Object.fromEntries(order.map((t, i) => [t.id, i + 1]));
      const tp = d.traded.filter((p) => p.season === season);
      const ownerOf = (rd, rid) => { const x = tp.find((p) => p.round === rd && p.roster_id === rid); return x ? x.owner_id : rid; };
      const cells = {};                                          // "rd,slot" -> { owner, orig, keeper, from }
      for (let rd = 1; rd <= C.rounds; rd++) for (const t of order) cells[`${rd},${slotOf[t.id]}`] = { owner: ownerOf(rd, t.id), orig: t.id };
      // Every keeper option sits on its team's pick in the round it costs. No bumping: if several options cost the
      // same round they all show in that slot (spread over the team's picks if it has more than one in that round).
      const unplaced = {};
      for (const t of teams) {
        const cands = t.rows.filter((r) => r.costs[0] != null).map((r) => ({ name: r.name, pos: r.pos, nfl: r.team, cost: r.costs[0], rd: r.rd, how: r.how }))
          .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));
        const byRound = {};
        for (const c of cands) (byRound[c.cost] = byRound[c.cost] || []).push(c);
        for (const [rd, cs] of Object.entries(byRound)) {
          // Every option goes in the team's own column (its original slot for that round). If the team owns no pick
          // at all in that round they show in red; a traded slot just carries "→ new owner" at the top.
          const hasPick = Object.entries(cells).some(([k, v]) => +k.split(",")[0] === +rd && v.owner === t.id);
          const own = cells[`${rd},${slotOf[t.id]}`];
          if (!hasPick) { (unplaced[t.id] = unplaced[t.id] || []).push(...cs); (own.lost = own.lost || []).push(...cs); }
          else (own.keepers = own.keepers || []).push(...cs);
        }
      }
      draftBoard = { season, order: order.map((t, i) => ({ id: t.id, name: t.person, lottery: i < order.length - playoffTeams })), cells, unplaced, names: rid2person };
    }
    return { teams, recent, weekSummary, alerts, curWeek, playoffs, ticker, draftBoard, season: d.league.season, leagueName: d.league.name, draftYear: d.draftYear, weeks: d.matchups.length, playoffTeams, showME };
  }

  const LINE_COLOURS = ["#59a7ff", "#20ceb8", "#feae58", "#c96cff", "#fc2b6d", "#8bd450", "#f5d547", "#ff8a5b", "#7aa2c9", "#e58bd3", "#b0b0b8", "#5fd0e8"];
  function rankChart(m) {
    const W = m.weeks, N = m.teams.length;
    if (W < 1) return "";
    const L = 60, R = 570, T = 20, B = 300;
    const x = (w) => (W === 1 ? (L + R) / 2 : L + ((w - 1) * (R - L)) / (W - 1));
    const y = (r) => T + ((r - 1) * (B - T)) / Math.max(N - 1, 1);
    let g = "";
    for (let r = 1; r <= N; r++) g += `<line x1="${L}" x2="${R}" y1="${y(r)}" y2="${y(r)}" class="grid"/><text x="${L - 40}" y="${y(r) + 4}" class="axis">#${r}</text>`;
    const cut = (y(m.playoffTeams) + y(m.playoffTeams + 1)) / 2;
    g += `<line x1="${L - 8}" x2="${R + 8}" y1="${cut}" y2="${cut}" class="cutline"/>`;
    for (let w = 1; w <= W; w++) g += `<text x="${x(w)}" y="${B + 22}" class="axis" text-anchor="middle">Wk ${w}</text>`;
    const lines = m.teams.map((t, i) => {
      const c = LINE_COLOURS[i % LINE_COLOURS.length];
      const pts = t.ranks.map((r, k) => `${x(k + 1)},${y(r)}`);
      let w = 0, l = 0, ti = 0;
      const recs = t.ranks.map((_, k) => { const res = t.results[k]; if (res) { if (res.d > 0) w++; else if (res.d < 0) l++; else ti++; } return `${w}-${l}${ti ? "-" + ti : ""}`; });
      return `<g class="team-line" data-rec="${recs.join(",")}" data-colour="${c}"><polyline points="${pts.join(" ")}" stroke="${c}"/>${t.ranks.map((r, k) => `<circle cx="${x(k + 1)}" cy="${y(r)}" r="3.5" fill="${c}"/>`).join("")}<text x="${R + 12}" y="${y(t.ranks[t.ranks.length - 1]) + 4}" fill="${c}">${esc(t.person)} (${t.w}-${t.l}${t.t ? "-" + t.t : ""})</text></g>`;
    }).join("");
    return `<svg class="bump" viewBox="0 0 680 330" role="img" aria-label="Standings position after each week">${g}${lines}</svg>`;
  }

  // Week-by-week W/L grid, shaded by margin (full colour at 60+ points).
  const shade = (a, b, t) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.substr(i, 2), 16) * (1 - t) + parseInt(b.substr(i, 2), 16) * t).toString(16).padStart(2, "0")).join("");
  function resultsGrid(m) {
    const head = `<tr><th></th>${Array.from({ length: m.weeks }, (_, i) => `<th>Wk ${i + 1}</th>`).join("")}<th></th></tr>`;
    const rows = m.teams.map((t) => {
      const cells = Array.from({ length: m.weeks }, (_, k) => {
        const r = t.results[k];
        if (!r) return `<td class="res-cell res-none"></td>`;
        const k2 = Math.min(Math.abs(r.d) / 60, 1);
        const tie = r.d === 0, won = r.d > 0;
        const bg = tie ? "#3a3a40" : won ? shade("#14532d", "#22c55e", k2) : shade("#7f1d1d", "#ef4444", k2);
        const fg = Math.abs(r.d) > 30 ? "#0b1a10" : "#ececee";
        const tip = `${t.person}, week ${k + 1}: ${tie ? "tied" : won ? "beat" : "lost to"} ${r.opp}${tie ? "" : ` by ${Math.abs(r.d).toFixed(1)}`}`;
        const score = r.pts != null ? `${t.person} ${r.pts.toFixed(1)} – ${r.oppPts.toFixed(1)} ${r.opp}` : tip;
        return `<td class="res-cell" style="background:${bg};color:${fg}" data-tip="${esc(tip)}" title="${esc(score)}">${tie ? "T" : won ? "W" : "L"}</td>`;
      }).join("");
      return `<tr><td class="res-name">${esc(t.person)}</td>${cells}<td class="res-rec">${t.w}-${t.l}${t.t ? "-" + t.t : ""}</td></tr>`;
    }).join("");
    return `<div class="scroll"><table class="results">${head}${rows}</table></div><p class="note res-tip">Hover a square for the opponent and margin.</p>
      <div class="res-legend"><span><i style="background:#14532d"></i>Close win</span><span><i style="background:#22c55e"></i>Blowout win</span><span><i style="background:#7f1d1d"></i>Close loss</span><span><i style="background:#ef4444"></i>Blowout loss</span></div>`;
  }

  // Schedule tab: all teams' remaining difficulty, or one team's full schedule.
  function scheduleView(m) {
    const withLeft = m.teams.filter((t) => t.upcoming.length);
    const rankBy = (k) => { const s = withLeft.filter((t) => t[k] != null).sort((a, b) => b[k] - a[k]); return Object.fromEntries(s.map((t, i) => [t.id, i + 1])); };
    const rS = rankBy("sosSeason"), rF = rankBy("sosLast4"), n = withLeft.length;
    const tier = (r) => (!r ? "" : r <= 3 ? '<span class="chip chip-hard">Hard</span>' : r > n - 3 ? '<span class="chip chip-easy">Easy</span>' : '<span class="chip chip-avg">Avg</span>');
    const form = (o) => (o.seasonAvg == null || o.last4Avg == null ? "" : o.last4Avg - o.seasonAvg >= 10 ? ' <span title="Hot: last 4 weeks 10+ pts above season average">🔥</span>' : o.last4Avg - o.seasonAvg <= -10 ? ' <span title="Cold: last 4 weeks 10+ pts below season average">🥶</span>' : "");
    const f1 = (v) => (v == null ? "—" : v.toFixed(1));
    const rec = (t) => `${t.w}-${t.l}${t.t ? "-" + t.t : ""}`;
    // Early season: both averages (and hot/cold) only appear once 4 weeks have been played.
    const showS = m.weeks >= 4, showF = m.weeks >= 4;
    const formOn = (o) => (showF ? form(o) : "");
    const NEXT = 5;
    const weeksLeft = withLeft.length ? `${withLeft[0].upcoming[0].week}–${withLeft[0].upcoming[withLeft[0].upcoming.length - 1].week}` : "";
    const all = withLeft.length
      ? `<div class="scroll"><table class="sched"><thead><tr><th class="num">#</th><th>Manager</th>${showS ? '<th class="num">Opp Season Avg<sup class="fn">1</sup></th>' : ""}${showF ? '<th class="num">Opp 4 Week Avg<sup class="fn">2</sup></th>' : ""}<th>${withLeft.some((t) => t.upcoming.length > NEXT) ? "Next opponents" : "Remaining opponents"}</th></tr></thead><tbody>${withLeft.map((t) => { const i = m.teams.indexOf(t); return `<tr${i === m.playoffTeams - 1 ? ' class="cut"' : ""}><td class="num">${i + 1}</td><td><a href="#${slug(t.person)}">${esc(t.person)}</a>${formOn(t)} <span class="sub">${rec(t)}</span></td>${showS ? `<td class="num">${f1(t.sosSeason)}${tier(rS[t.id])}</td>` : ""}${showF ? `<td class="num">${f1(t.sosLast4)}${tier(rF[t.id])}</td>` : ""}<td>${t.upcoming.slice(0, NEXT).map((u) => `${esc(u.opp.person)}${formOn(u.opp)}`).join(", ")}${t.upcoming.length > NEXT ? ` <span class="sub">+${t.upcoming.length - NEXT} more</span>` : ""}</td></tr>`; }).join("")}</tbody></table></div>
        ${showS ? `<ol class="footnotes">
          <li value="1"><b>Opp Season Avg:</b> the average points per game your remaining opponents have scored this season, against everyone. Not the same as points against, which is what past opponents scored against you.</li>
          ${showF ? '<li value="2"><b>Opp 4 Week Avg:</b> the same, using only their last 4 games, to show who is hot or cold heading into your matchup.</li>' : ""}
        </ol>` : ""}
        <p class="note">${showS ? "Hard / Avg / Easy = the 3 toughest, middle and 3 easiest schedules by that column. " : ""}${showF ? "🔥 / 🥶 = scoring 10+ pts above / below their season average over the last 4 weeks." : "Schedule difficulty and 🔥 / 🥶 appear once 4 weeks have been played."} Pick a team to see its full schedule.</p>`
      : `<p class="muted">No regular-season games left.</p>`;
    const one = m.teams.map((t) => {
      const played = t.results.map((r, k) => (r ? `<tr class="sched-played"><td class="num">${k + 1}</td><td>${esc(r.opp)}</td><td><span class="${r.d > 0 ? "up" : r.d < 0 ? "down" : ""}"><b>${r.d > 0 ? "W" : r.d < 0 ? "L" : "T"}</b></span> ${r.pts.toFixed(1)}–${r.oppPts.toFixed(1)}</td></tr>` : "")).join("");
      const next = t.upcoming.map((u) => `<tr><td class="num">${u.week}</td><td>${esc(u.opp.person)}${formOn(u.opp)}</td><td class="sub">${rec(u.opp)}${showS ? ` · ${f1(u.opp.seasonAvg)} season` : ""}${showF ? ` / ${f1(u.opp.last4Avg)} last 4` : ""}</td></tr>`).join("");
      const head = t.upcoming.length ? `<p class="sched-sum"><b>${esc(t.person)}</b>${formOn(t)} (${rec(t)})${showS ? ` · remaining opponents average <b>${f1(t.sosSeason)}</b> this season ${tier(rS[t.id])}` : ` · ${t.upcoming.length} games left`}${showF ? ` and <b>${f1(t.sosLast4)}</b> over their last 4 weeks ${tier(rF[t.id])}` : ""}</p>` : `<p class="sched-sum"><b>${esc(t.person)}</b>${formOn(t)} (${rec(t)}) · regular season complete</p>`;
      return `<div class="sched-team" data-team="${t.id}" hidden>${head}<div class="scroll"><table class="sched"><thead><tr><th class="num">Wk</th><th>Opponent</th><th>Result / opponent form</th></tr></thead><tbody>${played}${next}</tbody></table></div></div>`;
    }).join("");
    return `<div class="sched-all">${all}</div>${one}`;
  }
  // Schedule controls live in the Standings header row (shown only on the Schedule tab), so switching tabs doesn't shift the table.
  const scheduleControls = (m) => `<div class="sched-bar" id="sched-bar" hidden><label>Team <select id="sched-team"><option value="">All teams</option>${m.teams.map((t) => `<option value="${t.id}">${esc(t.person)}</option>`).join("")}</select></label><label class="show-all" id="sched-rem-wrap" hidden><input type="checkbox" id="sched-rem" checked> Remaining games only</label></div>`;

  // Playoffs: winners bracket only. Scores appear once a playoff week is final; live scoring stays in Sleeper.
  function championBanner(b) {
    const score = b.ws != null && b.ls != null ? `, <b>${b.ws.toFixed(1)}–${b.ls.toFixed(1)}</b>` : "";
    return `<section class="champ-banner"><div class="cb-cup" aria-hidden="true">🏆</div><div class="cb-txt"><div class="cb-k">${esc(b.season)} League Champion</div><div class="cb-n">${esc(b.name)}${b.team && !b.noName ? `<small>${esc(b.team)}</small>` : ""}</div><div class="cb-s">Beat <b>${esc(b.opp)}</b> in the final${score} · ${esc(b.rec)} regular season${b.seed ? `, #${b.seed} seed` : ""}</div></div></section>`;
  }

  function pooBanner(b) {
    return `<section class="poo-banner"><div class="pb-i" aria-hidden="true">💩</div><div><div class="pb-k">${esc(b.season)} Toilet Bowl · Last place</div><div class="pb-n">${esc(b.name)}</div><div class="pb-s">Lost the toilet bowl final to <b>${esc(b.opp)}</b>, <b>${b.ls.toFixed(1)}–${b.ws.toFixed(1)}</b> · ${esc(b.rec)} regular season</div></div></section>`;
  }

  function playoffsView(p, tk) {
    // This week's games show the live score (leader in green); players left and projections stay in the ticker.
    // Once Sleeper finalises the week, the final score shows instead.
    const live = {};
    if (tk && tk.mode !== "upcoming") for (const [a, b] of tk.games) { live[a.rid] = { ...a, lead: a.score > b.score, done: !a.left && !b.left }; live[b.rid] = { ...b, lead: b.score > a.score, done: !a.left && !b.left }; }
    const liveFor = (g) => (tk && g.week === tk.week && g.a.rid && g.b.rid && g.a.score == null && live[g.a.rid] && live[g.b.rid] ? [live[g.a.rid], live[g.b.rid]] : null);
    // Once every starter in the game has played, the winner gets the W tag and the loser is dimmed, even before Sleeper finalises the week.
    const liveSide = (x, L, other) => { const fin = L.done && L.score !== other.score; return `<div class="pm-team${fin && !L.lead ? " pm-out" : ""}"><span class="pm-seed">${x.seed || ""}</span><span class="pm-name${L.lead ? " pm-lead" : ""}">${esc(x.name)}${fin && L.lead ? '<span class="w-tag">W</span>' : ""}</span><span class="pm-score${L.lead ? " pm-lead" : ""}">${L.score.toFixed(1)}</span></div>`; };
    const side = (x, g) => x.rid
      ? `<div class="pm-team${g.w && x.won ? " pm-win" : ""}${g.w && !x.won ? " pm-out" : ""}"><span class="pm-seed">${x.seed || ""}</span><span class="pm-name">${esc(x.name)}${g.w && x.won ? '<span class="w-tag">W</span>' : ""}${g.p === 1 && x.won && !g.cons ? " 🏆" : ""}</span><span class="pm-score">${x.score != null ? x.score.toFixed(1) : ""}</span></div>`
      : `<div class="pm-team pm-tbd"><span class="pm-seed"></span><span class="pm-name">${esc(x.label)}</span></div>`;
    const bracketGrid = (r1, r2, t1, t2) => `<div class="pm-bracket"><div class="pm-col">${r1.map((g) => card(g, t1(g))).join("")}</div><div class="pm-arrow" aria-hidden="true">›</div><div class="pm-col">${r2.map((g) => card(g, t2(g))).join("")}</div></div>`;
    const card = (g, title) => {
      const L = liveFor(g);
      const rows = L ? liveSide(g.a, L[0], L[1]) + liveSide(g.b, L[1], L[0]) : side(g.a, g) + side(g.b, g);
      return `<div><p class="pm-label">${title} · Week ${g.week}</p><div class="pm${g.p === 1 && !g.cons ? " pm-final" : ""}">${rows}</div></div>`;
    };
    const r1 = p.games.filter((g) => g.r === 1).sort((a, b) => a.m - b.m);
    const r2 = p.games.filter((g) => g.r === 2).sort((a, b) => (a.p || 9) - (b.p || 9));
    const title2 = (g) => (g.p === 1 ? "Championship 🏆" : g.p === 3 ? "3rd place" : "Round 2");
    const slot = (n, label) => `<div class="pm-slot"><b>${n}</b><span>${p.draft[n] ? esc(p.draft[n]) : label}</span></div>`;
    const status = p.champion ? `${esc(p.champion)} wins the championship 🏆` : p.curRound >= 1 ? (r2.length && p.curRound >= 2 ? "Week 17 · championship week" : "Week 16 · semifinals") : "Bracket preview";
    const c1 = (p.consGames || []).filter((g) => g.r === 1).sort((a, b) => a.m - b.m);
    const c2 = (p.consGames || []).filter((g) => g.r === 2).sort((a, b) => (a.p || 9) - (b.p || 9));
    // Teams in neither bracket: one slim "Void" strip above the bracket (they sit between the playoffs and the bowl).
    const voidStrip = (from, to) => p.idle && p.idle.length ? `<div class="pm-voidstrip"><span class="limbo" tabindex="0">${p.idle.map((x) => `<span><span class="pm-seed">${x.seed || ""}</span>${esc(x.name)}</span>`).join("")}${C.limboImage ? `<span class="limbo-pop"><img src="${esc(C.limboImage)}" alt=""></span>` : ""}</span><span class="pm-ng">no games weeks ${from}–${to}</span></div>` : "";
    const wk1 = c1.length ? c1[0].week : "", wk2 = wk1 ? wk1 + 1 : "";
    let consBody;
    if (C.toiletBowl) {
      // Toilet bowl: week-16 winners play for 7th, losers for last place. Which week-17 game is which is
      // worked out from the week-16 scores, so it doesn't depend on how Sleeper labels the losers bracket.
      const loserOf = (g) => (g.a.score != null && g.b.score != null && g.a.rid && g.b.rid ? (g.a.score < g.b.score ? g.a.rid : g.b.rid) : null);
      const r1Losers = new Set(c1.map(loserOf).filter(Boolean));
      const known = c2.filter((g) => g.a.rid && g.b.rid);
      const lastG = r1Losers.size === 2 ? known.find((g) => r1Losers.has(g.a.rid) && r1Losers.has(g.b.rid)) : null;
      const seventhG = r1Losers.size === 2 ? known.find((g) => !r1Losers.has(g.a.rid) && !r1Losers.has(g.b.rid)) : null;
      const ph = (which) => ({ week: wk2, a: { label: `${which} of toilet bowl 1` }, b: { label: `${which} of toilet bowl 2` } });
      const col1 = c1.map((g) => card(g, `Toilet bowl ${g.m}`)).join("");
      const col2 = card(seventhG || ph("Winner"), "7th place") + card(lastG || ph("Loser"), "Last place 💩");
      consBody = `<div class="pm-bracket"><div class="pm-col">${col1}</div><div class="pm-arrow" aria-hidden="true">›</div><div class="pm-col">${col2}</div></div>`;
    } else {
      const grid = bracketGrid(c1, c2, (g) => `Consolation ${g.m}`, (g) => (g.p === 1 ? "Consolation final" : g.p === 3 ? "Consolation 3rd place" : "Round 2"));
      consBody = grid;
    }
    const consName = C.toiletBowl ? "Toilet bowl" : "Consolation";
    // Limbo bowl first (seeds 5-6 come before the bowl), under its own heading, then the toilet bowl.
    const cons = c1.length ? `<div id="pm-cons" hidden>${voidStrip(wk1, wk2) ? `<h3 class="pm-cons-h">Limbo bowl</h3>${voidStrip(wk1, wk2)}` : ""}<h3 class="pm-cons-h">${consName}</h3>${consBody}</div>` : "";
    return `<section id="playoffs"><div class="sec-head"><h2>Playoffs</h2><span class="sub">${status}</span>${c1.length ? `<label class="show-all"><input type="checkbox" id="pm-cons-box"> Show ${C.toiletBowl ? "toilet bowl" : "consolation"}</label>` : ""}</div>
      <div class="pm-bracket"><div class="pm-col">${r1.map((g) => card(g, `Semifinal ${g.m}`)).join("")}</div>
      <div class="pm-arrow" aria-hidden="true">›</div>
      <div class="pm-col">${r2.map((g) => card(g, title2(g))).join("")}</div></div>
      ${cons}
    </section>`;
  }

  // Score ticker: one card per matchup. Updates on each page load (no auto-refresh).
  function tickerView(t) {
    const label = { upcoming: "Upcoming", live: "Live", final: "Final" }[t.mode];
    const cards = t.games.map(([a, b]) => {
      const done = t.mode !== "upcoming" && !a.left && !b.left;
      // Left and Proj columns while a matchup still has players to go; finished cards show the score only.
      const extra = !done && a.proj != null && b.proj != null;
      // Before kickoff every starter is still to play, so Left is dropped and only Proj shows.
      const up = t.mode === "upcoming";
      // Final: green "W" tag on the winner, loser dimmed (no tag on a tie).
      const tied = a.score === b.score;
      const cell = (x, lead) => `<span class="tk-name${lead ? " lead" : ""}${done && !lead && !tied ? " tk-lose" : ""}">${esc(x.name)}${done && lead ? '<span class="w-tag">W</span>' : ""}</span><span class="tk-score${lead ? " lead" : ""}${done && !lead && !tied ? " tk-lose" : ""}${t.mode === "upcoming" ? " proj" : ""}">${x.score.toFixed(1)}</span>`
        + (extra ? (up ? `<span class="tk-proj tk-sep">${x.proj.toFixed(1)}</span>` : `<span class="tk-left tk-sep">${x.left}</span><span class="tk-proj">${x.proj.toFixed(1)}</span>`) : "");
      // The Score header stays on finished cards too, so every card is the same height.
      const head = `<span></span><span class="tk-hd tk-hd-score">Score</span>` + (extra ? (up ? `<span class="tk-hd tk-sep">Proj</span>` : `<span class="tk-hd tk-left tk-sep">Left</span><span class="tk-hd">Proj</span>`) : "");
      const diff = Math.abs(a.score - b.score), leader = a.score >= b.score ? a.name : b.name;
      const state = t.mode === "upcoming" ? "Upcoming" : done ? "Final" : '<span class="tk-live">LIVE</span>';
      const edge = t.mode === "upcoming" ? " tk-up" : done ? " tk-done" : " tk-on";
      return `<div class="tk-card${edge}"><div class="tk-grid${extra ? (up ? " tk-x2" : " tk-x") : ""}">${head}${cell(a, a.score > b.score)}${cell(b, b.score > a.score)}</div><div class="tk-foot"><span>${state}</span><span class="tk-diff">${t.mode === "upcoming" ? "" : diff > 0 ? `${esc(leader)} +${diff.toFixed(1)}` : "Tied"}</span></div></div>`;
    }).join("");
    return `<section class="ticker"><div class="tk-head">Week ${t.week} · ${t.mode === "upcoming" && t.firstDay ? `First game ${t.firstDay}` : label}<span class="tk-sort"> · ${t.mode === "upcoming" ? "Marquee matchups first" : "Nail-biters first"}</span></div><div class="tk-cards">${cards}</div></section>`;
  }

  // Draft board team picker: fades everyone else's picks and sums up the chosen team's draft.
  function wireDraft() {
    // Hovering a pick lights up that team's whole column (header included) and the round label for its row.
    const tblH = document.querySelector("table.db");
    if (tblH) {
      // One band behind the whole column (not each cell), plus the header and round label lit up.
      const wrap = tblH.parentElement;
      const band = document.createElement("div"); band.className = "db-band"; band.hidden = true; wrap.appendChild(band);
      const clear = () => { tblH.querySelectorAll(".db-hl").forEach((x) => x.classList.remove("db-hl")); band.hidden = true; };
      tblH.addEventListener("mouseover", (e) => {
        clear();
        const td = e.target.closest("[data-s]"); if (!td) return;
        const th = tblH.querySelector(`th[data-s="${td.dataset.s}"]`); th.classList.add("db-hl");
        band.style.left = `${th.getBoundingClientRect().left - wrap.getBoundingClientRect().left + wrap.scrollLeft}px`; band.style.width = `${th.offsetWidth}px`; band.style.height = `${tblH.offsetHeight}px`; band.hidden = false;
        if (td.dataset.r) { const rl = tblH.querySelector(`td.db-rd[data-r="${td.dataset.r}"]`); if (rl) rl.classList.add("db-hl"); }
      });
      tblH.addEventListener("mouseleave", clear);
    }
    // Picking a team swaps the board for that team's own round-by-round view; "All teams" brings the board back.
    // The chosen team goes in the link (e.g. draft/#andrew-r) so a team's view can be shared or bookmarked.
    const dbSel = document.getElementById("db-team");
    if (dbSel) {
      const show = () => {
        const v = dbSel.value;
        document.querySelectorAll(".db-board").forEach((x) => { x.hidden = !!v; });
        document.querySelectorAll(".dt").forEach((x) => { x.hidden = x.dataset.team !== v; });
      };
      dbSel.addEventListener("change", () => {
        show();
        const slug = dbSel.value ? dbSel.selectedOptions[0].dataset.slug : "";
        history.replaceState(null, "", slug ? `#${slug}` : location.pathname + location.search);
      });
      const fromHash = () => {
        const h = decodeURIComponent(location.hash.slice(1)).toLowerCase();
        const opt = [...dbSel.options].find((o) => o.dataset.slug && o.dataset.slug === h);
        if (opt) { dbSel.value = opt.value; show(); }
      };
      fromHash();
      window.addEventListener("hashchange", fromHash);
    }
  }

  function wireStandingsToggle() {
    const sec = document.getElementById("standings");
    if (!sec) return;
    sec.querySelectorAll(".seg button").forEach((btn) => btn.addEventListener("click", () => {
      sec.querySelectorAll(".seg button").forEach((b) => b.classList.toggle("on", b === btn));
      sec.querySelectorAll("[data-pane]").forEach((p) => { p.hidden = p.dataset.pane !== btn.dataset.view; });
      const bar = sec.querySelector("#sched-bar");
      if (bar) bar.hidden = btn.dataset.view !== "schedule";
    }));
    // Points tab: click a team to show every team's points-for difference from it; click it again to clear.
    const ptsTable = sec.querySelector("table.pts");
    if (ptsTable) {
      const head = ptsTable.querySelector(".pf-head"), headDef = head.innerHTML;
      let sel = null;
      ptsTable.querySelectorAll("tr.pf-row").forEach((row) => row.addEventListener("click", () => {
        sel = sel === row ? null : row;
        ptsTable.querySelectorAll("tr.pf-row").forEach((r) => {
          r.classList.toggle("pf-sel", r === sel);
          const cell = r.querySelector(".pf-behind");
          if (!sel) { cell.innerHTML = cell.dataset.def; return; }
          if (r === sel) { cell.innerHTML = '<span class="muted">—</span>'; return; }
          const d = Number(r.dataset.pf) - Number(sel.dataset.pf);
          cell.innerHTML = `<span class="${d > 0 ? "pf-up" : d < 0 ? "pf-dn" : ""}">${d > 0 ? "+" : d < 0 ? "−" : ""}${Math.abs(d).toFixed(1)}</span>`;
        });
        head.innerHTML = sel ? `vs ${sel.dataset.name}` : headDef;
      }));
    }
    // Records at each dot appear only while that team's line is hovered; they don't exist otherwise.
    const svg = sec.querySelector("svg.bump");
    const touch = window.matchMedia("(hover: none)").matches;
    const clearRecs = () => sec.querySelectorAll(".wk-rec").forEach((t) => t.remove());
    sec.querySelectorAll("svg.bump .team-line").forEach((g) => {
      // Phones have no hover: a tap pins that team's line and records; tap again to clear.
      g.addEventListener("click", () => {
        if (!touch) return;
        const on = !g.classList.contains("active");
        sec.querySelectorAll("svg.bump .team-line.active").forEach((x) => x.classList.remove("active"));
        clearRecs();
        svg.classList.toggle("has-active", on);
        if (on) { g.classList.add("active"); g.dispatchEvent(new Event("show-recs")); }
      });
      g.addEventListener("mouseenter", () => g.dispatchEvent(new Event("show-recs")));
      g.addEventListener("show-recs", () => {
        clearRecs();
        const recs = g.dataset.rec.split(",");
        const dots = g.querySelectorAll("circle");
        dots.forEach((dot, k) => {
          if (k === dots.length - 1) return; // the name label already shows the latest record
          const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
          t.setAttribute("x", dot.getAttribute("cx"));
          t.setAttribute("y", Number(dot.getAttribute("cy")) - 8);
          t.setAttribute("text-anchor", "middle");
          t.setAttribute("fill", g.dataset.colour);
          t.setAttribute("class", "wk-rec");
          t.textContent = recs[k];
          g.appendChild(t);
        });
      });
      g.addEventListener("mouseleave", () => { if (!g.classList.contains("active")) clearRecs(); });
    });
    const selT = sec.querySelector("#sched-team"), rem = sec.querySelector("#sched-rem");
    if (selT) {
      const update = () => {
        const id = selT.value;
        sec.querySelector(".sched-all").hidden = !!id;
        sec.querySelector("#sched-rem-wrap").hidden = !id;
        sec.querySelectorAll(".sched-team").forEach((el) => { el.hidden = el.dataset.team !== id; el.classList.toggle("rem-only", rem.checked); });
      };
      selT.addEventListener("change", update);
      rem.addEventListener("change", update);
    }
    const tip = sec.querySelector(".res-tip"), def = tip && tip.textContent;
    sec.querySelectorAll(".res-cell[data-tip]").forEach((c) => {
      c.addEventListener("mouseenter", () => { tip.textContent = c.dataset.tip; });
      c.addEventListener("mouseleave", () => { tip.textContent = def; });
      if (touch) c.addEventListener("click", () => { tip.textContent = c.dataset.tip; });
    });
  }

  function draftView(b) {
    const n = b.order.length;
    const head = b.order.map((o, i) => `<th data-s="${i + 1}"><span class="db-pk">${i + 1}</span>${esc(o.name)}${o.lottery ? '<span class="db-lot">lottery</span>' : '<span class="db-po">playoffs</span>'}</th>`).join("");
    let rows = "";
    for (let rd = 1; rd <= C.rounds; rd++) {
      rows += `<tr><td class="db-rd" data-r="${rd}">R${rd}</td>`;
      for (let s = 1; s <= n; s++) {
        const c = b.cells[`${rd},${s}`];
        const pos = `${rd}.${String(s).padStart(2, "0")}`;
        // The team is in the column header, so a cell only names an owner when the pick was traded.
        // A column is the original team's slot: if that pick was traded, the cell says so (striped, "→ new owner");
        // anything in it below that line belongs to the new owner.
        const via = c.owner !== c.orig ? `<span class="db-out">→ traded to ${esc(b.names[c.owner])}</span>` : "";
        // Extra picks this column's team got from other teams in the same round, as their own cards.
        const colTeam = c.orig;
        const extraCards = b.order.map((q, qi) => ({ cell: b.cells[`${rd},${qi + 1}`], slot: qi + 1 })).filter((x) => x.cell.owner === colTeam && x.cell.orig !== colTeam)
          .map((x) => `<span class="db-xp">Draft pick<span>from ${esc(b.names[x.cell.orig])}</span></span>`).join("");
        const lostCards = (c.lost || []).map((k) => `<span class="db-k db-lost" title="No ${rd === 1 ? "1st" : "R" + rd} pick left to keep him with"><span class="db-o">${esc(k.name)}</span><span class="pos pos-${esc(k.pos)} db-kpos">${esc(k.pos)}</span></span>`).join("");
        // The box colour is the team's net position for the round: gold with keeper options, green when it still
        // has a pick to use (its own or one it got back), striped only when it has no pick at all that round.
        const hasPickRd = c.owner === colTeam || extraCards !== "";
        if (c.keepers) rows += `<td data-o="${c.owner}" data-s="${s}" data-r="${rd}" class="db-c db-kp${!hasPickRd ? " db-tr" : ""}${c.keepers.length > 1 ? " db-clash" : ""}">${via ? `<span class="db-v">${via}</span>` : ""}${(() => { const kc = (k) => `<span class="db-k"><span class="db-o">${esc(k.name)}</span><span class="pos pos-${esc(k.pos)} db-kpos">${esc(k.pos)}</span></span>`; const ks = c.keepers; return ks.map(kc).join(""); })()}${extraCards}${lostCards}</td>`;
        else rows += `<td data-o="${c.owner}" data-s="${s}" data-r="${rd}" class="db-c${!hasPickRd ? " db-tr" : c.lost ? "" : " db-open"}">${c.owner !== c.orig || c.lost ? "" : '<span class="db-xp db-xp1">Draft pick</span>'}${via ? `<span class="db-v">${via}</span>` : ""}${extraCards}${lostCards}</td>`;
      }
      rows += "</tr>";
    }
    // Team view: one team's draft round by round, with what each keeper option costs and where every pick went.
    const teamView = (o) => {
      const lines = [];
      let nPicks = 0, nKeep = 0, nClash = 0, nOpen = 0, nNone = 0;
      for (let rd = 1; rd <= C.rounds; rd++) {
        const mine = [], gone = [];
        for (let sl = 1; sl <= n; sl++) {
          const c = b.cells[`${rd},${sl}`];
          if (c.owner === o.id) mine.push({ c, pos: `${rd}.${String(sl).padStart(2, "0")}` });
          else if (c.orig === o.id) gone.push(c);
        }
        const noPick = (b.unplaced[o.id] || []).filter((k) => k.cost === rd);
        const pl = (k) => `<div class="dt-pl"><span class="pos pos-${esc(k.pos)}">${esc(k.pos)}</span><span class="dt-who"><span class="dt-nm">${esc(k.name)}</span>${k.nfl && k.pos !== "DEF" ? ` <span class="nfl">${esc(k.nfl)}</span>` : ""}</span><span class="dt-why">${k.rd === "FA" ? "undrafted pickup" : `drafted ${ordinal(k.rd)}`}${k.how === "Trade" ? " · via trade" : ""}</span></div>`;
        // This team's options for the round live in its own column's cell; show them on its first pick of the round.
        const roundKs = b.cells[`${rd},${b.order.findIndex((q) => q.id === o.id) + 1}`].keepers || [];
        mine.sort((a, b2) => (a.c.orig === o.id ? 0 : 1) - (b2.c.orig === o.id ? 0 : 1));   // own pick first
        mine.forEach((m, i) => { m.ks = i === 0 ? roundKs : []; });
        for (const { c, pos, ks } of mine) {
          nPicks++;
          if (ks.length) nKeep++; else nOpen++;
          if (ks.length > 1) nClash++;
          const from = c.orig !== o.id ? `<span class="dt-tag dt-in">from ${esc(b.names[c.orig])}</span>` : "";
          lines.push(`<div class="dt-row${ks.length > 1 ? " dt-clash" : ks.length ? " dt-keep" : " dt-open"}"><div class="dt-rd"><b>R${rd}</b></div><div class="dt-body">${from}${ks.length ? ks.map(pl).join("") : '<span class="dt-new">Draft pick: no keeper option, so this pick is used in the draft</span>'}${ks.length > 1 ? `<div class="dt-note">Clash: ${ks.length} options cost this pick. Only one can be kept here; the others need an earlier pick.</div>` : ""}</div></div>`);
        }
        // A traded-away pick and any keeper options that needed it share one row.
        const outTags = gone.map((c) => `<span class="dt-tag dt-out">own pick traded to ${esc(b.names[c.owner])}</span>`).join(" ");
        // No pick at all this round: red row, with any players who'd have needed it.
        if (!mine.length) nNone++;
        if (!mine.length && (noPick.length || gone.length)) lines.push(`<div class="dt-row dt-none"><div class="dt-rd"><b>R${rd}</b></div><div class="dt-body"><div class="dt-nopick">No pick this round</div>${outTags}${noPick.map(pl).join("")}${noPick.length ? `<div class="dt-note dt-note-x">No R${rd} pick to keep ${noPick.length > 1 ? "these players" : "this player"} with; keeping would need an earlier pick.</div>` : ""}</div></div>`);
        else if (gone.length) lines[lines.length - 1] = lines[lines.length - 1].replace('<div class="dt-body">', `<div class="dt-body">${outTags} `);
      }
      return `<div class="dt" data-team="${o.id}" hidden><div class="dt-stats"><span><b>${nPicks}</b> picks</span><span><b>${nKeep}</b> with keeper options</span><span class="dt-ok"><b>${nOpen}</b> draft picks</span>${nClash ? `<span class="dt-warn"><b>${nClash}</b> clash${nClash > 1 ? "es" : ""}</span>` : ""}${nNone ? `<span class="dt-bad"><b>${nNone}</b> round${nNone > 1 ? "s" : ""} with no pick</span>` : ""}</div>${lines.join("")}</div>`;
    };
    const teamViews = b.order.map(teamView).join("");
    // "My draft" picker: highlights one team's picks and keeper options and sums them up.
    const opts = b.order.slice().sort((x, y) => x.name.localeCompare(y.name)).map((o) => `<option value="${o.id}" data-slug="${esc(slug(o.name))}">${esc(o.name)}</option>`).join("");
    return `<section id="draft"><div class="sec-head"><h2>${esc(b.season)} draft board</h2><label class="db-pick">Team <select id="db-team"><option value="">All teams</option>${opts}</select></label></div>
      <p class="db-mobile">For the best viewing experience, use a desktop browser.</p>

      <p class="db-warn">Projected. Order is the reverse of the final standings for now: the lottery sets picks 1–6 and the playoffs set 7–10. Every keeper option is shown on the pick it would use. Slots with more than one option (orange border) are a clash: only one can be kept there, and the other would need an earlier pick.</p>
      <p class="db-info">The draft runs <b>${C.rounds} rounds</b>, one pick per round plus any extra picks you've traded for. If trades leave you with fewer than ${C.rounds} picks, your roster won't be full when the draft ends: grab the open spots from free agency once it wraps up.</p>
      ${teamViews}
      <div class="db-board"><div class="scroll db-wrap"><table class="db"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
      <div class="db-legend"><span><i class="db-sw db-sw-k"></i>Keeper option</span><span><i class="db-sw db-sw-t"></i>Pick traded away (→ who has it now)</span><span><i class="db-sw db-sw-o"></i>Draft pick (no keeper option)</span><span><i class="db-sw db-sw-x"></i>Keeper option with no pick left in that round (traded away)</span></div>
</div></section>`;
  }

  function render(m) {
    if (DRAFT_PAGE) {
      document.body.classList.add("draft-page");
      document.title = `${m.draftBoard ? m.draftBoard.season + " " : ""}Draft preview · ${m.leagueName || "League"}`;
      const h1 = document.querySelector("header h1"); if (h1 && m.draftBoard) h1.textContent = `${m.leagueName || "League"} · ${m.draftBoard.season} Draft Preview`;
      app.innerHTML = `<nav class="teams"><div class="nav-row"><a href="${HOME}">&larr; Back to the tracker</a><span class="sep" aria-hidden="true"></span><a class="info" href="${HOME}#rules">Keeper rules</a></div></nav>${m.draftBoard ? draftView(m.draftBoard) : "<p class='muted'>No draft picks set up for next season yet.</p>"}`;
      statusEl.textContent = `Live from Sleeper · updated ${new Date().toLocaleString()}`;
      wireDraft();
      return;
    }
    // Each cell shows the keeper round plus which keep it would be (small). priorKeeps stays 0 until
    // past seasons' keeper picks are read in (next season), so this year keep # = column order.
    const costCell = (c, i, r) => (c ? `<td class="num">${ordinal(c)}<span class="keep-n">${ordinal(i + 1 + (r.priorKeeps || 0))}</span></td>` : `<td class="num muted">—</td>`);
    const nav = m.teams.map((t) => `<a href="#${slug(t.person)}">${esc(t.person)}</a>`).join("");
    const f1 = (n) => (n == null ? "—" : n.toFixed(1));
    const signed = (n) => (n == null ? "—" : `<span class="${n > 0.05 ? "up" : n < -0.05 ? "down" : ""}">${n > 0.05 ? "+" : ""}${n.toFixed(1)}</span>`);
    // Rank labels: bench pts high-to-low, pts left on bench low-to-high (1st = best lineup calls).
    const rankOf = (vals, v, higherIsBetter) => 1 + vals.filter((x) => (higherIsBetter ? x > v : x < v)).length;
    const played = m.teams.filter((t) => t.g);
    const benchVals = played.map((t) => t.bench), pfVals = played.map((t) => t.pf), leftVals = played.map((t) => t.left);
    const withRank = (v, vals, hi) => { const r = rankOf(vals, v, hi); return `${f1(v)}<span class="rk${r === 1 ? " top" : ""}">${ordinal(r)}</span>`; };
    const mgrCell = (t, link = true) => `<td class="c-mgr"><span class="mk mk-${{ "*": "s", X: "x", E: "e" }[t.mark] || "n"}">${t.mark}</span>${link ? `<a href="#${slug(t.person)}">${esc(t.person)}</a>` : esc(t.person)}${t.form === "hot" ? ' <span title="Hot: last 4 weeks 10+ pts above season average">🔥</span>' : t.form === "cold" ? ' <span title="Cold: last 4 weeks 10+ pts below season average">🥶</span>' : ""}</td>`;
    const recCell = (t) => `<td class="num">${t.w}-${t.l}${t.t ? "-" + t.t : ""}</td>`;
    const standings = m.teams.map((t, i) => `<tr${i === m.playoffTeams - 1 ? ' class="cut"' : ""}><td class="num c-rank">${i + 1}</td>${mgrCell(t)}<td class="c-team">${t.noName ? `<span class="noname" tabindex="0" title="Booo, set a team name">${esc(t.team)}</span>` : esc(t.team)}</td>${recCell(t)}${m.showME ? `<td class="num">${t.me.n <= 0 ? '<span class="muted">—</span>' : t.me.kind === "magic" ? `<span class="me-m">${t.me.n}</span>` : `<span class="me-e">${t.me.n}</span>`}</td>` : ""}<td class="num">${signed(t.g ? t.pf - t.pa : null)}</td><td class="num">${signed(t.g ? t.w + t.t / 2 - t.expW : null)}</td></tr>`).join("");
    // Points tab: points for (with the gap to the team above on the same record, since points for breaks ties),
    // average with low–high, and the two bench columns.
    const sameRec = (a, b) => a && b && a.w === b.w && a.l === b.l && a.t === b.t;
    const pointsRows = m.teams.map((t, i) => {
      const above = m.teams[i - 1], below = m.teams[i + 1];
      const behind = sameRec(above, t) ? `−${f1(above.pf - t.pf)}` : sameRec(t, below) ? '<span class="pf-lead">▲ lead</span>' : "";
      // Clicking a row compares every team's points for with that team (click it again to go back).
      return `<tr class="pf-row${i === m.playoffTeams - 1 ? " cut" : ""}" data-pf="${t.pf}" data-name="${esc(t.person)}"><td class="num c-rank">${i + 1}</td>${mgrCell(t, false)}${recCell(t)}<td class="num c-pf">${t.g ? withRank(t.pf, pfVals, true) : "—"}</td><td class="num pf-behind" data-def="${esc(behind)}">${behind}</td><td class="num">${t.g ? `${f1(t.pf / t.g)}<span class="range">${f1(t.lo)}–${f1(t.hi)}</span>` : "—"}</td><td class="num">${t.g ? withRank(t.bench, benchVals, true) : "—"}</td><td class="num">${t.g ? withRank(t.left, leftVals, false) : "—"}</td></tr>`;
    }).join("");
    const bump = rankChart(m);
    const POS_ORDER = ["QB", "RB", "WR", "TE", "K", "DEF"];
    const posSummary = (rows) => {
      const n = {};
      rows.forEach((r) => { n[r.pos] = (n[r.pos] || 0) + 1; });
      const order = POS_ORDER.concat(Object.keys(n).filter((p) => !POS_ORDER.includes(p)));
      const parts = order.filter((p) => n[p]).map((p) => `<span><span class="pos pos-${esc(p)}">${esc(p)}</span> ${n[p]}</span>`).join("");
      return `<div class="pos-sum">${parts}<span class="total">${rows.length} players</span></div>`;
    };
    const teamSections = m.teams.map((t) => `
      <section class="team" id="${slug(t.person)}" data-rid="${t.id}">
        <h2>${esc(t.person)} <span class="sub">${esc(t.team)} · ${t.w}-${t.l}${t.t ? "-" + t.t : ""} · @${esc(t.user)}</span>${t.curDraftBadge ? ` <span class="draft-badge cur">${esc(t.curDraftBadge)}</span>` : ""}${t.draftBadge ? ` <span class="draft-badge${t.draftBadge.exact ? " exact" : ""}">${esc(t.draftBadge.text)}</span>` : ""}</h2>
        <div class="scroll"><table>
          <thead><tr><th>Player</th><th>Pos</th><th>How acquired</th><th class="num">Drafted</th>${C.keeperSeasons.map((s, i) => `<th class="num">${s}</th>`).join("")}</tr></thead>
          <tbody>${t.rows.map((r) => `<tr><td>${esc(r.name)}${r.team && r.pos !== "DEF" ? `<span class="nfl">${esc(r.team)}</span>` : ""}${r.ir ? ' <span class="tag">IR</span>' : ""}</td><td><span class="pos pos-${esc(r.pos)}">${esc(r.pos)}</span></td><td>${esc(r.how)}</td><td class="num">${r.rd === "FA" ? `Undrafted<span class="keep-n">${esc(m.season)}</span>` : `${ordinal(r.rd)}<span class="keep-n">${esc(m.draftYear)}</span>`}</td>${r.costs.map((c, i) => costCell(c, i, r)).join("")}</tr>`).join("")}</tbody>
        </table></div>
        ${posSummary(t.rows)}
        <h3>Draft pick trades</h3>
        ${t.pickRows.length ? `<div class="scroll"><table class="picks"><thead><tr><th>Season</th><th class="num">Round</th><th class="num"># of picks</th><th>Details</th></tr></thead><tbody>${t.pickRows.map((p) => `<tr><td>${p.season}</td><td class="num">${ordinal(p.rd)}</td><td class="num${p.n === 0 ? " muted" : ""}">${p.n}</td><td>${esc(p.detail)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">No draft-pick trades. One pick in every round.</p>`}
      </section>`).join("");
    // Whole season, newest first, with a green divider wherever the moves cross into an earlier week.
    // By default only the latest two weeks show; "Show full season" reveals the rest.
    const latestWeek = Math.max(0, ...m.recent.map((r) => r.week || 0));
    const isOld = (r) => (r.week || 0) < latestWeek - 1;
    const hasOld = m.recent.some(isOld);
    const recent = m.recent.map((r, i) => {
      const prev = m.recent[i - 1];
      const old = isOld(r) ? ' data-old="1"' : "";
      const divider = i === 0 ? (r.week ? `<li class="wk">Week ${r.week}</li>` : "")
        : prev.week !== r.week && r.week ? `<li class="wk"${old}>End of week ${r.week}</li>${m.weekSummary[r.week] ? `<li class="wk-sum"${old}>${m.weekSummary[r.week]}</li>` : ""}` : "";
      return `${divider}<li${old}><span class="sub">${esc(r.when)} · ${r.kind}</span><br>${r.lines.join("<br>")}</li>`;
    }).join("");
    const rules = C.rulesText.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join("");

    app.innerHTML = `
      <nav class="teams"><div class="nav-row">${nav}<span class="sep sep-main" aria-hidden="true"></span><a class="info" href="#rules">Keeper rules</a><span class="sep" aria-hidden="true"></span><a class="info" href="rules.html">Full league rules</a><span class="sep" aria-hidden="true"></span><a class="info" href="https://ordinarygentlemen.pages.dev/">League history</a></div></nav>
      ${m.playoffs && m.playoffs.banner ? championBanner(m.playoffs.banner) : ""}
      ${m.playoffs && m.playoffs.poo ? pooBanner(m.playoffs.poo) : ""}
      ${m.ticker ? tickerView(m.ticker) : ""}
      ${m.alerts.length ? `<section class="alerts"><h2>Lineup alerts <span class="sub">· Week ${m.curWeek}</span></h2>${m.alerts.map((a) => `<div class="alert"><b>${esc(a.who)}</b> ${a.text}</div>`).join("")}</section>` : ""}
      ${m.playoffs ? playoffsView(m.playoffs, m.ticker) : ""}
      <section id="standings">
        <div class="sec-head"><h2>Standings</h2>${bump ? scheduleControls(m) : ""}${bump ? `<div class="seg" role="tablist"><button type="button" class="on" data-view="table">Table</button><button type="button" data-view="points">Points</button><button type="button" data-view="schedule">Schedule</button><button type="button" data-view="chart">By week</button><button type="button" data-view="results">Results</button></div>` : ""}</div>
        <div data-pane="table"><div class="scroll"><table class="standings"><thead><tr><th class="num c-rank">#</th><th class="c-mgr">Manager</th><th class="c-team">Team</th><th class="num">Record</th>${m.showME ? '<th class="num" title="Magic / elimination number">M/E #<sup class="fn">1</sup></th>' : ""}<th class="num">Diff</th><th class="num">Luck<sup class="fn">2</sup></th></tr></thead><tbody>${standings}</tbody></table></div>
        <p class="note mk-legend"><span><b class="mk mk-s">*</b>Clinched top seed</span><span><b class="mk mk-x">X</b>Clinched playoff spot</span><span><b class="mk mk-e">E</b>Eliminated</span>${m.weeks >= 4 ? "<span>🔥 / 🥶 Last 4 weeks 10+ pts above / below season average</span>" : ""}</p>
        <ol class="footnotes">
          ${m.showME ? `<li value="1"><b>M/E #:</b> <span class="me-m">green</span> = your wins (or losses by the first team out) until you clinch; <span class="me-e">orange</span> = your losses (or wins by the ${ordinal(m.playoffTeams)}-place team) until you're out. Both teams' results count, so it can be higher than your games left.</li>` : ""}
          <li value="2"><b>Luck:</b> actual wins minus expected wins, based on how many teams your score would have beaten each week. Positive = record better than your scoring.</li>
        </ol></div>
        ${bump ? `<div data-pane="points" hidden><div class="scroll"><table class="pts"><thead><tr><th class="num c-rank">#</th><th class="c-mgr">Manager</th><th class="num">Record</th><th class="num">Points for</th><th class="num pf-head">Behind<sup class="fn">1</sup></th><th class="num">Avg (low–high)</th><th class="num">Bench pts<sup class="fn">2</sup></th><th class="num">Pts left on bench<sup class="fn">3</sup></th></tr></thead><tbody>${pointsRows}</tbody></table></div>
        <ol class="footnotes">
          <li value="1"><b>Behind:</b> points for behind the team above with the same record (points for breaks ties). <span class="pf-lead">▲ lead</span> = most points for among teams tied on record. Click or tap a team to compare everyone's points for with theirs; click it again to go back.</li>
          <li value="2"><b>Bench pts:</b> total points scored by players on the bench.</li>
          <li value="3"><b>Pts left on bench:</b> extra points your best possible lineup would have scored.</li>
        </ol></div>` : ""}
        ${bump ? `<div data-pane="chart" hidden>${bump}<p class="note">Rank after each week, by record then points for. Hover or tap a line to see that team's record each week.</p></div>` : ""}
        ${bump ? `<div data-pane="results" hidden>${resultsGrid(m)}</div>` : ""}
        ${bump ? `<div data-pane="schedule" hidden>${scheduleView(m)}</div>` : ""}
      </section>
      <section id="moves"><div class="sec-head"><h2>Recent moves</h2>${hasOld ? '<label class="show-all"><input type="checkbox" id="moves-all"> Show full season</label>' : ""}</div><ul class="moves">${recent || "<li class='muted'>No moves yet.</li>"}</ul></section>
      ${m.playoffs && C.pickSeasons.length ? `<a class="draft-banner" href="draft/"><span><b>${esc(C.pickSeasons[0])} draft preview</b> · every team's picks and keeper options</span><span aria-hidden="true">&rarr;</span></a>` : ""}
      ${teamSections}
      <section id="rules"><h2>Keeper rules</h2><p><a href="rules.html">Read the full league rules &rarr;</a></p><p class="sub">Keeper costs show the round needed for each consecutive keep. "—" means the player can't be kept that year. Collisions (two keepers in one round) and traded-away picks can push a keeper to an earlier round; this page shows the base cost only.</p><table><tbody>${rules}</tbody></table></section>`;
    statusEl.textContent = `Live from Sleeper · updated ${new Date().toLocaleString()}`;
    wireStandingsToggle();
    const consBox = document.getElementById("pm-cons-box");
    if (consBox) consBox.addEventListener("change", () => { document.getElementById("pm-cons").hidden = !consBox.checked; });
    const allBox = document.getElementById("moves-all");
    if (allBox) allBox.addEventListener("change", () => document.querySelector("ul.moves").classList.toggle("full", allBox.checked));
    // The page is built after the data loads, so a link like ../#rules (from the draft page) arrives before the
    // section exists; jump to it once it's there.
    if (location.hash.length > 1) {
      const h = decodeURIComponent(location.hash.slice(1));
      // Old links used #team-<roster id>; send them to the team's new #name anchor.
      const old = /^team-(\d+)$/.exec(h);
      const el = old ? document.querySelector(`section.team[data-rid="${old[1]}"]`) : document.getElementById(h);
      if (el) el.scrollIntoView();
    }
  }

  load().then((d) => render(build(d))).catch((e) => {
    console.error(e);
    statusEl.textContent = `Couldn't load from Sleeper: ${e.message}. Try refreshing.`;
  });
})();
