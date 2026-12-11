// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const E = require('../web/engine.js');

const names = n => Array.from({ length: n }, (_, i) => `Team ${i + 1}`);
const seeds = n => names(n).map((name, i) => ({ kind: 'team', name, seed: i + 1 }));
const cfg = o => ({ ...structuredClone(E.DEFAULTS), ...o });

function playOut(games, xWins) {
  const res = {}, played = {}, lost = {}, met = {}, log = [];
  for (const g of games) {
    const [x, y] = [g.a, g.b].map(s => s.kind === 'from' ? res[s.game][s.res] : s.seed);
    const key = [x, y].sort((a, b) => a - b).join('v');
    log.push({ g, x, y, again: met[key] });
    met[key] = g.id;
    const win = xWins(x, y);
    res[g.id] = { W: win ? x : y, L: win ? y : x };
    for (const t of [x, y]) played[t] = (played[t] || 0) + 1;
    lost[res[g.id].L] = (lost[res[g.id].L] || 0) + 1;
  }
  return { played, lost, log, champion: res[games.at(-1).id].W };
}
const chalk = (x, y) => x < y;

test('single elimination works for 2 to 32 teams', () => {
  for (let n = 2; n <= 32; n++) {
    const games = E.makeBracket(seeds(n), 'single');
    assert.equal(games.length, n - 1);
    const r = playOut(games, chalk);
    assert.equal(r.champion, 1);
    assert.equal(Object.keys(r.played).length, n);
    if (n >= 4) assert.deepEqual(r.log.filter(m => m.g.label === 'Semifinal').map(m => [m.x, m.y].sort().join()).sort(), ['1,4', '2,3']);
    assert.equal(games.filter(g => g.label === 'Final').length, 1);
  }
});

test('double until the semifinals: 2n-3 games and everyone can lose once', () => {
  for (let n = 5; n <= 32; n++) {
    const games = E.makeBracket(seeds(n), 'double');
    assert.equal(games.length, 2 * n - 3, `${n} teams`);
    const used = games.flatMap(g => [g.a, g.b]).filter(s => s.kind === 'from').map(s => s.game + s.res);
    assert.equal(new Set(used).size, used.length, 'a result feeds one place only');
    for (const g of games) if (g.side === 'W') assert.ok(used.includes(g.id + 'L'), `${n}: loser of ${g.id} plays on`);
    for (let s = 0; s < 60; s++) {
      const rnd = E.random(s + 1), r = playOut(games, () => rnd() < 0.5);
      assert.equal(Object.keys(r.played).length, n);
      assert.ok(Math.min(...Object.values(r.played)) >= 2, `${n}: everyone plays twice`);
    }
  }
});

test('losing the last winners game never leads straight to the same opponent in the semifinal', () => {
  for (let n = 5; n <= 32; n++) {
    const games = E.makeBracket(seeds(n), 'double'), last = Math.max(...games.filter(g => g.side === 'W').map(g => g.round));
    for (let s = 0; s < 200; s++) {
      const rnd = E.random(s + 1);
      for (const m of playOut(games, () => rnd() < 0.5).log)
        if (m.g.label === 'Semifinal' && m.again) assert.ok(!m.again.startsWith(`W${last}-`), `${n} teams`);
    }
  }
});

test('when the better seed always wins, nobody replays an opponent before the final (7 to 16 teams)', () => {
  for (let n = 7; n <= 16; n++) {
    const bad = playOut(E.makeBracket(seeds(n), 'double'), chalk).log.filter(m => m.again && m.g.label !== 'Final');
    assert.deepEqual(bad.map(m => `${m.x}v${m.y} ${m.g.id}`), [], `${n} teams`);
  }
});

test('pool games: everyone gets the number asked for, against different opponents', () => {
  for (let n = 3; n <= 16; n++) for (let each = 0; each <= 2 * (n - 1); each++) {
    const count = {}, pairs = {};
    for (const { a, b } of E.poolGames(seeds(n), each)) {
      const k = `${a.seed}-${b.seed}`; pairs[k] = (pairs[k] || 0) + 1;
      count[a.seed] = (count[a.seed] || 0) + 1; count[b.seed] = (count[b.seed] || 0) + 1;
    }
    const want = each || n - 1, got = Object.values(count), odd = n % 2 && want % 2;
    assert.equal(got.length, n);
    assert.equal(got.filter(x => x === want).length, odd ? n - 1 : n, `${n} teams, ${each} games`);
    if (odd) assert.equal(Math.max(...got), want + 1);
    assert.ok(Math.max(...Object.values(pairs)) - (want >= n - 1 ? 1 : 0) <= 1, 'no repeats before everyone has met');
  }
});

