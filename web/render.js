/* Draws the printable sheets as SVG text: order of play, player plan, pools,
 * brackets, court schedule, finish-by guide, and for a hat draw the slips and team list.
 * measure(text, size, weight) returns a width in pixels. */
(function (root) {
'use strict';
const E = typeof require === 'function' && typeof module !== 'undefined' ? require('./engine.js') : root.Engine;

const FONT = "'Sofia Sans Semi Condensed','Arial Narrow',Arial,sans-serif";
const INK = '#0f2a30', SOFT = '#56707a', RULE = '#c3d3d5', WATER = '#0a6577', CORAL = '#c43d22', SUN = '#ffcf33';
const POOL = {                                    // [strong, tint]
  A: ['#1a5fc0', '#dfeafb'], B: ['#b9520a', '#fde7d3'], C: ['#1b7a4c', '#daf1e4'], D: ['#8c3590', '#f4e0f5'],
  E: ['#7d6100', '#f8edc2'], F: ['#08727f', '#d5f0f2'], G: ['#b02e52', '#fbdfe7'], H: ['#4f5a68', '#e6eaef'],
};
const SIDE = { W: [WATER, '#dcf0f2'], L: [CORAL, '#fde3dc'], F: ['#7a5c00', '#fff0b8'] };
const CUP = { gold: ['#7a5c00', '#fff0b8', '#ffcf33'], silver: ['#46565c', '#e4eaec', '#c5d0d4'] };   // [strong, tint, final]
const PAD = 36;

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const n1 = x => Math.round(x * 10) / 10;

function pen(measure) {
  const out = [];
  const api = {
    out,
    rect: (x, y, w, h, fill, o = {}) => out.push(`<rect x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h)}" fill="${fill}"${o.r ? ` rx="${o.r}"` : ''}${o.stroke ? ` stroke="${o.stroke}" stroke-width="${o.sw || 1.5}"` : ''}/>`),
    line: (d, stroke = RULE, sw = 1.5, dash) => out.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`),
    /** Draws text, shrinking it if it is wider than `max`. */
    text: (s, x, y, size, o = {}) => {
      const wt = o.w || 500;
      if (o.max) { const w = measure(s, size, wt); if (w > o.max) size = Math.max(9, size * o.max / w); }
      out.push(`<text x="${n1(x)}" y="${n1(y)}" font-size="${n1(size)}" font-weight="${wt}" fill="${o.fill || INK}"${o.at ? ` text-anchor="${o.at}"` : ''}>${esc(s)}</text>`);
    },
  };
  return api;
}

function sheet(p, name, measure, draw) {
  const k = pen(measure), c = p.config, title = c.title || 'Tournament';
  const top = PAD + (c.subtitle ? 84 : 62);
  const { w, h } = draw(k, PAD, top);
  const tw = measure(title, 34, 800), nw = measure(name, 22, 600);
  const W = Math.ceil(Math.max(w + PAD, tw + nw + PAD * 2 + 40)), H = Math.ceil(h + PAD);
  const head = pen(measure);
  head.rect(0, 0, W, H, '#ffffff');
  head.text(title, PAD, PAD + 26, 34, { w: 800 });
  if (c.subtitle) head.text(c.subtitle, PAD, PAD + 52, 18, { fill: SOFT });
  head.text(name, W - PAD, PAD + 26, 22, { w: 600, fill: WATER, at: 'end' });
  return {
    w: W, h: H, name,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}" role="img" aria-label="${esc(`${title}: ${name}`)}">${head.out.join('')}${k.out.join('')}</svg>`,
  };
}

const widest = (p, measure, size, wt) => Math.max(0, ...p.games.flatMap(g => [g.a, g.b]).map(s => measure(E.slotText(s), size, wt)));

/* ---------- pools ---------- */

function poolsSheet(p, measure) {
  return sheet(p, 'Pools', measure, (k, x0, y0) => {
    const nameW = Math.min(300, Math.max(130, ...p.pools.flatMap(q => q.teams.map(t => measure(t.name, 18, 600)))) + 52);
    const big = Math.max(...p.pools.map(q => q.teams.length)), cell = 48, tail = [['Wins', 58], ['Points +/−', 84], ['Place', 58]];
    const w = nameW + big * cell + tail.reduce((s, t) => s + t[1], 0), rowH = 42, gap = 36;
    const cols = p.pools.length > 1 ? 2 : 1;
    const meets = new Set(p.games.filter(g => g.stage === 'pool').flatMap(g => [`${g.a.name}\n${g.b.name}`, `${g.b.name}\n${g.a.name}`]));
    let y = y0, right = 0;
    for (let i = 0; i < p.pools.length; i += cols) {
      let deep = 0;
      p.pools.slice(i, i + cols).forEach((q, j) => {
        const x = x0 + j * (w + gap), [strong, tint] = POOL[q.name], n = q.teams.length, width = w - (big - n) * cell;
        k.rect(x, y, width, 40, strong);
        k.text(`Pool ${q.name}`, x + 14, y + 27, 22, { w: 800, fill: '#fff' });
        q.teams.forEach((_, m) => k.text(m + 1, x + nameW + m * cell + cell / 2, y + 26, 16, { w: 700, fill: '#fff', at: 'middle' }));
        let tx = x + nameW + n * cell;
        for (const [label, tw] of tail) { k.text(label, tx + tw / 2, y + 26, 15, { w: 600, fill: '#fff', at: 'middle' }); tx += tw; }
        q.teams.forEach((t, r) => {
          const ry = y + 40 + r * rowH;
          if (r % 2) k.rect(x, ry, width, rowH, tint);
          k.text(r + 1, x + 22, ry + 27, 17, { w: 800, fill: strong, at: 'middle' });
          k.text(t.name, x + 42, ry + 27, 18, { w: 600, max: nameW - 50 });
          q.teams.forEach((o, m) => {
            if (m === r) k.rect(x + nameW + m * cell, ry, cell, rowH, strong);
            else if (!meets.has(`${t.name}\n${o.name}`)) k.rect(x + nameW + m * cell, ry, cell, rowH, '#c9d4d7');
          });
        });
        const bottom = y + 40 + n * rowH;
        let gx = x + nameW;
        for (let m = 0; m <= n; m++) { k.line(`M${gx} ${y + 40}V${bottom}`); gx += cell; }
        gx -= cell; for (const [, tw] of tail) { gx += tw; k.line(`M${gx} ${y + 40}V${bottom}`); }
        for (let r = 1; r <= n; r++) k.line(`M${x} ${y + 40 + r * rowH}H${x + width}`);
        k.line(`M${x} ${y + 40}V${bottom}`);
        deep = Math.max(deep, bottom); right = Math.max(right, x + width);
      });
      y = deep + gap;
    }
    const c = p.config, cups = p.brackets, grid = p.pools.some(q => c.poolGames && c.poolGames < q.teams.length - 1);
    const lines = [`${c.poolGames ? `Each team plays ${c.poolGames} games` : 'Everyone plays everyone in their pool'}, one set to ${c.poolPoints}.${grid ? ' Gray boxes are games that aren’t played.' : ''}`];
    if (p.extra.length) lines.push(`Uneven pool: ${p.extra.join(' and ')} ${p.extra.length > 1 ? 'play' : 'plays'} one extra game, so rank by share of games won.`);
    lines.push('Ranking: wins, then point difference, then head-to-head if the tied teams played each other.');
    const top = c.advance === 1 ? 'The winner of each pool goes' : `The top ${c.advance} in each pool go`;
    if (cups.length) lines.push(!c.advance ? 'Every team goes to the playoffs.' : cups.length > 1 ? `${top} to gold. ${c.silver === E.REST ? 'Everyone else goes' : c.silver === 1 ? 'The next team goes' : `The next ${c.silver} go`} to silver.` : `${top} to the playoffs.`);
    lines.forEach((l, i) => k.text(l, x0, y + i * 25, 17, { fill: SOFT }));
    const note = lines.reduce((a, b) => measure(a, 17, 500) > measure(b, 17, 500) ? a : b);
    y += (lines.length - 1) * 25;
    return { w: Math.max(right, x0 + measure(note, 17, 500)), h: y + 4 };
  });
}

/* ---------- schedule ---------- */

const paint = g => g.stage === 'pool' ? POOL[g.pool] : g.cup ? CUP[g.cup] : SIDE[g.side];

/** The order of play: the sheet to run a loose day from, on any number of courts. */
function orderSheet(p, measure) {
  return sheet(p, 'Order of play', measure, (k, x0, y0) => {
    const c = p.config, rowH = 34, team = Math.min(300, Math.max(150, widest(p, measure, 18, 600) + 14));
    const changed = c.changes.length > 0, plural = n => `${n} court${n > 1 ? 's' : ''}`;
    const cols = [['Game', 54], ['', team], ['Score', 66], ['', team], ['Score', 66], ['Round', 168], ['Play', 82], [p.solo ? changed ? 'Planned' : plural(c.courts) : 'About', 88]];
    if (p.solo) cols.push(['1 court', 88]);
    const W = cols.reduce((s, x) => s + x[1], 0), X = []; let x = x0;
    for (const [, w] of cols) { X.push(x); x += w; }
    let y = y0;
    const rule = p.solo ? 'The next game on the list goes on the next open court, however many courts there are. Times are estimates.' : 'Times are estimates. Play the games in this order.';
    k.text(rule, x0, y + 4, 17, { w: 600 });
    if (p.pools.length && c.poolCourts && c.courts > 1 && c.pools <= c.courts) {
      y += 24;
      const home = p.pools.map((q, i) => `Pool ${q.name} on court ${Array.from({ length: c.courts }, (_, n) => n).filter(n => n % c.pools === i).map(n => n + 1).join(' and ')}`);
      k.text(`With ${c.courts === 2 ? 'both' : `all ${c.courts}`} courts open: ${home.join(', ')}.`, x0, y + 4, 17, { fill: SOFT });
    }
    y += 22;
    const head = text => {
      k.rect(x0, y, W, 32, WATER);
      k.text(text, X[0] + 10, y + 22, 18, { w: 800, fill: '#fff' });
      cols.forEach(([label, w], i) => { if (label && i > 1) k.text(label, X[i] + (i === 5 ? 10 : w / 2), y + 22, 15, { w: 600, fill: '#fff', at: i === 5 ? undefined : 'middle' }); });
      y += 32;
    };
    let stage = '';
    for (const g of p.games) {
      if (g.stage !== stage) { if (stage) y += 14; stage = g.stage; head(stage === 'pool' ? 'Pool play' : 'Brackets'); }
      const [strong, tint] = paint(g), fin = E.isFinale(g);
      k.rect(x0, y, W, rowH, '#fff');
      k.rect(X[0], y, cols[0][1], rowH, fin ? SUN : tint); k.rect(X[5], y, cols[5][1], rowH, fin ? SUN : tint);
      k.text(g.no, X[0] + cols[0][1] / 2, y + 23, 18, { w: 800, fill: fin ? INK : strong, at: 'middle' });
      [[g.a, 1], [g.b, 3]].forEach(([s, i]) => k.text(E.slotText(s), X[i] + 8, y + 23, 18, { w: s.kind === 'team' ? 600 : 500, max: team - 12 }));
      k.text(g.title, X[5] + 10, y + 23, 16, { w: 700, fill: fin ? INK : strong, max: cols[5][1] - 16 });
      k.text(g.to, X[6] + cols[6][1] / 2, y + 23, 16, { at: 'middle', max: cols[6][1] - 8 });
      k.text(E.clock(g.start), X[7] + cols[7][1] / 2, y + 23, 16, { w: 700, at: 'middle' });
      if (p.solo) k.text(E.clock(g.solo), X[8] + cols[8][1] / 2, y + 23, 16, { at: 'middle', fill: SOFT });
      y += rowH;
      k.line(`M${x0} ${y}H${x0 + W}`, RULE, 1);
      for (const i of [2, 3, 4, 5]) k.line(`M${X[i]} ${y - rowH}V${y}`, RULE, 1);
    }
    return { w: Math.max(x0 + W, x0 + measure(rule, 17, 600)), h: y };
  });
}

function scheduleSheet(p, measure) {
  return sheet(p, 'Court schedule', measure, (k, x0, y0) => {
    const c = p.config, axis = 58, gap = 10, games = p.games, courts = Math.max(...games.map(g => g.court));
    const colW = Math.max(Math.min(340, Math.max(210, widest(p, measure, 17, 600) + 28)), Math.min(440, (940 - axis) / courts - gap));
    const ppm = Math.max(1.5, 78 / Math.min(...games.map(g => g.end - g.start)));
    const X = i => x0 + axis + i * (colW + gap), W = X(courts) - gap - x0;
    for (let i = 0; i < courts; i++) {
      k.rect(X(i), y0, colW, 34, WATER);
      k.text(`Court ${i + 1}`, X(i) + colW / 2, y0 + 24, 19, { w: 700, fill: '#fff', at: 'middle' });
    }
    const y = y0 + 44, t0 = Math.min(...games.map(g => g.start)), t1 = p.finish, Y = t => y + (t - t0) * ppm, over = p.late > 0;
    for (let t = Math.ceil(t0 / 30) * 30; t <= t1; t += 30) {
      k.line(`M${x0 + axis - 6} ${n1(Y(t))}H${x0 + W}`, t % 60 ? '#e6eeef' : RULE, 1);
      if (t % 60 === 0 && !(over && Math.abs(Y(t) - Y(p.limit)) < 24)) k.text(E.clock(t).replace(':00', ''), x0 + axis - 12, Y(t) + 5, 15, { w: 600, fill: SOFT, at: 'end' });
    }
    for (const g of games) {
      const x = X(g.court - 1), top = Y(g.start), h = (g.end - g.start) * ppm - 4, [strong, tint] = paint(g), mid = top + 24 + (h - 24) / 2;
      k.rect(x, top, colW, h, tint, { r: 5 });
      k.text(E.clock(g.start), x + 12, top + 19, 15, { w: 800, fill: strong });
      k.text(`Game ${g.no}`, x + 78, top + 19, 14, { w: 500, fill: strong });
      k.text(`${g.title}, ${g.to.toLowerCase()}`, x + colW - 12, top + 19, 14, { w: 700, fill: strong, at: 'end', max: colW - 145 });
      [g.a, g.b].forEach((s, i) => k.text(E.slotText(s), x + 12, mid + (i ? 17 : -4), 17, { w: s.kind === 'team' ? 600 : 500, max: colW - 24 }));
    }
    if (over) {
      k.line(`M${x0} ${n1(Y(p.limit))}H${x0 + W}`, CORAL, 3);
      k.text(E.clock(p.limit), x0, Y(p.limit) - 6, 15, { w: 800, fill: CORAL });
    }
    return { w: x0 + W, h: Y(t1) };
  });
}

/* ---------- bracket ---------- */

const bracketName = (p, cup) => cup ? `${cup[0].toUpperCase()}${cup.slice(1)} bracket` : p.pools.length ? 'Playoffs' : 'Bracket';

function bracketSheet(p, measure, cup) {
  return sheet(p, bracketName(p, cup), measure, (k, x0, y0) => drawBracket(k, measure, p, cup, x0, y0));
}

/** One bracket. `plain` is the players' version: no score boxes or champion box, and each game says its court. */
function drawBracket(k, measure, p, cup, x0, y0, plain = false) {
  {
    const games = p.games.filter(g => g.stage === 'playoff' && g.cup === cup), prize = cup ? CUP[cup][2] : SUN, byId = new Map(games.map(g => [g.id, g]));
    const double = games.some(g => g.side === 'L'), final = games.find(g => g.label === 'Final');
    const strip = 24, row = 29, H = strip + row * 2, leaf = H + 20, gapX = 44;
    const chipW = s => s.kind === 'from' ? 0 : 34;
    const width = Math.min(330, Math.max(plain ? 280 : 252, ...games.flatMap(g => [g.a, g.b]).map(s => measure(E.slotText(s), 17, 600) + chipW(s) + 60)));
    const count = side => Math.max(0, ...games.filter(g => g.side === side).map(g => g.col + 1));
    const finalsAt = Math.max(count('W'), count('L'));
    const at = new Map();
    const X = g => x0 + (g.side === 'F' ? finalsAt + g.col : g.col) * (width + gapX);
    // Lines join winners only. Losers, and the jump back into the semifinals, are written out.
    const kids = g => [g.a, g.b].filter(s => s.kind === 'from' && s.res === 'W').map(s => byId.get(s.game)).filter(f => (f.side === 'L') === (g.side === 'L'));
    const look = g => cup === 'silver' && g.side === 'F' ? CUP.silver : SIDE[g.side];
    let cursor = 0;
    const lay = g => {
      const ks = kids(g); let y;
      if (!ks.length) { y = cursor; cursor += leaf; } else { const ys = ks.map(lay); y = (Math.min(...ys) + Math.max(...ys)) / 2; }
      at.set(g.id, { x: X(g), y });
      return y;
    };
    const heads = (side, y) => {
      for (const g of games.filter(g => (g.side === 'L') === (side === 'L'))) {
        if (games.find(f => f.side === g.side && f.col === g.col) !== g) continue;
        const many = games.filter(f => f.side === g.side && f.col === g.col).length > 1;
        k.text(many && /final$/.test(g.label) ? g.label + 's' : g.label, X(g), y, 18, { w: 800, fill: look(g)[0] });
      }
    };

    heads('W', y0 + 14);
    cursor = y0 + 30; lay(final);
    let bottom = cursor;
    if (double) {
      k.line(`M${x0} ${bottom + 12}H${x0 + finalsAt * (width + gapX) - gapX}`, RULE, 1.5);
      heads('L', bottom + 46);
      cursor = bottom + 62;
      const end = count('L') - 1;
      games.filter(g => g.side === 'L' && g.col === end).sort((a, b) => a.pos - b.pos).forEach(lay);
      // A losers game with no later losers game would be lost here, so check.
      for (const g of games) if (!at.has(g.id)) lay(g);
      bottom = cursor;
    }

    for (const g of games) {
      const to = at.get(g.id), ty = to.y + H / 2;
      for (const f of kids(g)) {
        const fr = at.get(f.id), fy = fr.y + H / 2, sx = fr.x + width, mid = to.x - gapX / 2;
        k.line(Math.abs(fy - ty) < 1 ? `M${n1(sx)} ${n1(fy)}H${n1(to.x)}` : `M${n1(sx)} ${n1(fy)}H${n1(mid)}V${n1(ty)}H${n1(to.x)}`, '#8fabb0', 2);
      }
    }
    for (const g of games) {
      const { x, y } = at.get(g.id), [strong, tint] = look(g), isFinal = g === final, boxes = plain ? 0 : g.sets;
      k.rect(x, y, width, H, '#fff');
      k.rect(x, y, width, strip, isFinal ? prize : tint);
      const c = isFinal ? INK : strong;
      k.text(`Game ${g.no}`, x + 10, y + 17, 15, { w: 800, fill: c });
      k.text(plain ? `${E.clock(g.start)}, court ${g.court}` : `About ${E.clock(g.start)}`, x + width / 2 + 2, y + 17, 15, { w: 600, fill: c, at: 'middle' });
      k.text(g.to, x + width - 10, y + 17, 15, { w: 600, fill: c, at: 'end' });
      [g.a, g.b].forEach((s, i) => {
        const ry = y + strip + i * row, cw = chipW(s);
        if (s.kind === 'place') { k.rect(x + 8, ry + 5, 27, 19, POOL[s.pool][0], { r: 3 }); k.text(s.pool + s.rank, x + 21.5, ry + 19, 13.5, { w: 800, fill: '#fff', at: 'middle' }); }
        if (s.kind === 'team') k.text(s.seed, x + 22, ry + 20, 14, { w: 700, fill: SOFT, at: 'middle' });
        const lost = s.kind === 'from' && s.res === 'L';
        k.text(E.slotText(s), x + 10 + cw, ry + 20, s.kind === 'from' ? 16 : 17, { w: s.kind === 'team' ? 600 : 500, fill: lost ? CORAL : s.kind === 'from' ? SOFT : INK, max: width - cw - 16 - boxes * 38 });
      });
      k.line(`M${n1(x)} ${n1(y + strip + row)}H${n1(x + width)}${Array.from({ length: boxes }, (_, i) => `M${n1(x + width - 38 * (i + 1))} ${n1(y + strip)}V${n1(y + H)}`).join('')}`, RULE, 1);
      k.rect(x, y, width, H, 'none', { stroke: isFinal ? INK : strong, sw: isFinal ? 2.5 : 1.5, r: 2 });
    }
    if (double) for (const g of games) if (g.side === 'L') {
      const next = games.find(f => f.side === 'F' && [f.a, f.b].some(s => s.game === g.id));
      if (next) { const { x, y } = at.get(g.id); k.line(`M${x + width} ${y + H / 2}h16`, CORAL, 2); k.text(`Winner goes to game ${next.no}`, x + width + 24, y + H / 2 + 5, 16, { w: 700, fill: CORAL }); }
    }
    const f = at.get(final.id), cx = f.x + width + gapX, cy = f.y + H / 2;
    if (plain) {
      if (final.sets === 3) k.text('Sets to 21, 21, then 15 if needed', f.x, f.y + H + 20, 15, { fill: SOFT });
      return { w: Math.max(f.x + width, double ? x0 + finalsAt * (width + gapX) + 150 : 0), h: Math.max(bottom - 20, final.sets === 3 ? f.y + H + 24 : 0) };
    }
    k.line(`M${f.x + width} ${cy}H${cx}`, INK, 2.5);
    k.rect(cx, cy - 34, 210, 68, prize);
    k.text(cup ? `${cup[0].toUpperCase()}${cup.slice(1)} champion` : 'Champion', cx + 14, cy - 11, 18, { w: 800 });
    k.line(`M${cx + 14} ${cy + 20}h182`, INK, 1.5);
    if (final.sets === 3) k.text('Sets to 21, 21, then 15 if needed', f.x, f.y + H + 20, 15, { fill: SOFT });
    const right = Math.max(cx + 210, double ? x0 + finalsAt * (width + gapX) + 150 : 0);
    return { w: right, h: Math.max(bottom - 20, final.sets === 3 ? f.y + H + 24 : 0) };
  }
}

/* ---------- shared pieces for the player and organizer sheets ---------- */

/** Splits text into lines no wider than `max`. */
function wrap(measure, s, size, wt, max) {
  const out = []; let line = '';
  for (const word of String(s).split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next, size, wt) > max) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line);
  return out.length ? out : [''];
}
/** Writes wrapped text with its first baseline at y. Returns the y below the last line. */
function para(k, measure, s, x, y, size, max, o = {}) {
  const lh = o.lh || Math.round(size * 1.38), lines = wrap(measure, s, size, o.w || 500, max);
  lines.forEach((l, i) => k.text(l, x, y + i * lh, size, o));
  return y + lines.length * lh;
}
const cap = s => s[0].toUpperCase() + s.slice(1);
const list = xs => xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
const hm = t => E.clock(t).replace(/ [AP]M$/, '');
const finalTo = c => c.final === 'best3' ? 'best of 3 (21, 21, 15)' : `one set to ${c.final}`;
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];

