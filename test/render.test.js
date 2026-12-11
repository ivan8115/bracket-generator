'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../web/engine.js');
const S = require('../web/render.js');

const measure = (t, size, w) => String(t).length * size * (w >= 700 ? 0.55 : 0.5);
const names = n => Array.from({ length: n }, (_, i) => `Team name ${i + 1}`);

test('every sheet draws with finite sizes and no missing values, across many setups', () => {
  let n = 0;
  for (const t of [5, 7, 12, 13, 24]) for (const format of ['pools+playoffs', 'bracket', 'pools']) for (const courts of [1, 2, 3])
    for (const hat of [false, true]) for (const end of ['', '17:00']) for (const silver of [0, E.REST]) {
      const c = { ...structuredClone(E.DEFAULTS), teams: names(t), format, courts, hat, hatTeams: t, players: 3, end, silver, advance: 2,
        pools: Math.max(1, Math.min(4, Math.floor(t / 5))), playoff: format === 'bracket' && t >= 5 ? 'double' : 'single',
        arrive: '08:30', arriveNote: 'Courts open', drawAt: '08:45', changes: courts > 1 && t % 2 ? [{ at: '11:00', courts: 1 }] : [] };
      if (E.problems(c).length) continue;
      const p = E.plan(c, 3), keys = [];
      for (const s of S.sheets(p, measure)) {
        keys.push(s.key);
        for (const x of [s, ...(s.pages || [])]) {
          assert.ok(Number.isFinite(x.w) && Number.isFinite(x.h) && x.w > 0 && x.h > 0, `${s.key} size`);
          assert.doesNotMatch(x.svg, /NaN|undefined|Infinity/, `${t} teams, ${format}, ${courts} courts: ${s.key}`);
        }
      }
      assert.equal(keys.includes('slips') && keys.includes('roster'), hat);
      assert.equal(keys.includes('guide'), !!end && format !== 'pools');
      assert.ok(keys.includes('plan'));
      n++;
    }
  assert.ok(n > 150, `${n} setups`);
});

test('draw slips: one per player, 36 to a printed page', () => {
  const c = { ...structuredClone(E.DEFAULTS), hat: true, hatTeams: 14, players: 3 };
  const slips = S.sheets(E.plan(c, 3), measure).find(s => s.key === 'slips');
  assert.equal(slips.pages.length, 2);
  assert.equal((slips.svg.match(/>Team \d+</g) || []).length, 42);
});
