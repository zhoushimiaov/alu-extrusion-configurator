import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig } from '../src/config/product.js';
import { parseProfileBrief } from '../src/core/profileBrief.js';
import { buildGlbFrame } from '../src/core/buildGlbFrame.js';
import { measureAssembly } from '../src/core/assemblyEnvelope.js';
import { retreatShelfBackPanels } from '../src/core/shelfBackPanel.js';

const applied = (base, patch) => normalizeConfig({ ...base, ...patch });
const supportedKeys = new Set(['bays', 'levels', 'bayWidths', 'decks', 'backs', 'sidePanels', 'series', 'color']);

test('示例描述生成可一次提交的补丁，且不修改原配置', () => {
  const base = normalizeConfig({ bays: 6, levels: 6 });
  Object.freeze(base.bayWidths);
  Object.freeze(base.decks);
  Object.freeze(base.backs);
  Object.freeze(base);
  const before = structuredClone(base);
  const { patch, summary } = parseProfileBrief('3跨，4层，每跨60厘米，黑色', base);
  assert.deepEqual(base, before);
  assert.deepEqual(patch.bayWidths, [0.6, 0.6, 0.6]);
  assert.equal(patch.bays, 3);
  assert.equal(patch.levels, 4);
  assert.equal(patch.color, 'black');
  assert.match(summary, /3 跨，4 层/);
  assert.ok(Object.keys(patch).every(key => supportedKeys.has(key)));
  const cfg = applied(base, patch);
  assert.equal(cfg.bays, 3);
  assert.equal(cfg.levels, 4);
  assert.equal(cfg.frameMode, base.frameMode);
});

test('中文数字、逐跨输入、颜色、系列和背板', () => {
  const base = normalizeConfig({ bays: 2, levels: 2, sidePanels: false, backs: ['none', 'none'] });
  const { patch, summary } = parseProfileBrief('四层三跨，逐跨60/70/80厘米，香槟，型材2020，开启背板', base);
  assert.deepEqual(patch.bayWidths, [0.6, 0.7, 0.8]);
  assert.equal(patch.bays, 3);
  assert.equal(patch.levels, 4);
  assert.equal(patch.color, 'champagne');
  assert.equal(patch.series, '2020');
  assert.equal(patch.sidePanels, true);
  assert.deepEqual(patch.backs, ['panel', 'panel', 'panel', 'panel']);
  assert.match(summary, /GLB 模型截面固定/);
  const two = parseProfileBrief('两跨两层，银色，单跨60', base);
  assert.deepEqual(two.patch.bayWidths, [0.6, 0.6]);
  assert.equal(two.patch.color, 'silver');
});

test('单位转换和逐跨末尾单位继承', () => {
  const base = normalizeConfig({ bays: 3 });
  for (const text of ['逐跨600/700/800毫米', '逐跨60cm/700mm/0.8m', '逐跨0.6/0.7/0.8米']) {
    assert.deepEqual(parseProfileBrief(text, base).patch.bayWidths, [0.6, 0.7, 0.8], text);
  }
  for (const text of ['每跨600mm', '单跨0.6米', '跨宽60cm', '框架跨距60']) {
    assert.deepEqual(parseProfileBrief(text, base).patch.bayWidths, [0.6, 0.6, 0.6], text);
  }
});

test('跨数和层数变化时正确裁补现有数组', () => {
  const base = normalizeConfig({ bays: 3, levels: 3, bayWidths: [0.6, 0.7, 0.8], decks: ['none', 'acrylic', 'rib'], backs: ['none', 'panel', 'none'] });
  const more = parseProfileBrief('四跨五层', base).patch;
  assert.deepEqual(more.bayWidths, [0.6, 0.7, 0.8, 0.57]);
  assert.deepEqual(more.decks, ['none', 'acrylic', 'rib', 'rib', 'rib']);
  assert.deepEqual(more.backs, ['none', 'panel', 'none', 'panel', 'panel']);
  const fewer = parseProfileBrief('两跨两层', base).patch;
  assert.deepEqual(fewer.bayWidths, [0.6, 0.7]);
  assert.deepEqual(fewer.decks, ['none', 'acrylic']);
  assert.deepEqual(fewer.backs, ['none', 'panel']);
  assert.deepEqual(base.bayWidths, [0.6, 0.7, 0.8]);
  assert.deepEqual(base.backs, ['none', 'panel', 'none']);
});