/** A sheet that is printed as several pages and shown or saved as one long image. */
function paged(p, name, measure, parts) {
  const pages = parts.map(f => sheet(p, name, measure, f));
  const all = sheet(p, name, measure, (k, x0, y0) => {
    let y = y0, w = 0;
    parts.forEach((f, i) => { const r = f(k, x0, y + (i ? 40 : 0)); y = r.h; w = Math.max(w, r.w); });
    return { w, h: y };
  });
  return parts.length > 1 ? { ...all, pages } : all;
}

/** The finish-by table: one block per number of courts. Returns the y below it. */
function guideTables(k, measure, g, x0, y, W) {
  const c1 = 170, pad = 12, size = 17;
  for (const s of g.sections) {
    k.rect(x0, y, W, 36, WATER);
    k.text(`With ${s.courts} court${s.courts > 1 ? 's' : ''}`, x0 + pad, y + 24, 16, { w: 700, fill: '#fff' });
    k.text('How to play the brackets', x0 + c1 + pad, y + 24, 16, { w: 600, fill: '#fff' });
    y += 36;
    s.rows.forEach((r, i) => {
      const lines = wrap(measure, r.text, size, 500, W - c1 - pad * 2), h = Math.max(42, lines.length * 23 + 19);
      if (i === 0) k.rect(x0, y, W, h, '#e7f2f3');
      k.text(r.by === null ? 'Later' : `Start by ${hm(r.by)}`, x0 + pad, y + 27, size, { w: 800 });
      lines.forEach((l, j) => k.text(l, x0 + c1 + pad, y + 27 + j * 23, size));
      y += h;
      k.line(`M${x0} ${y}H${x0 + W}`, RULE, 1);
      k.line(`M${x0 + c1} ${y - h}V${y}`, RULE, 1);
    });
    y += 22;
  }
  return y;
}

