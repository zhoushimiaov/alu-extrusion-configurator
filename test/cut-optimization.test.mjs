import test from 'node:test';
import assert from 'node:assert/strict';
import { planProfileCuts, buildCutPlanCsv } from '../src/core/cutOptimization.js';

// The same test runs both in staging and after its two files are copied to the
// repository. Builders are always loaded from the real repository, not mocks.
const projectRoot = import.meta.url.includes('/.openclaw/tmp/alu-stage/')
  ? new URL('../../../../', import.meta.url)
  : new URL('../', import.meta.url);
const { computeGlbStats } = await import(new URL('src/core/buildGlbFrame.js', projectRoot));
const { buildReviewedShelf } = await import(new URL('src/core/buildReviewedShelf.js', projectRoot));

const gradient = { addColorStop() {} };
const context = new Proxy({}, {
  get(target, key) {
    if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
    return target[key] ?? (() => {});
  },
  set(target, key, value) { target[key] = value; return true; },
});
globalThis.document = { createElement: () => ({ width: 256, height: 256, getContext: () => context }) };

function close(actual, expected, message = '') {
  assert.ok(Math.abs(actual - expected) < 1e-7, `${message}: ${actual} != ${expected}`);
}

function assertConservation(result) {
  let bars = 0, net = 0, purchased = 0, remainder = 0, kerf = 0;
  for (const { parts, plan } of result.groups) {
    const expectedCounts = new Map(parts.map(part => [part.id, part.quantity]));
    const actualCounts = new Map();
    let groupNet = 0, groupRest = 0;
    for (const bin of plan.bins) {
      let used = 0;
      for (const cut of bin.cuts) {
        actualCounts.set(cut.id, (actualCounts.get(cut.id) || 0) + 1);
        groupNet += cut.length;
        used += cut.length + plan.kerf;
      }
      close(bin.used, used, 'bar used includes one kerf per piece');
      close(bin.remainder, plan.stockLength - used, 'bar remainder');
      assert.ok(bin.remainder >= -1e-8);
      groupRest += bin.remainder;
    }
    assert.deepEqual(actualCounts, expectedCounts);
    close(plan.totalLength, groupNet, 'group net');
    close(plan.kerfLoss, plan.pieceCount * plan.kerf, 'group kerf');
    close(plan.purchasedLength, plan.bins.length * plan.stockLength, 'group purchased');
    close(plan.wasteLength, groupRest, 'group remainder');
    close(plan.purchasedLength, groupNet + plan.kerfLoss + groupRest, 'group conservation');
    bars += plan.bins.length;
    net += groupNet;
    purchased += plan.purchasedLength;
    remainder += groupRest;
    kerf += plan.kerfLoss;
  }
  assert.equal(result.totals.barCount, bars);
  close(result.totals.netLengthMm, net);
  close(result.totals.purchasedLengthMm, purchased);
  close(result.totals.remainderMm, remainder);
  close(result.totals.kerfLossMm, kerf);
  close(purchased, net + kerf + remainder, 'total conservation');
}

const cut = (lengthMm, qty = 1, spec = '2020 背横梁', section = '20×20') =>
  ({ spec, section, len: lengthMm / 1000, qty });

// Independent exhaustive minimum-bin oracle for small integer instances.
function bruteForceMin(lengths, stock, kerf) {
  const demands = lengths.map(length => length + kerf).sort((a, b) => b - a);
  let best = demands.length;
  const used = [];
  function search(index) {
    if (index === demands.length) { best = Math.min(best, used.length); return; }
    if (used.length >= best) return;
    const seen = new Set();
    for (let i = 0; i < used.length; i++) {
      if (seen.has(used[i]) || used[i] + demands[index] > stock) continue;
      seen.add(used[i]);
      used[i] += demands[index];
      search(index + 1);
      used[i] -= demands[index];
    }
    used.push(demands[index]);
    search(index + 1);
    used.pop();
  }
  search(0);
  return best;
}