test('pools: snake seeding, and teams from one pool stay apart in the first bracket round', () => {
  const pools = E.makePools(cfg({ teams: names(8), pools: 2 }));
  assert.deepEqual(pools.map(p => p.teams.map(t => t.seed)), [[1, 4, 5, 8], [2, 3, 6, 7]]);
  for (const [n, k, to] of [[8, 2, 2], [12, 2, 3], [12, 3, 2], [16, 4, 2], [24, 6, 2], [32, 8, 2]]) for (const from of [1, to + 1]) {
    const q = E.qualifiers(E.makePools(cfg({ teams: names(n), pools: k })), from, from + to - 1);
    assert.equal(q.length, to * k);
    for (const g of E.makeBracket(q, 'single')) if (g.a.kind === 'place' && g.b.kind === 'place') assert.notEqual(g.a.pool, g.b.pool, `${n} teams, ${k} pools`);
  }
});

const twelve = o => cfg({ teams: Array.from({ length: 12 }, (_, i) => `Team ${i + 1}`), poolFill: 'list', ...o });

test('12 teams: two pools, three games each, gold and silver', () => {
  const p = E.plan(twelve());
  assert.equal(p.games.filter(g => g.stage === 'pool').length, 18);
  assert.deepEqual(p.brackets.map(b => [b.cup, b.entrants.length, Math.min(...b.entrants.map(e => e.rank)), Math.max(...b.entrants.map(e => e.rank))]), [['gold', 6, 1, 3], ['silver', 6, 4, 6]]);
  assert.equal(p.games.length, 28);
  assert.equal(new Set(p.games.map(g => g.id)).size, 28);
  const last = p.games.at(-1);
  assert.equal(last.title, 'Gold final'); assert.equal(last.to, 'Best of 3'); assert.equal(last.minutes, 80); assert.equal(last.court, 1);
  assert.equal(p.games.find(g => g.title === 'Silver final').to, 'To 21');
  assert.ok(p.games.filter(g => g.stage === 'pool').every(g => g.to === 'To 11'));
  const one = E.plan(E.readConfig({ ...twelve(), final: '25', finalMinutes: E.MINUTES[25] })).games.at(-1);
  assert.deepEqual([one.to, one.sets, one.minutes], ['To 25', 1, 35]);
});

test('the same order works on one court: nobody is listed in two games in a row', () => {
  for (const advance of [2, 3, 4]) {
    const g = E.plan(twelve({ advance })).games, who = x => [x.a, x.b].map(s => s.kind === 'team' ? s.name : s.kind === 'from' ? s.game : '');
    for (let i = 1; i < g.length; i++) {
      if (g[i].stage === 'pool') assert.ok(!who(g[i]).some(x => who(g[i - 1]).includes(x)), `games ${i} and ${i + 1}`);
      else if (advance === 3) assert.ok(!who(g[i]).includes(g[i - 1].id), `game ${i + 1} straight after its feeder`);
    }
  }
  assert.equal(E.plan(twelve()).soloTight, 0);
});

test('losing a court, or changing lengths, points or the start, never renumbers a game', () => {
  const key = o => E.plan(twelve(o)).games.map(g => `${g.no}:${g.id}`).join();
  const base = key({});
  for (const o of [{ changes: [{ at: '10:20', courts: 1 }] }, { changes: [{ at: '10:00', courts: 1 }, { at: '12:00', courts: 2 }] }, { start: '10:20' },
    { playoffPoints: 11, playoffMinutes: 15 }, { arrive: '08:30', arriveNote: 'Courts open', planLost: false }, { hat: true, hatTeams: 12, players: 3, drawAt: '08:45', poolFill: 'snake' }, { poolMinutes: 25, finalMinutes: 45, final: '21' }, { final: '25', finalMinutes: 35 }, { breakMinutes: 60 }, { end: '15:00' }]) assert.equal(key(o), base, JSON.stringify(o));
});