/* ---------- player plan ---------- */

function planSheet(p, measure) {
  const c = p.config, W = 900, pool = p.games.filter(g => g.stage === 'pool'), br = p.games.filter(g => g.stage === 'playoff');
  const cups = p.brackets, two = cups.length > 1, guide = c.planLost && (c.courts > 1 || c.changes.length) ? E.shortGuide(p) : null;
  const lost = c.planLost && c.courts > 1;
  const H2 = (k, s, x, y) => { k.text(s, x, y, 24, { w: 800 }); return y + 18; };

  const top = (k, x0, y0) => {
    let y = y0 + 4;
    const steps = [], n = c.teams.length, mates = c.players - 1;
    if (c.arrive) steps.push([c.arrive, 'Arrive', c.arriveNote]);
    if (c.hat) steps.push([c.drawAt, 'The draw', `Pick a number from 1 to ${n}.${mates > 0 ? ` Your partner${mates > 1 ? 's are the' : ' is the'} ${mates > 1 ? `${WORDS[mates] || mates} other people` : 'other person'} with the same number.` : ''}`]);
    if (pool.length) {
      const span = q => { const ns = q.teams.map(t => t.seed); return `${q.teams.length > 2 && ns.at(-1) - ns[0] === ns.length - 1 ? `Teams ${ns[0]}–${ns.at(-1)}` : list(q.teams.map(t => t.name))} ${q.teams.length > 1 ? 'are' : 'is'} Pool ${q.name}`; };
      const home = c.poolCourts && c.courts > 1 && c.pools <= c.courts ? p.pools.map((q, i) => ` on court ${Array.from({ length: c.courts }, (_, m) => m).filter(m => m % c.pools === i).map(m => m + 1).join(' and ')}`) : p.pools.map(() => '');
      const who = c.hat ? `${p.pools.map((q, i) => span(q) + home[i]).join(', ')}.` : home[0] ? `${p.pools.map((q, i) => `Pool ${q.name} plays${home[i]}`).join(', ')}.` : '';
      steps.push([c.start, 'Pool play', `${who} ${c.poolGames ? `Every team plays ${c.poolGames} games` : 'Every team plays everyone in its pool once'}, one set to ${c.poolPoints}.`.trim()]);
    }
    if (br.length) {
      const all = cups.reduce((s, b) => s + b.entrants.length, 0) === n, out = c.playoff === 'single' ? 'Lose and you’re out.' : 'Until the semifinals you can lose once and keep playing.';
      const top = c.advance === 1 ? 'The winner of each pool goes' : `The top ${c.advance} in each pool go`;
      const who = !pool.length ? '' : !c.advance ? 'Every team goes to the playoffs.' : two ? `${top} to gold, ${c.silver === E.REST ? 'everyone else goes' : c.silver === 1 ? 'the next team goes' : `the next ${c.silver} go`} to silver${all ? `, so every team plays at least ${p.guaranteed} games` : ''}.` : `${top} to the playoffs.`;
      steps.push([E.clock(br[0].start), pool.length ? 'Brackets' : 'Bracket', `${who} ${out} Games to ${c.playoffPoints}.`.trim()]);
      const fin = br.filter(g => g.label === 'Final'), main = fin.find(E.isFinale) || fin[0];
      if (main) steps.push([E.clock(Math.min(...fin.map(g => g.start))), fin.length > 1 ? 'Finals' : 'Final', `${two ? `Gold final is ${finalTo(c)}, silver final is to ${c.playoffPoints}.` : `The final is ${finalTo(c)}.`} Done about ${E.clock(p.finish)}.`]);
    } else steps.push([E.clock(p.finish), 'Done', 'That’s the last pool game.']);
    const T = 128;
    k.line(`M${x0} ${y}H${x0 + W}`, RULE, 1);
    for (const [at, head, text] of steps) {
      const when = at ? /M$/.test(at) ? at : E.clock(E.toMin(at)) : '';
      k.text(when, x0 + 8, y + 30, 19, { w: 800, fill: WATER });
      k.text(head, x0 + T, y + 30, 19, { w: 800 });
      const end = text ? para(k, measure, text, x0 + T, y + 55, 17, W - T - 8) : y + 38;
      y = end + 4;
      k.line(`M${x0} ${y}H${x0 + W}`, RULE, 1);
    }
    y += 28;
    const notes = [];
    if (pool.length) notes.push('Pool places go by wins, then point difference, then head-to-head.');
    notes.push(`Times are estimates, so be ready when the game before yours${c.courts > 1 ? ' on your court' : ''} ends.`);
    y = para(k, measure, notes.join(' '), x0, y, 16, W, { fill: SOFT });

    if (pool.length) {
      y = H2(k, 'Your pool games', x0, y + 34);
      const teams = p.pools.flatMap(q => q.teams.map(t => ({ t, q }))), half = Math.ceil(teams.length / 2), colW = (W - 30) / 2;
      teams.forEach(({ t, q }, i) => {
        const x = x0 + (i >= half ? colW + 30 : 0), ry = y + (i % half) * 50, gs = E.teamGames(p, t.name).filter(g => g.stage === 'pool');
        k.text(t.name, x + 4, ry + 31, 18, { w: 700, fill: POOL[q.name][0], max: colW * 0.45 });
        k.text(gs.map(g => hm(g.start)).join(', '), x + colW - 4, ry + 24, 17, { at: 'end' });
        k.text(`Games ${gs.map(g => g.no).join(', ')}`, x + colW - 4, ry + 42, 13, { fill: SOFT, at: 'end' });
        k.line(`M${x} ${ry + 50}H${x + colW}`, RULE, 1);
      });
      y += half * 50;

      y = H2(k, 'Pool play', x0, y + 44);
      const courts = Math.max(...pool.map(g => g.court)), TW = 76, cw = Math.max(260, (W - TW) / courts), rowH = 56;
      k.rect(x0, y, TW + cw * courts, 36, WATER);
      k.text('Time', x0 + 12, y + 24, 16, { w: 600, fill: '#fff' });
      for (let i = 0; i < courts; i++) k.text(`Court ${i + 1}`, x0 + TW + i * cw + 12, y + 24, 16, { w: 600, fill: '#fff' });
      y += 36;
      const rows = [...new Set(pool.map(g => g.start))].sort((a, b) => a - b);
      for (const t of rows) {
        k.text(hm(t), x0 + 12, y + 27, 18, { w: 800 });
        for (const g of pool.filter(g => g.start === t)) {
          const x = x0 + TW + (g.court - 1) * cw, [strong, tint] = POOL[g.pool];
          k.rect(x, y, cw, rowH, tint);
          k.text(`Game ${g.no}`, x + 12, y + 20, 13, { w: 700, fill: strong });
          k.text(`${g.a.name} vs ${g.b.name}`, x + 12, y + 42, 17, { max: cw - 24 });
        }
        y += rowH;
        k.line(`M${x0} ${y}H${x0 + TW + cw * courts}`, '#ffffff', 2);
      }
      return { w: Math.max(x0 + W, x0 + TW + cw * courts), h: y };
    }
    return { w: x0 + W, h: y };
  };

  const bottom = (k, x0, y0) => {
    let y = y0 + 10, w = x0 + W;
    y = H2(k, pool.length ? 'Brackets' : 'Bracket', x0, y + 14);
    const skip = [];
    if (pool.length) for (const b of cups) {
      const gs = br.filter(g => g.cup === b.cup), first = new Set(gs.filter(g => g.col === 0 && g.side === 'W').flatMap(g => [g.a, g.b]).filter(s => s.kind === 'place').map(s => s.rank));
      const late = [...new Set(gs.flatMap(g => [g.a, g.b]).filter(s => s.kind === 'place' && !first.has(s.rank)).map(s => s.rank))].sort((a, b) => a - b);
      if (late.length && gs.some(g => g.col === 0 && g.side === 'W' && g.label !== 'Final')) {
        const g = gs.find(g => [g.a, g.b].some(s => s.kind === 'place' && s.rank === late[0]));
        skip.push(`${list(late.map(E.ordinal))} place in each pool ${late.length > 1 ? 'go' : 'goes'} straight to the ${b.cup ? `${b.cup} ` : ''}${g.label.toLowerCase()}${/final$/.test(g.label) ? 's' : ''}.`);
      }
    }
    y = para(k, measure, `${c.playoff === 'single' ? 'Lose and you’re out.' : 'Until the semifinals you can lose once and keep playing.'} Games to ${c.playoffPoints}, and the ${two ? 'gold ' : ''}final is ${finalTo(c)}. ${skip.join(' ')}`.trim(), x0, y + 14, 16, W, { fill: SOFT });
    for (const b of cups) {
      const ranks = b.entrants.map(e => e.rank).filter(Boolean), [strong, tint] = b.cup ? CUP[b.cup] : [WATER, '#dcf0f2'];
      const who = pool.length && ranks.length ? Math.min(...ranks) === Math.max(...ranks) ? `${E.ordinal(ranks[0])} in each pool` : Math.min(...ranks) === 1 ? `top ${Math.max(...ranks)} in each pool` : `${E.ordinal(Math.min(...ranks))} to ${E.ordinal(Math.max(...ranks))} in each pool` : '';
      y += 18;
      const art = pen(measure), r = drawBracket(art, measure, p, b.cup, x0, y + 40, true);
      if (cups.length > 1 || pool.length) {
        k.rect(x0, y, Math.max(W, r.w - x0), 32, tint);
        k.text(`${bracketName(p, b.cup)}${who ? `: ${who}` : ''}`, x0 + 10, y + 23, 19, { w: 800, fill: strong });
      }
      k.out.push(...art.out);
      y = r.h + 14; w = Math.max(w, r.w);
    }
    if (lost) {
      y = H2(k, 'If we lose a court', x0, y + 40);
      const bullets = ['Keep playing in game-number order. When a court opens up, the next game on the list goes on it. Game numbers never change.', 'Everything after that runs later than the times shown.'];
      if (guide) bullets.push(`To finish by ${E.clock(guide.end)}, bracket games may get shorter${cups.some(b => b.cup === 'silver') ? ', and the silver bracket may be cut down or cancelled' : ''}. ${guide.breakMinutes ? `Brackets start ${guide.breakMinutes} minutes after pool play ends. ` : ''}We check that time and the courts, and use the first line that fits:`);
      y += 8;
      for (const b of bullets) { k.text('•', x0 + 4, y + 20, 17); y = para(k, measure, b, x0 + 22, y + 20, 17, W - 22) - 14; y += 6; }
      if (guide) { y = guideTables(k, measure, guide, x0, y + 14, W); y = para(k, measure, guide.during, x0, y + 4, 16, W, { fill: SOFT }); }
    }
    return { w, h: y };
  };
  return paged(p, 'Player plan', measure, br.length || lost ? [top, bottom] : [top]);
}