test('背板开关覆盖最终所有层，其他输入不改变背板状态', () => {
  const base = normalizeConfig({ levels: 3, sidePanels: true, backs: ['none', 'panel', 'none'] });
  const off = parseProfileBrief('四层，不要背板', base).patch;
  assert.equal(off.sidePanels, false);
  assert.deepEqual(off.backs, ['none', 'none', 'none', 'none']);
  const on = parseProfileBrief('背板开启', applied(base, off)).patch;
  assert.equal(on.sidePanels, true);
  assert.deepEqual(on.backs, ['panel', 'panel', 'panel', 'panel']);
  const color = parseProfileBrief('黑色', base).patch;
  assert.equal('backs' in color, false);
  assert.equal('sidePanels' in color, false);
});

test('宽度和层数错误均整句失败，原配置保持不变', () => {
  const base = normalizeConfig({ bays: 3, levels: 4, bayWidths: [0.6, 0.7, 0.8] });
  const before = structuredClone(base);
  const cases = [
    '3跨，黑色，每跨29cm', '3跨，每跨121cm', '3跨，每跨60.5cm',
    '3跨，逐跨60/70/120.1厘米', '3跨，逐跨60/70厘米',
    '9跨，黑色', '1层，黑色', '2.5跨', '2跨，3跨',
    '每跨60cm，逐跨60/70/80cm', '黑色，银色', '背板开启，背板关闭',
  ];
  for (const text of cases) {
    assert.throws(() => parseProfileBrief(text, base), Error, text);
    assert.deepEqual(base, before, text);
  }
  assert.throws(() => parseProfileBrief('逐跨60/70厘米', base), /当前要求 3 跨/);
  assert.throws(() => parseProfileBrief('每跨60.5cm', base), /1 厘米步进/);
});

test('直接高度和深度优先报错，未知约束与脚本不会被忽略或执行', () => {
  const base = normalizeConfig({ bays: 3 });
  const before = structuredClone(base);
  for (const text of ['3跨，高200cm，黑色', '3跨，进深40厘米', '3跨，层高45cm', '3跨，depth 40cm']) {
    assert.throws(() => parseProfileBrief(text, base), /高度和深度不能直接设置/, text);
  }
  globalThis.__profileBriefExecuted = false;
  try {
    for (const text of ['3跨，承重100公斤', '3跨，白色', '3跨 <img src=x onerror=alert(1)>', '3跨; globalThis.__profileBriefExecuted=true']) {
      assert.throws(() => parseProfileBrief(text, base), /未识别|不支持/, text);
    }
    assert.equal(globalThis.__profileBriefExecuted, false);
    assert.deepEqual(base, before);
  } finally {
    delete globalThis.__profileBriefExecuted;
  }
});

test('标准模式只接受跨距，不使用 GLB 成品外宽公式', () => {
  const base = normalizeConfig({ frameMode: 'standard', bays: 3, levels: 2 });
  const { patch } = parseProfileBrief('单跨70厘米，型材2040', base);
  assert.equal(applied(base, patch).frameMode, 'standard');
  assert.deepEqual(patch.bayWidths, [0.7, 0.7, 0.7]);
  assert.throws(() => parseProfileBrief('总宽180cm，黑色', base), /标准模式.*每跨宽度/);
});

