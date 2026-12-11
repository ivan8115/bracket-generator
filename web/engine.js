/* Tournament engine: pools, brackets and the court schedule.
 * Plain script with no dependencies. Browser: window.Engine. Node: require().
 *
 * A "slot" is one side of a match:
 *   {kind:'team',  name, seed}          a known team
 *   {kind:'place', pool, rank}          "2nd in Pool A"
 *   {kind:'from',  game, res:'W'|'L'}   winner or loser of another game
 */
(function (root) {
'use strict';

const LETTERS = 'ABCDEFGH';
const MAX_TEAMS = 32;

const REST = 99;                         // "everyone else" for the silver bracket

const DEFAULTS = {
  title: '', subtitle: '', teams: [],
  hat: false, hatTeams: 12, players: 2,    // hat draw: players draw numbers into Team 1 to hatTeams
  drawAt: '', arrive: '', arriveNote: '',  // optional times before the first game, for the player plan
  planLost: true,                      // put "if we lose a court" on the player plan
  format: 'pools+playoffs',            // 'pools+playoffs' | 'bracket' | 'pools'
  pools: 2, poolFill: 'snake',         // 'snake' | 'list'
  poolGames: 3,                        // games per team in pool play, 0 = play everyone
  advance: 3,                          // top finishers per pool in the gold bracket, 0 = everyone
  silver: REST,                        // next finishers per pool in the silver bracket, 0 = no silver
  poolCourts: true,                    // keep each pool on its own court(s)
  playoff: 'single',                   // 'single' | 'double' (double until the semifinals)
  poolPoints: 11, poolMinutes: 15,
  playoffPoints: 21, playoffMinutes: 30,
  final: 'best3', finalMinutes: 80,    // 'best3' (21, 21, 15) or one set to '25' | '21' | '15' | '11'
  courts: 2, rest: 0, breakMinutes: 15,
  start: '09:00', end: '',             // end is optional: the time everything has to be done by
  changes: [],                         // [{at:'11:00', courts:1}] while the day is running
};

/** Usual length of a match, changeover included. A starting guess people can edit. */
const MINUTES = { 11: 15, 15: 20, 21: 30, 25: 35, best3: 80 };

/* ---------- small helpers ---------- */

const toMin = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const clock = t => {
  const m = ((t % 1440) + 1440) % 1440, h = Math.floor(m / 60);
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const ordinal = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

/** Small seeded generator, so the same inputs always give the same schedule. */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 1,8,4,5,2,7,3,6: top seeds can only meet as late as possible. */
function seedOrder(size) {
  let o = [1];
  while (o.length < size) { const n = o.length * 2 + 1; o = o.flatMap(s => [s, n - s]); }
  return o;
}

/* ---------- settings ---------- */

/** The teams that actually play: typed names, or Team 1 to n for a hat draw (pools then fill in number order). */
function effective(c) {
  if (!c.hat) return c;
  return { ...c, teams: Array.from({ length: c.hatTeams }, (_, i) => `Team ${i + 1}`), poolFill: 'list' };
}

function to24(s) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*([AaPp])[Mm]\s*$/.exec(s);
  if (m) return `${String(+m[1] % 12 + (/p/i.test(m[3]) ? 12 : 0)).padStart(2, '0')}:${m[2]}`;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : null;
}

/** Accepts this app's saved file and the original tournament_config.json. */
function readConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('That file is not a tournament file.');
  if (Array.isArray(raw.seeded_teams)) {
    const days = Object.keys(raw.day_times || {}).sort((a, b) => a - b)
      .map(k => ({ start: to24(String(raw.day_times[k][0])), end: to24(String(raw.day_times[k][1])) }));
    const m = raw.match_duration_minutes;
    raw = { teams: raw.seeded_teams, courts: raw.num_courts, days, playoffMinutes: m, finalMinutes: m, final: '21', format: 'bracket', playoff: 'double' };
  } else if (!Array.isArray(raw.teams)) throw new Error('That file has no team list.');

  const c = structuredClone(DEFAULTS);
  const int = (k, lo, hi) => {
    const v = Math.round(Number(raw[k]));
    if (raw[k] !== undefined && raw[k] !== null && Number.isFinite(v)) c[k] = Math.min(hi, Math.max(lo, v));
  };
  const pick = (k, opts) => { if (opts.includes(raw[k])) c[k] = raw[k]; };
  for (const k of ['title', 'subtitle']) if (raw[k] != null) c[k] = String(raw[k]).slice(0, 120);
  if (typeof raw.poolCourts === 'boolean') c.poolCourts = raw.poolCourts;
  for (const k of ['hat', 'planLost']) if (typeof raw[k] === 'boolean') c[k] = raw[k];
  int('hatTeams', 2, MAX_TEAMS); int('players', 1, 8);
  for (const k of ['drawAt', 'arrive']) c[k] = raw[k] ? to24(String(raw[k])) || '' : '';
  if (raw.arriveNote != null) c.arriveNote = String(raw.arriveNote).slice(0, 120);
  c.teams = raw.teams.map(t => String(t).trim().slice(0, 60)).filter(Boolean);
  int('pools', 1, 8); int('poolGames', 0, 20); int('advance', 0, 12); int('silver', 0, REST); int('courts', 1, 12);
  int('poolMinutes', 5, 240); int('playoffMinutes', 5, 240); int('finalMinutes', 5, 240); int('rest', 0, 120); int('breakMinutes', 0, 240);
  pick('format', ['pools+playoffs', 'bracket', 'pools']);
  pick('poolFill', ['snake', 'list']);
  pick('playoff', ['single', 'double']);
  pick('poolPoints', [11, 15, 21]); pick('playoffPoints', [11, 15, 21]); pick('final', ['best3', '25', '21', '15', '11']);
  const day = Array.isArray(raw.days) && raw.days[0] || raw;      // older files had a list of days
  c.start = to24(String(day.start)) || c.start;
  c.end = to24(String(day.end)) || '';
  if (Array.isArray(raw.changes)) c.changes = raw.changes.slice(0, 6)
    .map(x => ({ at: to24(String(x?.at)), courts: Math.min(12, Math.max(1, Math.round(Number(x?.courts)) || 1)) })).filter(x => x.at);
  return c;
}

/** Everything that stops a plan from being made, in plain words. */
function problems(c) {
  c = effective(c);
  const out = [], n = c.teams.length;
  if (n < 2) out.push('Add at least two teams.');
  if (n > MAX_TEAMS) out.push(`This handles up to ${MAX_TEAMS} teams. You have ${n}.`);
  const seen = new Map();
  for (const t of c.teams) { const k = t.toLowerCase(); if (seen.has(k)) out.push(`“${t}” is listed twice. Give each team its own name.`); seen.set(k, 1); }
  if (c.format !== 'bracket') {
    if (n >= 2 && n < 3) out.push('Pool play needs at least 3 teams.');
    else if (n >= 3 && Math.floor(n / c.pools) < 3) {
      const m = Math.floor(n / 3);
      out.push(`${n} teams can fill at most ${m} pool${m > 1 ? 's' : ''} of 3 or more. Use fewer pools.`);
    }
  }
  if (c.end && toMin(c.end) <= toMin(c.start)) out.push('The time you have to be done by is before the start.');
  for (const [k, what] of [['arrive', 'arrival'], ['drawAt', 'draw']]) if (c[k] && (k === 'arrive' || c.hat) && toMin(c[k]) > toMin(c.start)) out.push(`The ${what} time is after the first game.`);
  if (c.changes.some(x => toMin(x.at) < toMin(c.start))) out.push('A court change is set for before the start. Move it later, or change the number of courts.');
  if (!out.length && c.format !== 'pools') for (const cup of cups(c, c.format === 'bracket' ? [] : makePools(c))) {
    const e = cup.entrants.length, name = cup.cup ? `${cup.cup} bracket` : 'playoffs';
    if (e < 2) out.push(cup.cup === 'silver' ? `The silver bracket has ${e ? 'only one team' : 'no teams left for it'}. Send fewer teams to gold, or turn silver off.` : 'At least two teams have to reach the playoffs.');
    else if (c.playoff === 'double' && e < 5) out.push(`Double elimination needs at least 5 teams in the ${name}. You have ${e}. Use single elimination or let more teams through.`);
  }
  return out;
}

/* ---------- pools ---------- */

function makePools(c) {
  const k = c.pools, pools = Array.from({ length: k }, (_, i) => ({ name: LETTERS[i], teams: [] }));
  const slot = (name, i) => ({ kind: 'team', name, seed: i + 1 });
  if (c.poolFill === 'list') {
    const base = Math.floor(c.teams.length / k), extra = c.teams.length % k;
    let at = 0;
    pools.forEach((p, i) => { const n = base + (i < extra ? 1 : 0); p.teams = c.teams.slice(at, at + n).map((t, j) => slot(t, at + j)); at += n; });
  } else {
    c.teams.forEach((t, i) => { const row = Math.floor(i / k), col = i % k; pools[row % 2 ? k - 1 - col : col].teams.push(slot(t, i)); });
  }
  return pools;
}

/**
 * Games for one pool. `each` is how many every team plays; 0 means everyone
 * plays everyone. Opponents repeat only once a team has met them all. With an
 * odd pool and an odd `each` the numbers can't come out even, so one team plays
 * one extra game.
 */
function poolGames(teams, each) {
  const n = teams.length, pairs = [];
  const add = (x, y) => pairs.push(x.seed < y.seed ? [x, y] : [y, x]);
  const circle = rounds => {                             // each round, every team plays once (one sits out if odd)
    let a = n % 2 ? [...teams, null] : [...teams];
    const k = a.length;
    for (let r = 0; r < rounds; r++) {
      for (let i = 0; i < k / 2; i++) if (a[i] && a[k - 1 - i]) add(a[i], a[k - 1 - i]);
      a = [a[0], a[k - 1], ...a.slice(1, k - 1)];
    }
  };
  let left = Math.min(each || n - 1, 2 * (n - 1));
  while (left >= n - 1) { circle(n % 2 ? n : n - 1); left -= n - 1; }
  if (left && n % 2 === 0) circle(left);
  else if (left) {
    const ring = (d, upTo) => { for (let i = 0; i < upTo; i++) add(teams[i], teams[(i + d) % n]); };
    let d = (n - 1) / 2;
    for (; left >= 2; left -= 2) ring(d--, n);
    if (left) { for (let i = 0; i + 1 < n; i += 2) add(teams[i], teams[i + 1]); add(teams[n - 2], teams[n - 1]); }
  }
  return pairs.map(([a, b], i) => ({ round: Math.floor(i / Math.floor(n / 2)), a, b }));
}

/**
 * Bracket seeds from pool finishes `from` to `to`. The best finish in every
 * pool comes first, then the next, and so on. Within a finish, teams are swapped so that two from
 * the same pool meet as late as possible.
 */
function qualifiers(pools, from, to) {
  const most = Math.max(...pools.map(p => p.teams.length));
  const seeds = [], tiers = [];
  for (let r = from; r <= Math.min(to, most); r++) {
    const t = pools.filter(p => p.teams.length >= r).map(p => ({ kind: 'place', pool: p.name, rank: r }));
    tiers.push([seeds.length, t.length]);
    seeds.push(...t);
  }
  let size = 1; while (size < seeds.length) size *= 2;
  const pos = []; seedOrder(size).forEach((s, i) => { pos[s - 1] = i; });
  const cost = () => {
    let sum = 0;
    for (let i = 0; i < seeds.length; i++) for (let j = i + 1; j < seeds.length; j++) if (seeds[i].pool === seeds[j].pool) {
      let a = pos[i], b = pos[j], round = 0;
      while (a !== b) { a >>= 1; b >>= 1; round++; }
      sum += size ** 2 / 4 ** round;
    }
    return sum;
  };
  for (let best = cost(), better = true; better;) {
    better = false;
    for (const [at, len] of tiers.slice(1)) for (let i = at; i < at + len; i++) for (let j = i + 1; j < at + len; j++) {
      [seeds[i], seeds[j]] = [seeds[j], seeds[i]];
      const now = cost();
      if (now < best - 1e-9) { best = now; better = true; } else [seeds[i], seeds[j]] = [seeds[j], seeds[i]];
    }
  }
  return seeds;
}

/** The brackets to play and who starts in each. */
function cups(c, pools) {
  if (!pools.length) return [{ cup: '', entrants: c.teams.map((name, i) => ({ kind: 'team', name, seed: i + 1 })) }];
  const gold = c.advance || REST;
  if (!c.silver) return [{ cup: '', entrants: qualifiers(pools, 1, gold) }];
  return [{ cup: 'gold', entrants: qualifiers(pools, 1, gold) }, { cup: 'silver', entrants: qualifiers(pools, gold + 1, gold + c.silver) }];
}

/* ---------- brackets ---------- */

const REORDER = [
  a => a,
  a => [...a].reverse(),
  a => [...a.slice(a.length / 2), ...a.slice(0, a.length / 2)],
  a => [...a.slice(0, a.length / 2).reverse(), ...a.slice(a.length / 2).reverse()],
];

/**
 * Builds the games for any field size. Byes go to the top seeds.
 * `drops` picks, for each later winners round, how its losers are spread over
 * the losers bracket.
 */
function bracketGames(entrants, double, drops, prefix = '') {
  let size = 2; while (size < entrants.length) size *= 2;
  const games = [];
  const play = (side, round, pos, a, b) => {           // a missing side is a bye
    if (!a || !b) return { w: a || b || null, l: null };
    const g = { id: `${prefix}${side}${round}-${pos}`, stage: 'playoff', side, round, pos, a, b };
    games.push(g);
    return { w: { kind: 'from', game: g.id, res: 'W' }, l: { kind: 'from', game: g.id, res: 'L' } };
  };
  const level = (side, round, list) => {
    const w = [], l = [];
    for (let i = 0; i < list.length; i += 2) { const r = play(side, round, i / 2, list[i], list[i + 1]); w.push(r.w); l.push(r.l); }
    return { w, l };
  };
  let cur = seedOrder(size).map(s => entrants[s - 1] || null);
  if (!double) {
    for (let r = 1; cur.length > 1; r++) cur = level('W', r, cur).w;
    const last = games.length ? Math.max(...games.map(g => g.round)) : 0;
    for (const g of games) if (g.round >= last - 1 && last > 1 || g.round === last) g.side = 'F';
    return games;
  }
  const fallen = [];
  for (let r = 1; cur.length > 2; r++) { const x = level('W', r, cur); cur = x.w; fallen.push(x.l); }
  let round = 1, low = level('L', round++, fallen[0]).w;
  for (let r = 1; r < fallen.length; r++) {
    const d = REORDER[r === fallen.length - 1 ? 1 : drops[r - 1] ?? 0](fallen[r]);
    low = level('L', round++, low.flatMap((x, i) => [x, d[i]])).w;
    if (r < fallen.length - 1) low = level('L', round++, low).w;
  }
  const semi = level('F', 1, [cur[0], low[0], cur[1], low[1]]).w;
  level('F', 2, semi);
  return games;
}

/**
 * How often, and how soon, teams are made to replay each other. The first run
 * has every better seed winning and counts extra: it is the likeliest result.
 */
function rematchCost(games, seedOf) {
  const rnd = random(7), runs = 150;
  let cost = 0;
  for (let n = 0; n < runs; n++) {
    const res = {}, met = new Map(), last = {}, weight = n ? 1 : runs / 2;
    for (const g of games) {
      const [x, y] = [g.a, g.b].map(s => s.kind === 'from' ? res[s.game][s.res] : seedOf(s));
      const key = Math.min(x, y) * 100 + Math.max(x, y);
      if (met.has(key)) cost += weight * (last[x] === met.get(key) || last[y] === met.get(key) ? 3 : 1);
      met.set(key, g.id); last[x] = last[y] = g.id;
      const xWins = n ? rnd() < (x < y ? 0.65 : 0.35) : x < y;
      res[g.id] = { W: xWins ? x : y, L: xWins ? y : x };
    }
  }
  return cost / runs;
}

function makeBracket(entrants, mode, cup = '') {
  const double = mode === 'double', prefix = cup && `${cup}-`;
  let games = bracketGames(entrants, double, [], prefix);
  if (double) {
    let size = 2; while (size < entrants.length) size *= 2;
    const free = Math.max(0, Math.log2(size) - 3), seedOf = s => entrants.indexOf(s) + 1;
    let best = Infinity;
    for (let i = 0; i < 4 ** free; i++) {
      const g = bracketGames(entrants, true, Array.from({ length: free }, (_, k) => Math.floor(i / 4 ** k) % 4), prefix);
      const cost = rematchCost(g, seedOf);
      if (cost < best) { best = cost; games = g; }
    }
  }
  nameRounds(games, double, entrants.length);
  for (const g of games) g.cup = cup;
  return games;
}

function nameRounds(games, double, n) {
  for (const side of ['W', 'L', 'F']) {
    const rounds = [...new Set(games.filter(g => g.side === side).map(g => g.round))].sort((a, b) => a - b);
    for (const g of games) if (g.side === side) {
      const i = rounds.indexOf(g.round), fromEnd = rounds.length - i;
      g.col = i;
      if (side === 'F') g.label = fromEnd === 1 ? 'Final' : 'Semifinal';
      else if (double) g.label = `${side === 'W' ? 'Winners' : 'Losers'} round ${i + 1}`;
      else {
        const full = 2 ** (fromEnd + 1);                 // games in a full round here
        g.label = i === 0 && n < full * 2 ? 'Opening round' : fromEnd === 1 ? 'Quarterfinal' : `Round of ${full * 2}`;
      }
    }
  }
}

/* ---------- schedule ---------- */

const feeders = g => [g.a, g.b].filter(s => s.kind === 'from').map(s => s.game);
const isFinale = g => g.label === 'Final' && g.cup !== 'silver';

/** How many courts are open at a time, and when that changes. */
function openCourts(c, changes = c.changes) {
  const steps = [{ t: -Infinity, n: c.courts }, ...changes.map(x => ({ t: toMin(x.at), n: x.courts })).sort((a, b) => a.t - b.t)];
  return { at: t => steps.filter(x => x.t <= t).at(-1).n, times: steps.slice(1).map(x => x.t), most: Math.max(...steps.map(x => x.n)) };
}

/**
 * Plays the day through. Whenever a court is open, a game whose teams are there
 * and rested goes on it. With `rank` (a Map of id to number) the lowest number
 * goes first; without it, the most urgent game does, which is how the order of
 * play is worked out to begin with. The main final always goes on last.
 */
function runDay(games, c, { minutes, open, rank, rnd, noise = 0 }) {
  const byId = new Map(games.map(g => [g.id, g])), tail = new Map();
  const next = new Map(games.map(g => [g.id, []]));
  for (const g of games) for (const f of feeders(g)) next.get(f).push(g.id);
  const chain = id => {
    if (!tail.has(id)) tail.set(id, minutes(byId.get(id)) + Math.max(0, ...next.get(id).map(chain)));
    return tail.get(id);
  };
  games.forEach(g => chain(g.id));
  const left = {};                                        // pool games each team still has to play
  for (const g of games) if (g.stage === 'pool') for (const s of [g.a, g.b]) left[s.name] = (left[s.name] || 0) + 1;

  const start = toMin(c.start), free = Array(open.most).fill(start), ends = new Map(), lastEnd = {}, placed = new Map();
  let todo = [...games], poolLeft = games.filter(g => g.stage === 'pool').length, poolDone = -Infinity, t = start;
  const hasPools = poolLeft > 0, jitter = new Map(games.map(g => [g.id, rnd ? rnd() * noise : 0]));
  const mayUse = (g, court) => {                           // a pool keeps its court only while every court is there
    if (g.stage !== 'pool' || !c.poolCourts || open.at(t) !== c.courts) return true;
    const i = LETTERS.indexOf(g.pool);
    return c.pools >= c.courts ? court === i % c.courts : court % c.pools === i;
  };
  const arrival = g => Math.max(...[g.a, g.b].map(s =>     // when both sides are off their last court
    s.kind === 'from' ? ends.get(s.game) ?? Infinity : s.kind === 'team' ? lastEnd[s.name] ?? -Infinity : -Infinity));
  const readyAt = g => {
    if (isFinale(g) && todo.length > 1) return Infinity;
    const at = arrival(g) + c.rest;
    if (g.stage === 'pool' || !hasPools) return at;
    return poolLeft ? Infinity : Math.max(at, poolDone + Math.max(c.rest, c.breakMinutes));
  };
  const score = g => {
    if (rank) return -rank.get(g.id);
    const waited = Math.min(90, t - Math.max(arrival(g), start - 60));
    const urgency = g.stage === 'pool' ? Math.max(left[g.a.name], left[g.b.name]) * 22 - g.round * 3 : chain(g.id);
    return urgency + waited * 0.6 - (waited < 1 ? 25 : 0) + jitter.get(g.id);
  };
  while (todo.length) {
    for (let court = 0; court < open.at(t); court++) {
      if (free[court] > t) continue;
      let best = null, top = -Infinity;
      for (const g of todo) {
        if (!mayUse(g, court) || readyAt(g) > t) continue;
        const x = score(g);
        if (x > top) { top = x; best = g; }
      }
      if (!best) continue;
      const end = t + minutes(best);
      placed.set(best.id, { start: t, end, court: court + 1 });
      free[court] = end; ends.set(best.id, end);
      for (const s of [best.a, best.b]) if (s.kind === 'team') { lastEnd[s.name] = end; if (best.stage === 'pool') left[s.name]--; }
      if (best.stage === 'pool') { poolLeft--; poolDone = Math.max(poolDone, end); }
      todo = todo.filter(g => g !== best);
    }
    if (!todo.length) break;
    const soon = Math.min(...[...free, ...open.times, ...todo.map(readyAt)].filter(x => x > t && Number.isFinite(x)));
    if (!Number.isFinite(soon)) throw new Error('A game could not be placed.');
    t = soon;
  }
  return placed;
}

const finishOf = at => Math.max(...[...at.values()].map(p => p.end));

/** Gap before each side's game, in minutes. First games of the day have none. */
function restGaps(games, at) {
  const last = {}, poolEnd = {}, out = [];
  for (const g of [...games].sort((x, y) => at.get(x.id).start - at.get(y.id).start)) {
    const p = at.get(g.id);
    for (const s of [g.a, g.b]) {
      const prev = s.kind === 'from' ? at.get(s.game).end : s.kind === 'team' ? last[s.name] : poolEnd[s.pool];
      if (prev !== undefined) out.push(p.start - prev);
    }
    for (const s of [g.a, g.b]) if (s.kind === 'team') last[s.name] = p.end;
    if (g.stage === 'pool') poolEnd[g.pool] = Math.max(poolEnd[g.pool] || 0, p.end);
  }
  return out;
}
const backToBack = (games, at) => restGaps(games, at).filter(x => x < 1).length;

/**
 * The order of play, as game numbers 1 to n. One list has to work however many
 * courts are open, so each candidate is judged both on the planned courts and
 * on a single one. It is worked out with standard match lengths, not the ones
 * entered, so changing lengths, the start time or the courts during the day
 * never renumbers a game that is already on a printed sheet.
 */
function orderOfPlay(games, c, tries) {
  const usual = g => g.stage === 'pool' ? 15 : isFinale(g) ? 80 : 30;
  const fixed = { ...c, start: '09:00', breakMinutes: 15 };
  const all = openCourts(fixed, []), one = openCourts({ ...fixed, courts: 1 }, []);
  let best = null;
  for (let i = 0; i < tries; i++) {
    // Vary how much the long final pulls its own bracket forward.
    const draft = g => isFinale(g) ? [80, 30, 5][i % 3] : usual(g);
    const at = runDay(games, fixed, { minutes: draft, open: all, rnd: random(i + 1), noise: i ? 10 + (i % 5) * 12 : 0 });
    const spot = g => 'WLF'.indexOf(g.side) * 1e4 + g.round * 100 + g.pos;
    const order = [...games].sort((x, y) => isFinale(x) - isFinale(y) || at.get(x.id).start - at.get(y.id).start
      || (x.stage === 'pool' ? at.get(x.id).court - at.get(y.id).court : x.cup < y.cup ? -1 : x.cup > y.cup ? 1 : spot(x) - spot(y)));
    const rank = new Map(order.map((g, n) => [g.id, n + 1]));
    const two = c.courts > 1 ? runDay(games, fixed, { minutes: usual, open: all, rank }) : at;
    const solo = runDay(games, { ...fixed, courts: 1 }, { minutes: usual, open: one, rank });
    const long = restGaps(games, two).reduce((s, x) => s + Math.max(0, x - 60), 0);
    const cost = finishOf(two) + backToBack(games, two) * 6 + backToBack(games, solo) * 5 + long * 0.05;
    if (!best || cost < best.cost) best = { rank, cost };
  }
  return best.rank;
}

/* ---------- the whole plan ---------- */

function build(c) {
  const pools = c.format === 'bracket' ? [] : makePools(c), games = [];
  for (const p of pools) poolGames(p.teams, c.poolGames).forEach((m, i) =>
    games.push({ id: `P${p.name}-${i}`, stage: 'pool', pool: p.name, round: m.round, a: m.a, b: m.b, label: `Pool ${p.name}` }));
  const brackets = c.format === 'pools' ? [] : cups(c, pools);
  for (const b of brackets) games.push(...makeBracket(b.entrants, c.playoff, b.cup));
  for (const g of games) {
    const last = isFinale(g);
    g.minutes = g.stage === 'pool' ? c.poolMinutes : last ? c.finalMinutes : c.playoffMinutes;
    g.sets = last && c.final === 'best3' ? 3 : 1;
    g.to = g.sets === 3 ? 'Best of 3' : `To ${g.stage === 'pool' ? c.poolPoints : last ? c.final : c.playoffPoints}`;
    if (g.cup) g.title = `${g.cup === 'gold' ? 'Gold' : 'Silver'} ${g.label.toLowerCase()}`; else g.title = g.label;
  }
  return { pools, games, brackets };
}

function plan(c, tries = 60) {
  c = effective(c);
  const bad = problems(c);
  if (bad.length) return { ok: false, problems: bad };
  const { pools, games, brackets } = build(c), rank = orderOfPlay(games, c, tries);
  for (const g of games) g.no = rank.get(g.id);
  games.sort((x, y) => x.no - y.no);
  for (const g of games) for (const x of [g.a, g.b]) if (x.kind === 'from') x.no = rank.get(x.game);

  const day = (courts, changes, minutes = g => g.minutes) => {
    const k = { ...c, courts }, at = runDay(games, k, { minutes, open: openCourts(k, changes), rank });
    return { at, finish: finishOf(at) };
  };
  const now = day(c.courts, c.changes), solo = c.courts > 1 ? day(1, []) : null;
  for (const g of games) { Object.assign(g, now.at.get(g.id)); if (solo) g.solo = solo.at.get(g.id).start; }

  // The main final belongs on court 1 if it starts alongside another game there.
  const last = games.at(-1), other = games.find(g => g !== last && isFinale(last) && g.start === last.start && g.court === 1);
  if (other) [last.court, other.court] = [1, last.court];

  const played = {};
  for (const g of games) if (g.stage === 'pool') for (const s of [g.a, g.b]) played[s.name] = (played[s.name] || 0) + 1;
  const counts = Object.values(played), usual = counts.length ? Math.min(...counts) : 0;
  const inBrackets = brackets.reduce((s, b) => s + b.entrants.length, 0);
  const gaps = restGaps(games, now.at), limit = c.end ? toMin(c.end) : Infinity;
  return {
    ok: true, config: c, pools, games, brackets, day,
    finish: now.finish, limit, late: Math.max(0, now.finish - limit), solo: solo && solo.finish,
    tight: gaps.filter(x => x < 1).length, soloTight: solo ? backToBack(games, solo.at) : 0,
    shortestRest: gaps.length ? Math.min(...gaps) : null,
    guaranteed: usual + (inBrackets === c.teams.length ? (c.playoff === 'double' ? 2 : 1) : 0),
    extra: Object.keys(played).filter(t => played[t] > usual && c.poolGames && pools.some(q => q.teams.length % 2 && q.teams.some(x => x.name === t))),
  };
}

/**
 * When the day ends if a court is lost, by when it is lost and by how long the
 * bracket games are. Uses the same order of play throughout.
 */
function ifCourtLost(p) {
  const c = p.config;
  if (c.courts < 2) return null;
  const start = toMin(c.start), clockAt = t => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  const full = p.day(c.courts, []).finish, when = [start];
  for (let t = Math.ceil((start + 1) / 60) * 60; t < full && when.length < 7; t += 60) when.push(t);
  const points = c.format === 'pools' ? [null] : [21, 15, 11].filter(x => x <= c.playoffPoints);
  const minutes = pts => g => g.stage === 'pool' || isFinale(g) || pts === null || pts === c.playoffPoints ? g.minutes : Math.min(g.minutes, MINUTES[pts]);
  const row = changes => points.map(x => p.day(c.courts, changes, minutes(x)).finish);
  return { points, keep: row([]), rows: when.map(t => ({ at: t, ends: row([{ at: clockAt(t), courts: c.courts - 1 }]) })) };
}

/**
 * What to do when the brackets would start too late to finish by the done-by
 * time: one table for every court and one with a court lost, each line a way
 * to play the brackets and the latest bracket start that still fits. Every
 * line is timed by playing those games through in game-number order.
 */
function shortGuide(p) {
  const c = p.config;
  if (!c.end || !p.brackets.length) return null;
  const end = toMin(c.end), all = p.games.filter(g => g.stage === 'playoff'), finale = all.find(isFinale);
  const silver = all.filter(g => g.cup === 'silver'), gold = all.filter(g => g.cup !== 'silver');
  const P = c.playoffPoints, low = Math.min(P, 11), pts = [P, ...[15, 11].filter(x => x < P)];
  const short = x => g => isFinale(g) || x === P ? g.minutes : Math.min(g.minutes, MINUTES[x]);
  const finalName = silver.length ? 'gold final' : 'final', two = p.pools.length === 2 && c.playoff === 'single';

  const length = (keep, n) => {                    // minutes the kept games take on n courts
    const ids = new Set(all.filter(g => keep(g) !== null).map(g => g.id));
    const games = all.filter(g => ids.has(g.id)).map(g => ({ ...g, a: ids.has(g.a.game) || g.a.kind !== 'from' ? g.a : { kind: 'place' }, b: ids.has(g.b.game) || g.b.kind !== 'from' ? g.b : { kind: 'place' } }));
    const k = { ...c, start: '00:00', courts: n, poolCourts: false, changes: [] };
    const real = new Map(all.map(g => [g.id, g]));
    return finishOf(runDay(games, k, { minutes: g => keep(real.get(g.id)), open: openCourts(k, []), rank: new Map(all.map(g => [g.id, g.no])) }));
  };
  const lines = [];
  pts.forEach((x, i) => lines.push({ text: i ? `Games to ${x}.` : `As planned: games to ${x}.`, keep: short(x), points: true }));
  const sf = silver.find(g => g.label === 'Final'), rank = c.advance + 1;
  if (two && sf && silver.length > 1 && c.advance > 0)
    lines.push({ text: `Games to ${low}. Silver is one game: ${ordinal(rank)} in A vs ${ordinal(rank)} in B (game ${sf.no}). The rest of silver is done.`, keep: g => g.cup === 'silver' ? g === sf ? Math.min(g.minutes, MINUTES[low]) : null : short(low)(g) });
  if (silver.length) lines.push({ text: `No silver bracket. Gold games to ${low}.`, keep: g => g.cup === 'silver' ? null : short(low)(g) });
  const open = gold.filter(g => g.label === 'Opening round'), semis = gold.filter(g => g.label === 'Semifinal');
  const goldSize = (p.brackets.find(b => b.cup !== 'silver') || { entrants: [] }).entrants.length;
  if (two && goldSize === 6 && open.length === 2 && semis.length === 2) {
    const place = s => `${ordinal(s.rank)} in ${s.pool}`;
    const pairs = semis.map(g => {
      const seed = [g.a, g.b].find(s => s.kind === 'place'), feed = open.find(o => [g.a, g.b].some(s => s.game === o.id));
      const up = [feed.a, feed.b].sort((x, y) => x.rank - y.rank)[0];
      return `${place(seed)} vs ${place(up)}`;
    });
    const out = Math.max(...open.flatMap(g => [g.a.rank, g.b.rank]));
    lines.push({ text: `${silver.length ? 'No silver bracket, and no' : 'No'} games ${open.map(g => g.no).join(' and ')}. Gold semifinals to ${low}: ${pairs.join(', ')}. ${ordinal(out)} place is done.`, keep: g => g.cup === 'silver' || open.includes(g) ? null : short(low)(g) });
  }
  if (finale && p.pools.length === 2 && all.length > 1) {
    const to = c.final === 'best3' ? 'best of 3' : `one set to ${c.final}`;
    lines.push({ text: `${finalName[0].toUpperCase()}${finalName.slice(1)} only: 1st in A vs 1st in B, ${to}.`, keep: g => g === finale ? g.minutes : null });
    if (finale.minutes > MINUTES[15]) lines.push({ text: `${finalName[0].toUpperCase()}${finalName.slice(1)} only, one set to 15.`, keep: g => g === finale ? MINUTES[15] : null });
  }
  const table = (n, use) => {
    const rows = []; let prev = Infinity;
    for (const l of use) { const m = length(l.keep, n); if (m < prev) { rows.push({ by: end - m, minutes: m, text: l.text }); prev = m; } }
    return rows;
  };
  const sections = [];
  if (c.courts > 1) {
    const rows = table(c.courts, lines.filter(l => l.points));
    rows.push({ by: null, text: `Use the ${c.courts - 1}-court lines below. They also fit with ${c.courts} courts.` });
    sections.push({ courts: c.courts, rows });
  }
  const rows = table(Math.max(1, c.courts - 1), lines);
  rows.push({ by: null, text: `Same as the line above. The day runs past ${clock(end)}.` });
  sections.push({ courts: Math.max(1, c.courts - 1), rows });
  return {
    end, sections, low, finalName, breakMinutes: p.pools.length ? c.breakMinutes : 0,
    during: `If a court goes away during the brackets, play every game that’s left to ${low}${finale ? `, except the ${finalName}` : ''}.${silver.length ? ` If that still runs past ${clock(end)}, drop the silver games that are left.` : ''}`,
  };
}

/** A team's games in order, for the player plan and the draw slips. */
const teamGames = (p, name) => p.games.filter(g => [g.a, g.b].some(s => s.kind === 'team' && s.name === name));

/** Single changes that would finish on time, each one tested. The start never moves. */
function fixes(c) {
  const p = plan(c, 12);
  if (!p.ok || !p.late) return [];
  const hasPools = c.format !== 'bracket', hasPlayoffs = c.format !== 'pools', out = [];
  const test = (text, change) => {
    const r = plan({ ...structuredClone(c), ...change }, 12);
    if (r.ok && !r.late) { out.push({ text, change, finish: r.finish }); return true; }
    return false;
  };
  if (c.poolCourts && hasPools && c.courts > 1) test('Let pools use any open court', { poolCourts: false });
  if (hasPlayoffs) {
    for (const x of [15, 11]) if (x < c.playoffPoints && MINUTES[x] < c.playoffMinutes && test(`Play bracket games to ${x}`, { playoffPoints: x, playoffMinutes: MINUTES[x] })) break;
    if (c.final === 'best3') test('Make the final one set to 25', { final: '25', finalMinutes: MINUTES[25] }) || test('Make the final one set to 21', { final: '21', finalMinutes: MINUTES[21] });
  }
  if (hasPools) {
    for (const x of [15, 11]) if (x < c.poolPoints && MINUTES[x] < c.poolMinutes && test(`Play pool games to ${x}`, { poolPoints: x, poolMinutes: MINUTES[x] })) break;
    const each = c.poolGames || Math.ceil(c.teams.length / c.pools) - 1;
    if (each > 2) test(`Play ${each - 1} pool games each`, { poolGames: each - 1 });
    if (hasPlayoffs && c.silver) test('Skip the silver bracket', { silver: 0 });
  }
  if (hasPlayoffs && c.playoff === 'double') test('Make the playoffs single elimination', { playoff: 'single' });
  for (let k = 1; k <= 2 && c.courts + k <= 12; k++) if (test(`Use ${c.courts + k} courts`, { courts: c.courts + k })) break;
  if (c.rest) test('Drop the minimum rest', { rest: 0 });
  return out;
}

/** Optional improvements for a plan that already fits, each one tested. */
function ideas(p) {
  const c = p.config, out = [];
  if (!p.ok || p.late) return out;
  if (p.pools.length && c.poolCourts && c.courts > 1) {
    const change = { poolCourts: false }, r = plan({ ...c, ...change }, 12);
    if (p.finish - r.finish >= 30) out.push({ text: 'Let pools use any open court', change, finish: r.finish });
  }
  return out;
}

function slotText(s) {
  if (s.kind === 'team') return s.name;
  if (s.kind === 'place') return `${ordinal(s.rank)} in Pool ${s.pool}`;
  return `${s.res === 'W' ? 'Winner' : 'Loser'} of game ${s.no}`;
}

/** Plain text for a group chat. */
function asText(p) {
  const c = p.config, out = [c.title || 'Tournament'];
  if (c.subtitle) out.push(c.subtitle);
  for (const pool of p.pools) out.push('', `Pool ${pool.name}`, ...pool.teams.map(t => `- ${t.name}`));
  out.push('', p.solo ? `Order of play. The next game goes on the next open court. Times are estimates for ${c.courts} courts, then for 1.` : 'Order of play. Times are estimates.');
  for (const g of p.games) out.push(`${g.no}. ${slotText(g.a)} vs ${slotText(g.b)} (${g.title}, ${g.to.toLowerCase()}) ${clock(g.start)}${p.solo ? ` / ${clock(g.solo)}` : ''}`);
  return out.join('\n');
}

const Engine = { DEFAULTS, MINUTES, REST, MAX_TEAMS, readConfig, problems, makePools, poolGames, qualifiers, makeBracket, seedOrder, plan, ifCourtLost, shortGuide, teamGames, effective, fixes, ideas, isFinale, slotText, asText, clock, ordinal, toMin, random };
if (typeof module !== 'undefined' && module.exports) module.exports = Engine; else root.Engine = Engine;
})(typeof globalThis !== 'undefined' ? globalThis : this);