/* ---------- organizer: finish-by guide ---------- */

function guideSheet(p, measure, g) {
  return sheet(p, `Finish by ${E.clock(g.end)}`, measure, (k, x0, y0) => {
    const W = 860, pools = p.pools.length > 0;
    let y = para(k, measure, `${pools ? `Pool play stays as planned. When it ends, add the ${g.breakMinutes}-minute break: that’s when the brackets start.` : 'Look at when the brackets start.'} Check that time and how many courts you have, then use the first line that fits.`, x0, y0 + 14, 18, W);
    y = guideTables(k, measure, g, x0, y + 8, W);
    y = para(k, measure, g.during, x0, y + 6, 18, W);
    y = para(k, measure, 'Game numbers don’t change. Just skip the games you’re not playing. The times on the other sheets assume the brackets as planned.', x0, y + 10, 18, W, { fill: SOFT });
    return { w: x0 + W, h: y };
  });
}

/* ---------- hat draw: slips and team list ---------- */

function slipsSheet(p, measure) {
  const c = p.config, sw = 200, sh = 104, per = 4 * 9;
  const slips = Array.from({ length: c.players }, () => c.teams).flat();
  const draw = some => {
    const rows = Math.ceil(some.length / 4), W = 4 * sw + PAD * 2, H = rows * sh + PAD * 2, k = pen(measure);
    k.rect(0, 0, W, H, '#ffffff');
    some.forEach((t, i) => {
      const x = PAD + (i % 4) * sw, y = PAD + Math.floor(i / 4) * sh, gs = E.teamGames(p, t), q = p.pools.find(q => q.teams.some(x => x.name === t));
      k.rect(x, y, sw, sh, 'none', { stroke: '#8fabb0', sw: 1 });
      k.text(t, x + sw / 2, y + 34, 28, { w: 800, at: 'middle', max: sw - 16 });
      if (q) k.text(`Pool ${q.name}`, x + sw / 2, y + 54, 15, { w: 700, fill: POOL[q.name][0], at: 'middle' });
      const pg = gs.filter(g => g.stage === 'pool');
      if (pg.length) k.text(`Game${pg.length > 1 ? 's' : ''} ${list(pg.map(g => g.no))}`, x + sw / 2, y + 74, 14, { at: 'middle', max: sw - 12 });
      if (gs[0]) k.text(`First up about ${E.clock(gs[0].start)}`, x + sw / 2, y + 93, 14, { at: 'middle', fill: SOFT });
    });
    for (let i = 0; i <= 4; i++) k.line(`M${PAD + i * sw} ${PAD}V${PAD + rows * sh}`, '#8fabb0', 1, '5 4');
    for (let r = 0; r <= rows; r++) k.line(`M${PAD} ${PAD + r * sh}H${PAD + 4 * sw}`, '#8fabb0', 1, '5 4');
    return { w: W, h: H, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}" role="img" aria-label="Draw slips">${k.out.join('')}</svg>` };
  };
  const all = draw(slips), pages = [];
  for (let i = 0; i < slips.length; i += per) pages.push(draw(slips.slice(i, i + per)));
  return { ...all, name: 'Draw slips', ...(pages.length > 1 ? { pages } : {}) };
}

