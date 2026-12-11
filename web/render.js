/* Draws the three printable sheets (pools, schedule, bracket) as SVG text.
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

function bracketSheet(p, measure, cup) {
  const name = cup ? `${cup[0].toUpperCase()}${cup.slice(1)} bracket` : p.pools.length ? 'Playoffs' : 'Bracket';
  return sheet(p, name, measure, (k, x0, y0) => {
    const games = p.games.filter(g => g.stage === 'playoff' && g.cup === cup), prize = cup ? CUP[cup][2] : SUN, byId = new Map(games.map(g => [g.id, g]));
    const double = games.some(g => g.side === 'L'), final = games.find(g => g.label === 'Final');
    const strip = 24, row = 29, H = strip + row * 2, leaf = H + 20, gapX = 44;
    const chipW = s => s.kind === 'from' ? 0 : 34;
    const width = Math.min(330, Math.max(252, ...games.flatMap(g => [g.a, g.b]).map(s => measure(E.slotText(s), 17, 600) + chipW(s) + 60)));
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
      const { x, y } = at.get(g.id), [strong, tint] = look(g), isFinal = g === final, boxes = g.sets;
      k.rect(x, y, width, H, '#fff');
      k.rect(x, y, width, strip, isFinal ? prize : tint);
      const c = isFinal ? INK : strong;
      k.text(`Game ${g.no}`, x + 10, y + 17, 15, { w: 800, fill: c });
      k.text(`About ${E.clock(g.start)}`, x + width / 2 + 2, y + 17, 15, { w: 600, fill: c, at: 'middle' });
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
    k.line(`M${f.x + width} ${cy}H${cx}`, INK, 2.5);
    k.rect(cx, cy - 34, 210, 68, prize);
    k.text(cup ? `${cup[0].toUpperCase()}${cup.slice(1)} champion` : 'Champion', cx + 14, cy - 11, 18, { w: 800 });
    k.line(`M${cx + 14} ${cy + 20}h182`, INK, 1.5);
    if (final.sets === 3) k.text('Sets to 21, 21, then 15 if needed', f.x, f.y + H + 20, 15, { fill: SOFT });
    const right = Math.max(cx + 210, double ? x0 + finalsAt * (width + gapX) + 150 : 0);
    return { w: right, h: Math.max(bottom - 20, final.sets === 3 ? f.y + H + 24 : 0) };
  });
}

function sheets(p, measure) {
  const out = [{ key: 'order', ...orderSheet(p, measure) }];
  if (p.pools.length) out.push({ key: 'pools', ...poolsSheet(p, measure) });
  for (const b of p.brackets) out.push({ key: b.cup || 'bracket', ...bracketSheet(p, measure, b.cup) });
  out.push({ key: 'schedule', ...scheduleSheet(p, measure) });
  return out;
}

const Sheets = { sheets, FONT };
if (typeof module !== 'undefined' && module.exports) module.exports = Sheets; else root.Sheets = Sheets;
})(typeof globalThis !== 'undefined' ? globalThis : this);