test('real GLB and reviewed shelf BOM keep separate sections, exclude panels and preserve their inputs', () => {
  const glbCfg = { levels: 6, decks: Array(6).fill('rib'), color: 'silver' };
  const glb = computeGlbStats(glbCfg);
  const shelfCfg = { series: '2020', color: 'silver', panelColor: 'white', sidePanels: true,
    decks: ['acrylic', 'rib', 'rib', 'rib', 'rib', 'rib'], props: false };
  const shelf = buildReviewedShelf(shelfCfg, false).stats;
  const source = { cutList: [...glb.cutList, ...shelf.cutList], hardware: [...glb.hardware, ...shelf.hardware], panes: shelf.panes };
  const original = structuredClone(source);
  const originalCfg = structuredClone(shelfCfg);
  const result = planProfileCuts(source, shelfCfg);
  assert.deepEqual(source, original);
  assert.deepEqual(shelfCfg, originalCfg);

  const byPart = name => result.groups.find(group => group.parts.some(part => part.name === name));
  const posts = byPart('GLB 30×30 通高立柱');
  assert.equal(posts, byPart('GLB 30×30 分段立柱'));
  assert.notEqual(posts.key, byPart('GLB 30×30 进深梁').key);
  assert.notEqual(byPart('GLB 20×20 精确层板条').key, byPart('2020 立柱').key);
  assert.notEqual(byPart('GLB 20×10 板下横条').key, posts.key);
  assert.ok(byPart('型材层板条'));
  assert.match(byPart('侧板条').label, /哑白/);
  assert.ok(result.excluded.some(item => item.name === '磨砂亚克力层板'));
  assert.ok(result.excluded.some(item => item.name.includes('角件')));
  assert.equal(byPart('GLB 20×20 精确层板条').plan.pieceCount, 972);
  assertConservation(result);
});

test('20×20, 20×40 and strip families use their configured finish, including panel default', () => {
  const stats = { cutList: [cut(400, 1, '2020 立柱'), cut(400, 1, '2040 背横梁', '20×40'),
    cut(400, 1, '型材层板条', '24×16'), cut(400, 1, '侧板条', '24×8')] };
  const silver = planProfileCuts(stats, {});
  const black = planProfileCuts(stats, { color: 'black', panelColor: 'black' });
  assert.equal(silver.groups.length, 4);
  for (let i = 0; i < 4; i++) assert.notEqual(silver.groups[i].key, black.groups[i].key);
  assert.match(silver.groups[3].label, /镀锌银灰/);
  assert.match(black.groups[3].label, /哑黑/);
  assert.match(black.groups[0].label, /黑色/);
});

test('net length rather than span is used and precision is conservatively rounded', () => {
  const result = planProfileCuts({ cutList: [
    { ...cut(123.456789), span: 5 },
    { ...cut(300), span: 9 },
  ] }, {}, { stockLengthMm: 1000, kerfMm: 0.25 });
  assert.deepEqual(result.groups[0].parts.map(part => part.lengthMm), [123.457, 300]);
  close(result.groups[0].plan.totalLength, 423.457);
  close(result.groups[0].plan.kerfLoss, 0.5);
  assertConservation(result);
  assert.match(result.warnings[0], /0\.001 mm/);
});

test('exact decimal capacity and a kerf for every piece, including the last', () => {
  const result = planProfileCuts({ cutList: [cut(300, 2)] }, {}, { stockLengthMm: 600.6, kerfMm: 0.3 });
  const plan = result.groups[0].plan;
  assert.equal(plan.bins.length, 1);
  close(plan.bins[0].used, 600.6);
  assert.equal(plan.bins[0].remainder, 0);
  assertConservation(result);
  assert.throws(() => planProfileCuts({ cutList: [cut(600)] }, {}, { stockLengthMm: 600, kerfMm: 3 }),
    error => error instanceof RangeError && error.message.includes('2020 背横梁') && error.message.includes('600 mm'));
});

test('180 deterministic small cases match an independent exhaustive optimum', () => {
  let state = 0x91baf021;
  const random = max => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state % max; };
  for (let iteration = 0; iteration < 180; iteration++) {
    const lengths = Array.from({ length: 4 + random(7) }, () => 15 + random(83));
    const stock = 100, kerf = 3;
    const result = planProfileCuts({ cutList: lengths.map(length => cut(length)) }, {}, { stockLengthMm: stock, kerfMm: kerf });
    const plan = result.groups[0].plan;
    assert.equal(plan.bins.length, bruteForceMin(lengths, stock, kerf), `case ${iteration}: ${lengths}`);
    assert.equal(plan.optimal, true, `case ${iteration}: proof required`);
    assertConservation(result);
  }
});