function rosterSheet(p, measure) {
  const c = p.config;
  return sheet(p, 'Team list', measure, (k, x0, y0) => {
    const pools = p.pools.length > 0, cols = [['Team', 120], ...Array.from({ length: c.players }, () => ['Player', Math.max(110, Math.min(220, 620 / c.players))])];
    if (pools) cols.push(['Pool', 64], ['Pool games', 150]);
    const W = cols.reduce((s, x) => s + x[1], 0), rowH = 52;
    let y = y0 + 6, x = x0;
    k.rect(x0, y, W, 36, WATER);
    for (const [label, w] of cols) { k.text(label, x + 10, y + 24, 16, { w: 600, fill: '#fff' }); x += w; }
    y += 36;
    for (const t of c.teams) {
      const q = p.pools.find(q => q.teams.some(x => x.name === t)), [strong, tint] = q ? POOL[q.name] : [WATER, '#dcf0f2'];
      k.rect(x0, y, cols[0][1], rowH, tint);
      k.text(t, x0 + 10, y + 32, 19, { w: 800, fill: strong, max: cols[0][1] - 16 });
      if (pools) {
        const gx = x0 + W - 214;
        k.text(q.name, gx + 12, y + 32, 17);
        k.text(E.teamGames(p, t).filter(g => g.stage === 'pool').map(g => g.no).join(', '), gx + 76, y + 32, 17);
      }
      y += rowH;
      k.line(`M${x0} ${y}H${x0 + W}`, RULE, 1);
      let lx = x0; for (const [, w] of cols.slice(0, -1)) { lx += w; k.line(`M${lx} ${y - rowH}V${y}`, RULE, 1); }
    }
    return { w: x0 + W, h: y };
  });
}

function sheets(p, measure) {
  const out = [{ key: 'order', ...orderSheet(p, measure) }];
  if (p.pools.length) out.push({ key: 'pools', ...poolsSheet(p, measure) });
  for (const b of p.brackets) out.push({ key: b.cup || 'bracket', ...bracketSheet(p, measure, b.cup) });
  out.push({ key: 'schedule', ...scheduleSheet(p, measure) });
  out.splice(1, 0, { key: 'plan', ...planSheet(p, measure) });
  const g = E.shortGuide(p);
  if (g) out.push({ key: 'guide', ...guideSheet(p, measure, g) });
  if (p.config.hat) out.push({ key: 'slips', ...slipsSheet(p, measure) }, { key: 'roster', ...rosterSheet(p, measure) });
  return out;
}

const Sheets = { sheets, FONT };
if (typeof module !== 'undefined' && module.exports) module.exports = Sheets; else root.Sheets = Sheets;
})(typeof globalThis !== 'undefined' ? globalThis : this);