test('after a court is lost no game starts on it, and the day gets longer the earlier it goes', () => {
  const finish = [];
  for (const at of ['09:00', '10:00', '11:00', '12:00', '13:00']) {
    const p = E.plan(twelve({ changes: [{ at, courts: 1 }] }));
    checkSchedule(p);
    for (const g of p.games) if (g.start >= E.toMin(at)) assert.equal(g.court, 1);
    finish.push(p.finish);
  }
  assert.deepEqual(finish, [...finish].sort((a, b) => b - a));
  const p = E.plan(twelve()), t = E.ifCourtLost(p);
  assert.equal(t.rows[0].ends[0], p.solo); assert.equal(t.keep[0], p.finish); assert.equal(finish[0], p.solo);
  assert.deepEqual(t.points, [21, 15, 11]);
});

function checkSchedule(p) {
  const c = p.config, at = Object.fromEntries(p.games.map(g => [g.id, g])), last = {};
  for (const g of [...p.games].sort((x, y) => x.start - y.start)) {
    assert.ok(g.start >= E.toMin(c.start));
    for (const h of p.games) if (h !== g && h.court === g.court) assert.ok(h.end <= g.start || h.start >= g.end, 'court used twice');
    for (const s of [g.a, g.b]) {
      if (s.kind === 'from') { assert.ok(at[s.game].end + c.rest <= g.start, 'starts before its feeder is done'); assert.ok(s.no < g.no); }
      if (s.kind === 'team') { if (last[s.name] !== undefined) assert.ok(last[s.name] + c.rest <= g.start, 'team needed twice or without rest'); last[s.name] = g.end; }
    }
  }
  const poolEnd = Math.max(-Infinity, ...p.games.filter(g => g.stage === 'pool').map(g => g.end));
  for (const g of p.games) if (g.stage === 'playoff') assert.ok(g.start >= poolEnd + c.breakMinutes);
}

test('schedules are valid across many setups', () => {
  let n = 0;
  for (const t of [6, 7, 9, 11, 12, 13, 16, 21, 32]) for (const courts of [1, 2, 3, 5]) for (const rest of [0, 20]) for (const format of ['bracket', 'pools', 'pools+playoffs'])
    for (const silver of [0, E.REST]) for (const games of [0, 3]) {
      const c = cfg({ teams: names(t), courts, rest, format, silver, poolGames: games, advance: 2, pools: Math.max(1, Math.round(t / 5)), playoff: format === 'bracket' ? 'double' : 'single',
        poolCourts: courts !== 3, changes: courts > 1 && rest ? [{ at: '10:10', courts: 1 }, { at: '12:00', courts }] : [] });
      if (E.problems(c).length) continue;
      checkSchedule(E.plan(c, 3)); n++;
    }
  assert.ok(n > 300, `${n} setups`);
});

test('same input, same schedule', () => {
  const c = cfg({ teams: names(12), pools: 3 }), key = () => E.plan(c).games.map(g => [g.id, g.start, g.court].join());
  assert.deepEqual(key(), key());
});

test('an overfull day is reported, and every suggested fix fits without moving the start', () => {
  const c = twelve({ end: '14:00' }), p = E.plan(c);
  assert.ok(p.late > 0);
  const f = E.fixes(c);
  assert.ok(f.length > 0);
  for (const x of f) { assert.equal(E.plan({ ...c, ...x.change }).late, 0, x.text); assert.ok(!('start' in x.change)); }
  assert.equal(E.plan(twelve()).late, 0, 'no end time means nothing is late');
});

test('setup mistakes get a plain message instead of a plan', () => {
  const say = o => E.plan(cfg(o)).problems[0];
  assert.match(say({ teams: ['A', 'a', 'B', 'C', 'D', 'E'] }), /listed twice/);
  assert.match(say({ teams: names(7), pools: 3 }), /at most 2 pools/);
  assert.match(say({ teams: names(8), silver: 0, advance: 2, playoff: 'double' }), /at least 5/);
  assert.match(say({ teams: names(8), advance: 4 }), /no teams left/);
  assert.match(say({ teams: names(7), advance: 3 }), /only one team/);
  assert.match(say({ teams: names(8), advance: 2, start: '17:00', end: '09:00' }), /before the start/);
});