test('成品外宽在厘米网格上分配并明确显示实际值及舍入', () => {
  const base = normalizeConfig({ bays: 3, levels: 3, sidePanels: true, backs: ['panel', 'panel', 'panel'] });
  const exact = parseProfileBrief('宽180cm', base);
  assert.deepEqual(exact.patch.bayWidths, [0.58, 0.58, 0.58]);
  assert.match(exact.summary, /预计实际外宽 180 厘米/);
  const rounded = parseProfileBrief('总宽180cm，无背板', base);
  assert.deepEqual(rounded.patch.bayWidths, [0.59, 0.59, 0.59]);
  assert.match(rounded.summary, /预计实际外宽 180\.4 厘米/);
  assert.match(rounded.summary, /舍入，增加 0\.4 厘米/);
  const remainder = parseProfileBrief('总宽181cm', base);
  assert.deepEqual(remainder.patch.bayWidths, [0.59, 0.58, 0.58]);
  assert.equal(remainder.patch.bays, 3);
});

test('总宽不改变既有跨数并按当前跨数提供范围', () => {
  const base = normalizeConfig({ bays: 6, sidePanels: false });
  assert.throws(() => parseProfileBrief('总宽100cm', base), /当前 6 跨.*183\.4–723\.4 厘米.*明确指定其他跨数/);
  const { patch } = parseProfileBrief('3跨，总宽180cm', base);
  assert.equal(patch.bays, 3);
  assert.equal(patch.bayWidths.length, 3);
  assert.throws(() => parseProfileBrief('逐跨60/70/80厘米', base), /当前要求 6 跨/);
});

test('忽略 baseConfig 的未知字段，但不向 normalizeConfig 或补丁引入未知尺寸', () => {
  const base = { bays: 3, width: 9, height: 8, depth: 7, arbitrary: 'untouched' };
  const { patch } = parseProfileBrief('四层，黑色', base);
  assert.deepEqual(base, { bays: 3, width: 9, height: 8, depth: 7, arbitrary: 'untouched' });
  for (const key of ['width', 'height', 'depth', 'arbitrary']) assert.equal(key in patch, false);
});

test('真实 GLB 装配包络与结果摘要一致，后处理不改变包络', () => {
  for (let levels = 2; levels <= 8; levels++) {
    for (const bays of [2, 3, 8]) {
      for (const pattern of ['none', 'partial', 'all']) {
        const backs = Array.from({ length: levels }, (_, i) => pattern === 'all' || (pattern === 'partial' && i === 0) ? 'panel' : 'none');
        const base = normalizeConfig({
          frameMode: 'glb', bays, levels, sidePanels: true, backs,
          bayWidths: Array.from({ length: bays }, (_, i) => (40 + i * 3) / 100),
          decks: Array.from({ length: levels }, (_, i) => ['rib', 'acrylic', 'none'][i % 3]),
          props: true,
        });
        const hasBack = base.sidePanels && backs.some(value => value !== 'none');
        const desired = +(base.bayWidths.reduce((sum, width) => sum + width, 0) * 100 + (hasBack ? 6 : 3.4) + 0.35).toFixed(2);
        const { patch, summary } = parseProfileBrief(`总宽${desired}cm`, base);
        const cfg = applied(base, patch);
        const product = buildGlbFrame(cfg);
        try {
          const before = measureAssembly(product.group);
          retreatShelfBackPanels(product);
          const after = measureAssembly(product.group);
          assert.deepEqual(after, before);
          const actualCm = before.envelope.W * 100;
          const printed = /预计实际外宽 ([\d.]+) 厘米/.exec(summary);
          assert.ok(printed, summary);
          assert.ok(Math.abs(Number(printed[1]) - actualCm) < 1e-6, summary);
          const span = cfg.bayWidths.reduce((sum, width) => sum + width, 0);
          assert.ok(Math.abs(before.envelope.W - (span + (hasBack ? 0.06 : 0.034))) < 1e-6);
          assert.ok(Math.abs(before.envelope.H - (levels * 0.46 + 0.042)) < 1e-6);
          assert.ok(Math.abs(before.envelope.D - (hasBack ? 0.418 : 0.4)) < 1e-6);
        } finally {
          product.dispose();
        }
      }
    }
  }
});