test('large uniform batch is proved with a per-size lower bound; mixed large batches do not claim proof', () => {
  const start = performance.now();
  const uniform = planProfileCuts({ cutList: [cut(400, 972, 'GLB 20×20 精确层板条')] }, {});
  const elapsed = performance.now() - start;
  const plan = uniform.groups[0].plan;
  assert.equal(plan.bins.length, 70);
  assert.equal(plan.lowerBound, 70);
  assert.equal(plan.optimal, true);
  assert.ok(elapsed < 500, `972 pieces took ${elapsed.toFixed(1)} ms`);
  assertConservation(uniform);

  const mixed = planProfileCuts({ cutList: [cut(70, 300), cut(40, 300)] }, {}, { stockLengthMm: 100, kerfMm: 0 });
  assert.equal(mixed.groups[0].plan.bins.length, 450);
  assert.equal(mixed.groups[0].plan.optimal, false);
  assert.match(mixed.groups[0].plan.method, /skipped/);
  assertConservation(mixed);
});

test('unknown sections, sheets, items, hardware and panes are explicitly excluded', () => {
  const result = planProfileCuts({
    cutList: [cut(400, 1, '型材层板条', '24×16'), cut(400, 1, '未知层板条', '24×16'),
      cut(400, 1, '未知 20×10 背梁', '20×10'), cut(400, 1, '亚克力', '板'), cut(400, 1, '附件', '件'),
      { ...cut(400), spec: '平板', pricedViaPane: true }],
    hardware: [{ name: '螺钉', qty: 4 }], panes: [{ label: '玻璃' }],
  }, {});
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].parts[0].name, '型材层板条');
  for (const name of ['未知层板条', '未知 20×10 背梁', '亚克力', '附件', '平板', '螺钉', '玻璃']) {
    assert.ok(result.excluded.some(item => item.name === name && item.reason), name);
  }
});

test('invalid stock, kerf, lengths and quantities throw; an oversize message identifies the part', () => {
  const good = { cutList: [cut(100)] };
  for (const stockLengthMm of [0, -1, Infinity, NaN, '6000']) {
    assert.throws(() => planProfileCuts(good, {}, { stockLengthMm }), RangeError);
  }
  for (const kerfMm of [-1, Infinity, NaN, '3']) {
    assert.throws(() => planProfileCuts(good, {}, { kerfMm }), RangeError);
  }
  for (const len of [0, -1, Infinity, NaN, '1']) {
    assert.throws(() => planProfileCuts({ cutList: [{ ...cut(100), len }] }, {}), RangeError);
  }
  for (const qty of [0, -1, 0.5, Infinity, NaN, '1', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => planProfileCuts({ cutList: [{ ...cut(100), qty }] }, {}), RangeError);
  }
  assert.throws(() => planProfileCuts({ cutList: [cut(6001)] }, {}),
    error => error instanceof RangeError && error.message.includes('2020 背横梁') && error.message.includes('6001 mm'));
  assert.throws(() => planProfileCuts({}, {}), TypeError);
});

test('CSV has BOM, complete bars and totals, supply caveats, exclusions and protects formula fields', () => {
  const names = ['=1+1', '+SUM(1)', '-1+2', '@cmd', '  =cmd', '\t=cmd'];
  const result = planProfileCuts({ cutList: [cut(300, 2), ...names.map(spec => ({ spec, section: '未知', len: 1, qty: 1 }))] }, {});
  result.groups[0].label = '=malicious group';
  result.groups[0].plan.bins[0].cuts[0].name = '+malicious cut';
  const csv = buildCutPlanCsv(result);
  assert.ok(csv.startsWith('\ufeff'));
  assert.ok(csv.includes("\"'=malicious group\""));
  assert.ok(csv.includes("\"'+malicious cut\""));
  for (const name of names) assert.ok(csv.includes(`"'${name}"`), `protected ${JSON.stringify(name)}`);
  for (const label of ['原料长度 mm', '锯缝 mm', '原料编号', '刀次', '构件 ID', '余料 mm', '合计', '供料说明', '尚未核验', '排除', '已证明最少根数']) {
    assert.ok(csv.includes(label), label);
  }
});