test('opens the old Python config format and its own saved files', () => {
  const old = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'old-config.json'), 'utf8'));
  const c = E.readConfig(old);
  assert.equal(c.teams.length, old.seeded_teams.length);
  assert.equal(c.format, 'bracket');
  assert.equal(c.start, '10:20'); assert.equal(c.end, '17:00');
  assert.ok(E.plan(c).ok);
  const all = twelve({ hat: true, hatTeams: 10, players: 3, drawAt: '08:15', arrive: '08:00', arriveNote: 'Gate opens', planLost: false, title: 'x', subtitle: 'y', format: 'pools+playoffs', pools: 3, poolFill: 'list', poolGames: 2, advance: 1, silver: 2, poolCourts: false, playoff: 'double',
    poolPoints: 15, poolMinutes: 18, playoffPoints: 15, playoffMinutes: 22, final: '15', finalMinutes: 25, courts: 3, rest: 5, breakMinutes: 20, start: '08:30', end: '18:00', changes: [{ at: '11:00', courts: 1 }] });
  for (const k of Object.keys(E.DEFAULTS)) if (k !== 'format') assert.notDeepEqual(all[k], E.DEFAULTS[k], `${k} should differ from its default here`);
  assert.deepEqual(E.readConfig(JSON.parse(JSON.stringify(all))), all);
  assert.throws(() => E.readConfig({ nope: 1 }), /no team list/);
});

test('hat draw: numbered teams fill pools in order, and the typed names come back when it is turned off', () => {
  const typed = cfg({ teams: ['Ann', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gus'], hat: true, hatTeams: 12, players: 3, poolFill: 'snake' });
  const p = E.plan(typed);
  assert.deepEqual(p.pools.map(q => q.teams.map(t => t.name)), [['Team 1', 'Team 2', 'Team 3', 'Team 4', 'Team 5', 'Team 6'], ['Team 7', 'Team 8', 'Team 9', 'Team 10', 'Team 11', 'Team 12']]);
  assert.deepEqual(typed.teams, ['Ann', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gus']);
  assert.deepEqual(E.effective({ ...typed, hat: false }).teams, typed.teams);
  assert.match(E.plan({ ...typed, drawAt: '10:00' }).problems[0], /draw time is after the first game/);
});

test('finish-by guide: every line fits by the done-by time, later lines start later, and a catch-all comes last', () => {
  const p = E.plan(twelve({ start: '11:30', end: '17:00', playoffPoints: 15, playoffMinutes: 20, final: '25', finalMinutes: 35 }));
  const g = E.shortGuide(p), by = s => s.rows.filter(r => r.by !== null).map(r => E.clock(r.by));
  assert.deepEqual(g.sections.map(s => s.courts), [2, 1]);
  assert.deepEqual(by(g.sections[0]), ['3:05 PM', '3:25 PM']);
  assert.deepEqual(by(g.sections[1]), ['1:25 PM', '2:10 PM', '3:10 PM', '3:25 PM', '3:55 PM', '4:25 PM', '4:40 PM']);
  assert.match(g.sections[1].rows[4].text, /no games 21 and 22\. Gold semifinals to 11: 1st in A vs 2nd in B, 1st in B vs 2nd in A\. 3rd place is done/);
  assert.match(g.sections[1].rows[2].text, /4th in A vs 4th in B \(game 27\)/);
  assert.equal(E.shortGuide(E.plan(twelve())), null, 'no done-by time, no guide');
  let n = 0;
  for (const t of [6, 9, 12, 16]) for (const courts of [1, 2, 3]) for (const format of ['bracket', 'pools+playoffs']) for (const silver of [0, E.REST]) {
    const c = cfg({ teams: names(t), courts, format, silver, advance: 2, end: '18:00', playoff: format === 'bracket' ? 'double' : 'single' });
    if (E.problems(c).length) continue;
    const q = E.shortGuide(E.plan(c, 3));
    for (const s of q.sections) {
      const rows = s.rows.filter(r => r.by !== null);
      assert.ok(rows.length >= 1 && s.rows.at(-1).by === null);
      rows.forEach((r, i) => { assert.equal(r.by + r.minutes, E.toMin('18:00')); if (i) assert.ok(r.by > rows[i - 1].by); });
    }
    n++;
  }
  assert.ok(n > 30);
});
