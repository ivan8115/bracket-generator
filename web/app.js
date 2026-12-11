(function () {
'use strict';
const E = window.Engine, $ = id => document.getElementById(id), KEY = 'tournament-planner-v2';
const face = document.createElement('style');
face.textContent = window.SHEET_FONTS;
document.head.append(face);

const SAMPLE = {
  ...structuredClone(E.DEFAULTS), title: 'Saturday Open', subtitle: 'Sample event. Type over anything.',
  teams: ['Net Gains', 'Block Party', 'Sets on the Beach', 'Served Cold', 'Dig Dug', 'Over It', 'Low Tide', 'Ace of Base Line', 'Sandy Cheeks', 'Bump Day', 'The Sand Witches', 'Side Out'],
};
let c = SAMPLE, current = null, drawn = [], tab = 'order', past = [], timer = 0, lostOpen = true;

/* ---------- sizes of text ---------- */
const ctx = document.createElement('canvas').getContext('2d');
const measure = (s, size, w) => { ctx.font = `${w} ${size}px ${window.Sheets.FONT}`; return ctx.measureText(String(s)).width; };

/* ---------- form ---------- */
const escape = s => String(s).replace(/[&<>"']/g, x => `&#${x.charCodeAt(0)};`);

function fill() {                                  // settings -> form
  for (const k of ['title', 'subtitle', 'poolFill', 'playoff', 'courts', 'rest', 'poolPoints', 'poolMinutes', 'playoffPoints', 'playoffMinutes', 'final', 'finalMinutes', 'breakMinutes', 'start', 'end', 'hatTeams', 'players', 'drawAt', 'arrive', 'arriveNote'])
    if (document.activeElement !== $(k) || $(k).tagName === 'SELECT') $(k).value = c[k];
  if (document.activeElement !== $('teams')) $('teams').value = c.teams.join('\n');
  document.querySelectorAll('[name=format]').forEach(r => { r.checked = r.value === c.format; });
  document.querySelectorAll('[name=hat]').forEach(r => { r.checked = r.value === (c.hat ? 'draw' : 'names'); });
  $('poolCourts').checked = c.poolCourts; $('planLost').checked = c.planLost;
  if (!$('changes').contains(document.activeElement) || document.activeElement.tagName === 'BUTTON') $('changes').innerHTML = c.changes.map((x, i) => `<div class="change">
    <label>From <input type="time" id="at${i}" data-i="${i}" data-k="at" value="${x.at}"></label>
    <label>Courts <input type="number" id="n${i}" data-i="${i}" data-k="courts" min="1" max="12" inputmode="numeric" value="${x.courts}"></label>
    <button type="button" data-drop="${i}">Remove</button></div>`).join('');
  $('addChange').hidden = c.changes.length >= 6;
  choices();
}

function choices() {                               // options that depend on other settings
  const n = c.hat ? c.hatTeams : c.teams.length;
  $('named').hidden = c.hat; $('drawn').hidden = !c.hat; $('shuffle').hidden = c.hat; $('poolFill').parentElement.hidden = c.hat;
  const most = Math.max(1, Math.min(8, Math.floor(n / 3)), c.pools);
  const size = k => { const lo = Math.floor(n / k), hi = Math.ceil(n / k); return lo === hi ? `${lo} teams each` : `${lo} or ${hi} teams`; };
  $('pools').innerHTML = Array.from({ length: most }, (_, i) => `<option value="${i + 1}">${i + 1}${n ? ` (${size(i + 1)})` : ''}</option>`).join('');
  $('pools').value = c.pools;
  const opt = (v, text) => `<option value="${v}">${text}</option>`, upTo = (k, f) => Array.from({ length: Math.max(0, k) }, (_, i) => f(i + 1)).join('');
  const deep = Math.max(1, Math.ceil(n / c.pools)), all = deep - 1;
  $('poolGames').innerHTML = opt(0, `Everyone once${all > 0 ? ` (${all})` : ''}`) + upTo(Math.max(2 * all, c.poolGames), i => i === all && i !== c.poolGames ? '' : opt(i, i));
  $('poolGames').value = c.poolGames;
  $('advance').innerHTML = upTo(Math.max(deep - 1, c.advance), i => opt(i, i === 1 ? 'Pool winners' : `Top ${i} per pool`)) + opt(0, 'Every team');
  $('advance').value = c.advance;
  $('silver').innerHTML = opt(E.REST, 'Everyone else') + upTo(Math.max(deep - 1, c.silver === E.REST ? 0 : c.silver), i => opt(i, `Next ${i} per pool`)) + opt(0, 'None');
  $('silver').value = c.silver;
  const two = c.format === 'pools+playoffs' && c.silver > 0;
  $('goldName').textContent = two ? 'Gold bracket' : 'Playoffs'; $('finalName').textContent = two ? 'Gold final' : 'Final';
  $('count').textContent = n;
  const pools = c.format !== 'bracket', playoffs = c.format !== 'pools';
  document.querySelectorAll('[data-show]').forEach(el => { el.hidden = !{ pools, playoffs, both: pools && playoffs }[el.dataset.show]; });
  $('undo').disabled = !past.length;
}

/** Applies a change. `quiet` keeps typing from filling the undo list. */
function change(next, quiet) {
  if (!quiet) { past.push(JSON.stringify(c)); if (past.length > 50) past.shift(); }
  c = { ...c, ...next };
  fill(); store(); refresh();
}
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* private window */ } };

$('form').addEventListener('submit', e => e.preventDefault());
for (const id of ['title', 'subtitle', 'arriveNote']) $(id).addEventListener('input', e => { c[id] = e.target.value; store(); later(); });
$('teams').addEventListener('focus', () => { past.push(JSON.stringify(c)); $('undo').disabled = false; });
$('teams').addEventListener('input', e => {
  c.teams = e.target.value.split('\n').map(t => t.trim().slice(0, 60)).filter(Boolean);
  choices(); store(); later();
});
$('form').addEventListener('input', e => {
  const t = e.target;
  if (t.matches('input[data-int]')) {
    const v = Math.round(Number(t.value));
    if (t.value === '' || !Number.isFinite(v) || v < +t.min || v > +t.max) return;   // wait for a usable number
    c[t.id] = v; store(); later();
  } else if (t.id === 'start' ? t.value : ['end', 'drawAt', 'arrive'].includes(t.id)) {
    c[t.id] = t.value; store(); later();
  } else if (t.dataset.i !== undefined) {
    const v = t.dataset.k === 'at' ? t.value : Math.round(Number(t.value));
    if (!v || t.dataset.k === 'courts' && (v < 1 || v > 12)) return;
    c.changes = c.changes.map((x, i) => i === +t.dataset.i ? { ...x, [t.dataset.k]: v } : x); store(); later();
  }
});
$('form').addEventListener('change', e => {
  const t = e.target;
  if (t.name === 'format') {
    const next = { format: t.value };
    next.playoff = t.value === 'bracket' && (c.hat ? c.hatTeams : c.teams.length) >= 5 ? 'double' : 'single';
    change(next);
  } else if (t.name === 'hat') change({ hat: t.value === 'draw', ...(t.value === 'draw' && !c.hat && c.teams.length >= 2 ? { hatTeams: c.teams.length } : {}) }); else if (t.matches('input[data-int]')) t.value = c[t.id];                          // drop anything out of range
  else if (t.dataset.minutes) change({ [t.id]: t.matches('[data-int]') ? +t.value : t.value, [t.dataset.minutes]: E.MINUTES[t.value] });
  else if (t.matches('select[data-int]')) change({ [t.id]: +t.value });
  else if (t.tagName === 'SELECT') change({ [t.id]: t.value });
  else if (t.type === 'checkbox') change({ [t.id]: t.checked });
});
$('addChange').addEventListener('click', () => {
  const now = new Date(), t = now.getHours() * 60 + now.getMinutes(), s = E.toMin(c.start), live = current?.ok && t > s && t < current.finish;
  const before = c.changes.at(-1), at = live ? t : Math.min(1425, (before ? E.toMin(before.at) : s) + 120);
  change({ changes: [...c.changes, { at: `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`, courts: Math.max(1, (before ? before.courts : c.courts) - 1) }] });
});
$('changes').addEventListener('click', e => {
  const i = e.target.dataset.drop; if (i !== undefined) change({ changes: c.changes.filter((_, n) => n !== +i) });
});
$('shuffle').addEventListener('click', () => {
  const t = [...c.teams];
  for (let i = t.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [t[i], t[j]] = [t[j], t[i]]; }
  change({ teams: t });
});
$('undo').addEventListener('click', () => {
  let last; const now = JSON.stringify(c);
  do last = past.pop(); while (last === now && past.length);
  if (last) { c = JSON.parse(last); fill(); store(); refresh(); }
});

/* ---------- result ---------- */
const later = () => { clearTimeout(timer); timer = setTimeout(refresh, 250); };
const span = m => { const h = Math.floor(m / 60), r = m % 60; return [h && `${h}\u00a0hr`, r && `${r}\u00a0min`].filter(Boolean).join('\u00a0'); };
const times = n => n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`;

function refresh() {
  clearTimeout(timer);
  const v = $('verdict');
  current = E.plan(c);
  const ready = current.ok;
  document.querySelector('.bar').hidden = !ready; $('say').textContent = '';
  v.className = ready && !current.late ? '' : 'over';
  if (!ready) {
    v.innerHTML = `<h2>Not quite a tournament yet</h2><ul>${current.problems.map(x => `<li>${escape(x)}</li>`).join('')}</ul>`;
    $('sheets').innerHTML = ''; drawn = [];
    return;
  }
  const p = current, courts = n => `${n} court${n > 1 ? 's' : ''}`, spare = p.limit - p.finish, ends = `about ${E.clock(p.finish)}`;
  const head = p.late ? `Runs ${span(p.late)} past ${E.clock(p.limit)}`
    : c.changes.length ? `Done ${ends} with the court change`
    : p.solo ? `Done ${ends} on ${courts(c.courts)}, ${E.clock(p.solo)} on one` : `Done ${ends}`;
  const facts = [`${p.games.length} games. Every team plays at least ${times(p.guaranteed)}.`];
  if (p.late) facts.push(`It would end ${ends}.`); else if (Number.isFinite(p.limit) && spare > 0) facts.push(`That leaves ${span(spare)} to spare.`);
  if (p.extra.length) facts.push(`The pools are uneven, so ${p.extra.join(' and ')} ${p.extra.length > 1 ? 'play' : 'plays'} one extra pool game.`);
  if (p.tight) facts.push(`A team could play back to back ${times(p.tight)}.`);
  else if (p.shortestRest !== null) facts.push(`The shortest break between a team’s games is ${span(p.shortestRest)}.`);
  v.innerHTML = `<h2>${escape(head)}</h2><p>${escape(facts.join(' '))}</p>`;
  const list = p.late ? E.fixes(c) : E.ideas(p);
  if (p.late || list.length) {
    const box = document.createElement('div');
    box.className = 'fixes';
    box.innerHTML = list.length ? `<b>${p.late ? 'Any one of these makes it fit:' : 'You could also:'}</b><div class="row"></div>`
      : '<p>No single change makes this fit. Try adding a court and shortening matches together, or drop some games.</p>';
    for (const x of list) {
      const b = document.createElement('button');
      b.type = 'button'; b.innerHTML = `${escape(x.text)}<small>ends ${E.clock(x.finish)}</small>`;
      b.addEventListener('click', () => change(x.change));
      box.querySelector('.row').append(b);
    }
    v.append(box);
  }
  const lost = E.ifCourtLost(p);
  if (lost) {
    const late = t => t > p.limit ? ' class="late"' : '', cells = r => r.map(t => `<td${late(t)}>${E.clock(t)}</td>`).join('');
    const what = document.createElement('details');
    what.className = 'lost'; what.open = lostOpen;
    what.innerHTML = `<summary>When you’d finish if you lose a court</summary><table><thead><tr><th>Down to ${courts(c.courts - 1)}</th>${lost.points.map((x, i) => `<th>${x === null ? 'Done about' : i ? `Brackets to ${x} instead` : `Brackets to ${x}`}</th>`).join('')}</tr></thead>
      <tbody><tr><td>Never</td>${cells(lost.keep)}</tr>${lost.rows.map((r, i) => `<tr><td>${i ? `From ${E.clock(r.at).replace(':00', '')}` : 'All day'}</td>${cells(r.ends)}</tr>`).join('')}</tbody></table>`;
    what.addEventListener('toggle', () => { lostOpen = what.open; });
    v.append(what);
  }
  drawn = window.Sheets.sheets(p, measure);
  if (!drawn.some(s => s.key === tab)) tab = 'order';
  $('tabs').innerHTML = drawn.map(s => `<button type="button" role="tab" id="tab-${s.key}" aria-controls="sheet-${s.key}" data-key="${s.key}">${s.name}</button>`).join('');
  $('sheets').innerHTML = drawn.map(s => `<div class="sheet${s.h > s.w ? ' tall' : ''}${s.pages ? ' paged' : ''}" role="tabpanel" id="sheet-${s.key}" aria-labelledby="tab-${s.key}" style="--min:${Math.round(Math.min(s.w, Math.max(560, s.w * 0.55)))}px">${s.pages
    ? `<div class="screen">${s.svg}</div><div class="pages">${s.pages.map(pg => `<div class="page">${pg.svg}</div>`).join('')}</div>` : s.svg}</div>`).join('');
  show(tab);
}
function show(key) {
  tab = key;
  for (const s of drawn) {
    $(`tab-${s.key}`).setAttribute('aria-selected', s.key === key);
    $(`tab-${s.key}`).tabIndex = s.key === key ? 0 : -1;
    $(`sheet-${s.key}`).hidden = s.key !== key;
    $(`sheet-${s.key}`).classList.toggle('only', s.key === key);
  }
}
$('tabs').addEventListener('click', e => { const k = e.target.dataset.key; if (k) show(k); });
$('tabs').addEventListener('keydown', e => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!step) return;
  const i = drawn.findIndex(s => s.key === tab), next = drawn[(i + step + drawn.length) % drawn.length].key;
  show(next); $(`tab-${next}`).focus();
});

/* ---------- files ---------- */
const say = s => { $('say').textContent = s; };
const slug = () => (c.title || 'tournament').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tournament';
// On claude.ai the page runs in a frame that blocks plain downloads and printing,
// so files go through its own save prompt. Checked on use: it can attach late.
const framed = window.self !== window.top, hosted = () => !!window.claude?.use;

async function save(filename, blob) {
  if (framed || hosted()) {
    const d = hosted() && await window.claude.use('downloads').catch(() => null);
    if (!d) return say('This view can’t save files. Open the page on claude.ai in a browser.');
    try { await d.save({ filename, data: blob }); say(`Saved ${filename}.`); }
    catch (e) { say(e?.code === 'declined' ? 'Not saved.' : `That didn’t save (${e?.code || 'unknown error'}). Try again.`); }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  say(`Saved ${filename}.`);
}

async function image(s) {
  const svg = s.svg.replace('>', `><style>${window.SHEET_FONTS}</style>`);
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  const scale = Math.min(2, 8000 / Math.max(s.w, s.h)), cv = document.createElement('canvas');
  cv.width = Math.round(s.w * scale); cv.height = Math.round(s.h * scale);
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  return new Promise((ok, no) => cv.toBlob(b => b ? ok(b) : no(new Error('empty image')), 'image/png'));
}

$('png').addEventListener('click', async () => {
  const s = drawn.find(x => x.key === tab); if (!s) return;
  say('Making the image.');
  try { await save(`${slug()}-${s.name.toLowerCase().replace(/ /g, '-')}.png`, await image(s)); }
  catch { say('The image could not be made in this browser. Try Print instead.'); }
});
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(E.asText(current)); say('Copied. Paste it into your group chat.'); }
  catch { say('This browser blocked copying.'); }
});
$('print').hidden = $('printOne').hidden = framed || hosted();
$('print').addEventListener('click', () => { delete document.body.dataset.only; window.print(); });
$('printOne').addEventListener('click', () => { document.body.dataset.only = tab; window.print(); });
window.addEventListener('afterprint', () => { delete document.body.dataset.only; });
$('saveFile').addEventListener('click', () => save(`${slug()}.json`, new Blob([JSON.stringify(c, null, 2)], { type: 'application/json' })));
$('openFile').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { change(E.readConfig(JSON.parse(await f.text()))); say(`Opened ${f.name}.`); }
  catch (err) { say(err instanceof SyntaxError ? `${f.name} is not a JSON file.` : err.message); }
});

/* ---------- start ---------- */
try { const s = localStorage.getItem(KEY); if (s) c = E.readConfig(JSON.parse(s)); } catch { /* start from the sample */ }
fill();
const F = "'Sofia Sans Semi Condensed'";
Promise.all([document.fonts.load(`500 16px ${F}`), document.fonts.load(`800 16px ${F}`), document.fonts.load(`600 16px ${F}`, 'ăş')]).finally(refresh);
})();
