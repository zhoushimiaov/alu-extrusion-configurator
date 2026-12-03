// One-dimensional planning for the profile BOM only. This module does not
// change the BOM, prices, or make claims about an available supplier SKU.
// BOM lengths are metres; each positive length is rounded UP to 0.001 mm.
// Stock length and kerf retain their supplied decimal precision. Each piece,
// including the last on a bar, consumes one kerf.

const PROFILE_COLORS = Object.freeze({ silver: '银色', black: '黑色', champagne: '香槟' });
const PANEL_COLORS = Object.freeze({ galv: '镀锌银灰', white: '哑白', black: '哑黑' });
const MAX_PIECES = 100000;
const MAX_EXACT_PIECES = 512;
const MAX_SEARCH_NODES = 60000;
const GROUP_SEARCH_MS = 20;
const ALL_SEARCH_MS = 75;

// Pairs correspond to the exact BOM names AND geometry in buildShelf.js and
// buildGlbFrame.js. In particular, equal outer dimensions do not establish
// interchangeable stock: GLB joint beams and GLB strips have their own shapes.
const KNOWN_PROFILES = new Map([
  ['2020 立柱|20×20', ['tslot', '主体 T 槽', 'profile']],
  ['2020 背横梁|20×20', ['tslot', '主体 T 槽', 'profile']],
  ['2020 前支撑梁|20×20', ['tslot', '主体 T 槽', 'profile']],
  ['2020 侧横梁|20×20', ['tslot', '主体 T 槽', 'profile']],
  ['2040 背横梁|20×40', ['tslot', '主体 T 槽', 'profile']],
  ['2040 前支撑梁|20×40', ['tslot', '主体 T 槽', 'profile']],
  ['2040 侧横梁|20×40', ['tslot', '主体 T 槽', 'profile']],
  ['型材层板条|24×16', ['tslot', '层板条 T 槽', 'profile']],
  ['侧板条|24×8', ['panel-rib', '侧板条', 'panel']],
  ['GLB 30×30 通高立柱|30×30', ['tslot', '主体 T 槽', 'profile']],
  ['GLB 30×30 分段立柱|30×30', ['tslot', '主体 T 槽', 'profile']],
  ['GLB 30×30 进深梁|30×30', ['glb-joint', 'GLB 精确节点型材', 'profile']],
  ['GLB 20×20 精确层板条|20×20', ['glb-strip', 'GLB 精确层板条', 'profile']],
  ['GLB 20×10 板下横条|20×10', ['glb-exact-2010', 'GLB 精确板下横条', 'profile']],
]);

const clock = typeof performance !== 'undefined' && typeof performance.now === 'function'
  ? () => performance.now()
  : () => Date.now();

function decimalComponents(value) {
  const [coefficient, exponent = '0'] = value.toString().toLowerCase().split('e');
  const point = coefficient.indexOf('.');
  const fractional = point < 0 ? 0 : coefficient.length - point - 1;
  return { digits: BigInt(coefficient.replace('.', '')), power: Number(exponent) - fractional };
}

function decimalPlaces(value) {
  return Math.max(0, -decimalComponents(value).power);
}

function exactUnits(value, places) {
  const { digits, power } = decimalComponents(value);
  return digits * 10n ** BigInt(power + places);
}

// The input is in metres. Integer micrometres allow exact packing while never
// cutting a piece shorter than the decimal number in the incoming BOM.
function metresToMicrons(value) {
  const { digits, power } = decimalComponents(value);
  const scale = power + 6;
  if (scale >= 0) return digits * 10n ** BigInt(scale);
  const divisor = 10n ** BigInt(-scale);
  return (digits + divisor - 1n) / divisor;
}

function fromUnits(value, places) {
  const number = Number(`${value}e-${places}`);
  if (!Number.isFinite(number)) throw new RangeError('排料长度总计超出可表示范围');
  return number;
}

function validNumber(value, positive) {
  return typeof value === 'number' && Number.isFinite(value) && (positive ? value > 0 : value >= 0);
}

function colorOrDefault(value, colors, fallback) {
  return typeof value === 'string' && Object.hasOwn(colors, value) ? value : fallback;
}

function labelOf(item, fallback) {
  const value = item?.name ?? item?.label ?? item?.spec;
  return typeof value === 'string' && value ? value : fallback;
}

// A randomized, deterministic treap of remaining capacities. The lower-bound
// lookup implements best-fit without scanning every bar for every piece.
function makeCapacityIndex() {
  let root = null;
  let randomState = 0x713ac49d;
  function priority() {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    return randomState;
  }
  function rotateRight(node) {
    const child = node.left;
    node.left = child.right;
    child.right = node;
    return child;
  }
  function rotateLeft(node) {
    const child = node.right;
    node.right = child.left;
    child.left = node;
    return child;
  }
  function insert(node, key, bin) {
    if (!node) return { key, bins: [bin], priority: priority(), left: null, right: null };
    if (key === node.key) node.bins.push(bin);
    else if (key < node.key) {
      node.left = insert(node.left, key, bin);
      if (node.left.priority < node.priority) node = rotateRight(node);
    } else {
      node.right = insert(node.right, key, bin);
      if (node.right.priority < node.priority) node = rotateLeft(node);
    }
    return node;
  }
  function merge(left, right) {
    if (!left) return right;
    if (!right) return left;
    if (left.priority < right.priority) {
      left.right = merge(left.right, right);
      return left;
    }
    right.left = merge(left, right.left);
    return right;
  }
  function remove(node, key) {
    if (key === node.key) return merge(node.left, node.right);
    if (key < node.key) node.left = remove(node.left, key);
    else node.right = remove(node.right, key);
    return node;
  }
  return {
    put(key, bin) { root = insert(root, key, bin); },
    takeAtLeast(demand) {
      let node = root;
      let candidate = null;
      while (node) {
        if (node.key >= demand) { candidate = node; node = node.left; }
        else node = node.right;
      }
      if (!candidate) return null;
      const bin = candidate.bins.pop();
      if (!candidate.bins.length) root = remove(root, candidate.key);
      return bin;
    },
  };
}

function optimizeGroup(parts, stockUnits, kerfUnits, places, overallDeadline) {
  const ordered = parts.slice().sort((a, b) => a.units === b.units ? 0 : a.units > b.units ? -1 : 1);
  const pieces = [];
  const bins = [];
  const capacity = makeCapacityIndex();
  const demandCounts = new Map();
  let totalUnits = 0n;

  for (const part of ordered) {
    const demand = part.units + kerfUnits;
    totalUnits += part.units * BigInt(part.quantity);
    demandCounts.set(demand, (demandCounts.get(demand) || 0) + part.quantity);
    for (let i = 0; i < part.quantity; i++) {
      pieces.push(part);
      let bin = capacity.takeAtLeast(demand);
      if (!bin) {
        bin = { cuts: [], used: 0n };
        bins.push(bin);
      }
      bin.cuts.push(part);
      bin.used += demand;
      capacity.put(stockUnits - bin.used, bin);
    }
  }

  const pieceCount = pieces.length;
  const kerfLossUnits = BigInt(pieceCount) * kerfUnits;
  let lowerBound = Number((totalUnits + kerfLossUnits + stockUnits - 1n) / stockUnits);
  // The volume bound alone can be weak for a large uniform batch. Each
  // individual size must also fit in at most floor(stock / demand) per bar.
  for (const [demand, count] of demandCounts) {
    const perBar = stockUnits / demand;
    const sizeBound = Number((BigInt(count) + perBar - 1n) / perBar);
    lowerBound = Math.max(lowerBound, sizeBound);
  }

  let bestBins = bins;
  let optimal = bestBins.length === lowerBound;
  let method = 'Best Fit Decreasing';
  if (!optimal && pieceCount <= MAX_EXACT_PIECES && clock() < overallDeadline) {
    method = 'Best Fit Decreasing + bounded branch and bound';
    const deadline = Math.min(overallDeadline, clock() + GROUP_SEARCH_MS);
    const active = [];
    const suffix = new Array(pieceCount + 1).fill(0n);
    for (let i = pieceCount - 1; i >= 0; i--) suffix[i] = suffix[i + 1] + pieces[i].units + kerfUnits;
    let nodes = 0;
    let stopped = false;
    let reachedBound = false;

    function search(index, usedTotal) {
      if (stopped || reachedBound) return;
      nodes++;
      if (nodes > MAX_SEARCH_NODES || ((nodes & 63) === 0 && clock() >= deadline)) {
        stopped = true;
        return;
      }
      if (index === pieceCount) {
        if (active.length < bestBins.length) {
          bestBins = active.map(bin => ({ cuts: bin.cuts.slice(), used: bin.used }));
          if (bestBins.length === lowerBound) reachedBound = true;
        }
        return;
      }
      if (active.length >= bestBins.length) return;
      const free = BigInt(active.length) * stockUnits - usedTotal;
      const missing = suffix[index] > free ? suffix[index] - free : 0n;
      const additional = (missing + stockUnits - 1n) / stockUnits;
      if (BigInt(active.length) + additional >= BigInt(bestBins.length)) return;

      const piece = pieces[index];
      const demand = piece.units + kerfUnits;
      const tried = new Set();
      for (const bin of active) {
        if (tried.has(bin.used) || bin.used + demand > stockUnits) continue;
        tried.add(bin.used);
        const oldUsed = bin.used;
        bin.cuts.push(piece);
        bin.used += demand;
        search(index + 1, usedTotal + demand);
        bin.used = oldUsed;
        bin.cuts.pop();
        if (stopped || reachedBound) return;
      }
      if (active.length + 1 < bestBins.length) {
        active.push({ cuts: [piece], used: demand });
        search(index + 1, usedTotal + demand);
        active.pop();
      }
    }

    search(0, 0n);
    // Exhausting all packings with fewer bars is a proof, even if the volume
    // bound itself was not attainable. A timeout or node limit is never proof.
    optimal = reachedBound || !stopped;
  } else if (!optimal) {
    method = pieceCount > MAX_EXACT_PIECES
      ? 'Best Fit Decreasing (large batch; exact search skipped)'
      : 'Best Fit Decreasing (search budget exhausted)';
  }

  const purchasedUnits = BigInt(bestBins.length) * stockUnits;
  const remainderUnits = purchasedUnits - totalUnits - kerfLossUnits;
  return {
    totalUnits,
    purchasedUnits,
    remainderUnits,
    kerfLossUnits,
    plan: {
      bins: bestBins.map(bin => ({
        cuts: bin.cuts.map(part => ({ id: part.id, name: part.name, length: part.lengthMm })),
        used: fromUnits(bin.used, places),
        remainder: fromUnits(stockUnits - bin.used, places),
      })),
      pieceCount,
      totalLength: fromUnits(totalUnits, places),
      stockLength: fromUnits(stockUnits, places),
      kerf: fromUnits(kerfUnits, places),
      kerfLoss: fromUnits(kerfLossUnits, places),
      purchasedLength: fromUnits(purchasedUnits, places),
      wasteLength: fromUnits(remainderUnits, places),
      utilization: purchasedUnits ? Number(totalUnits * 1000000000n / purchasedUnits) / 1000000000 : 0,
      lowerBound,
      optimal,
      method,
    },
  };
}

/**
 * Plan profile cuts without altering the source stats or configuration.
 * Parts sharing a group have the same verified section family and configured
 * finish; stock length is an input assumption, not a supplier confirmation.
 */
export function planProfileCuts(stats, cfg = {}, { stockLengthMm = 6000, kerfMm = 3 } = {}) {
  if (!stats || typeof stats !== 'object' || !Array.isArray(stats.cutList)) {
    throw new TypeError('stats.cutList 必须是数组');
  }
  if (!validNumber(stockLengthMm, true)) throw new RangeError('原料长度必须是大于零的有限数字');
  if (!validNumber(kerfMm, false)) throw new RangeError('锯缝必须是非负的有限数字');

  const places = Math.max(3, decimalPlaces(stockLengthMm), decimalPlaces(kerfMm));
  const stockUnits = exactUnits(stockLengthMm, places);
  const kerfUnits = exactUnits(kerfMm, places);
  const micronUnits = 10n ** BigInt(places - 3);
  const profileColor = colorOrDefault(cfg?.color, PROFILE_COLORS, 'silver');
  const panelColor = colorOrDefault(cfg?.panelColor, PANEL_COLORS, 'galv');
  const grouped = new Map();
  const excluded = [];
  const exclusionKeys = new Set();
  let totalPieces = 0;
  const overallDeadline = clock() + ALL_SEARCH_MS;

  function exclude(name, reason) {
    const key = JSON.stringify([name, reason]);
    if (!exclusionKeys.has(key)) { exclusionKeys.add(key); excluded.push({ name, reason }); }
  }

  for (let index = 0; index < stats.cutList.length; index++) {
    const cut = stats.cutList[index];
    const name = labelOf(cut, `下料项 ${index + 1}`);
    if (!cut || typeof cut !== 'object') {
      exclude(name, '无法识别的下料项，不参与型材长料排切');
      continue;
    }
    if (cut.section === '板' || cut.pricedViaPane === true) {
      exclude(name, '板件，不参与型材长料排切');
      continue;
    }
    if (cut.section === '件') {
      exclude(name, '成品或配件，不参与型材长料排切');
      continue;
    }
    const known = typeof cut.spec === 'string' && typeof cut.section === 'string'
      ? KNOWN_PROFILES.get(`${cut.spec}|${cut.section}`)
      : null;
    if (!known) {
      exclude(name, `未确认构件名称与截面对应的型材族（${typeof cut.section === 'string' && cut.section ? cut.section : '截面未提供'}）`);
      continue;
    }
    if (!validNumber(cut.len, true)) throw new RangeError(`${name} 的净长必须是大于零的有限数字（米）`);
    if (!Number.isSafeInteger(cut.qty) || cut.qty <= 0) throw new RangeError(`${name} 的数量必须是正的安全整数`);
    totalPieces += cut.qty;
    if (totalPieces > MAX_PIECES) throw new RangeError(`型材件数超过 ${MAX_PIECES}，请分批排料`);

    const microns = metresToMicrons(cut.len);
    const lengthMm = fromUnits(microns, 3);
    const lengthUnits = microns * micronUnits;
    if (lengthUnits + kerfUnits > stockUnits) {
      throw new RangeError(`原料 ${stockLengthMm} mm 无法容纳 ${name} 净长 ${lengthMm} mm（BOM ${cut.len} m）及 ${kerfMm} mm 锯缝`);
    }
    const [family, familyLabel, finishKind] = known;
    const finish = finishKind === 'panel' ? panelColor : profileColor;
    const finishLabel = finishKind === 'panel' ? PANEL_COLORS[finish] : PROFILE_COLORS[finish];
    const key = JSON.stringify([family, cut.section, finish]);
    if (!grouped.has(key)) {
      grouped.set(key, { key, label: `${familyLabel} · ${cut.section} · ${finishLabel}`, parts: [] });
    }
    grouped.get(key).parts.push({ id: `P${index + 1}`, name, lengthMm, quantity: cut.qty, units: lengthUnits });
  }

  if (Array.isArray(stats.hardware)) {
    for (const item of stats.hardware) exclude(labelOf(item, '未命名五金'), '五金配件，不参与型材长料排切');
  }
  if (Array.isArray(stats.panes)) {
    for (const item of stats.panes) exclude(labelOf(item, '未命名板件'), '板件，不参与型材长料排切');
  }

  const groups = [];
  let netUnits = 0n, purchasedUnits = 0n, remainderUnits = 0n, kerfLossUnits = 0n, barCount = 0;
  for (const group of grouped.values()) {
    const calculated = optimizeGroup(group.parts, stockUnits, kerfUnits, places, overallDeadline);
    netUnits += calculated.totalUnits;
    purchasedUnits += calculated.purchasedUnits;
    remainderUnits += calculated.remainderUnits;
    kerfLossUnits += calculated.kerfLossUnits;
    barCount += calculated.plan.bins.length;
    groups.push({
      key: group.key,
      label: group.label,
      parts: group.parts.map(({ id, name, lengthMm, quantity }) => ({ id, name, lengthMm, quantity })),
      plan: calculated.plan,
    });
  }

  return {
    groups,
    totals: {
      barCount,
      netLengthMm: fromUnits(netUnits, places),
      purchasedLengthMm: fromUnits(purchasedUnits, places),
      remainderMm: fromUnits(remainderUnits, places),
      kerfLossMm: fromUnits(kerfLossUnits, places),
      utilization: purchasedUnits ? Number(netUnits * 1000000000n / purchasedUnits) / 1000000000 : 0,
    },
    excluded,
    warnings: [
      'BOM 净长按米换算并向上取整至 0.001 mm；每件计一次锯缝，包括每根原料的最后一件。',
      '原料长度为输入的排料假设，实际供料长度、截面和表面处理尚未核验；未计端头修齐、夹持区和加工余量。',
    ],
  };
}

// Quote every field; protect text beginning with a formula trigger, including
// leading spreadsheet whitespace/control characters, from formula execution.
function csvCell(value) {
  let text = value == null ? '' : String(value);
  if (/^[\u0000-\u0020\u007f-\u009f]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** UTF-8 BOM-prefixed CSV, with one row per cut and explicit assumptions. */
export function buildCutPlanCsv(result) {
  if (!result || !Array.isArray(result.groups) || !result.totals || !Array.isArray(result.excluded)) {
    throw new TypeError('无效的排料结果');
  }
  const rows = [];
  const add = (...cells) => rows.push(cells.map(csvCell).join(','));
  add('记录类型', '分组标识', '分组', '原料长度 mm', '锯缝 mm', '原料编号', '刀次', '构件 ID', '构件名称', '净长 mm', '余料 mm', '说明');
  for (const group of result.groups) {
    const plan = group.plan;
    add('分组', group.key, group.label, plan.stockLength, plan.kerf, '', '', '', '', plan.totalLength, plan.wasteLength,
      `原料 ${plan.bins.length} 根；构件 ${plan.pieceCount} 件；锯损 ${plan.kerfLoss} mm；利用率 ${plan.utilization}；下界 ${plan.lowerBound}；${plan.optimal ? '已证明最少根数' : '未证明最少根数'}；${plan.method}`);
    plan.bins.forEach((bin, binIndex) => {
      bin.cuts.forEach((cut, cutIndex) => add('切割', group.key, group.label, plan.stockLength, plan.kerf,
        binIndex + 1, cutIndex + 1, cut.id, cut.name, cut.length, bin.remainder, '每件含一次锯缝'));
    });
  }
  const t = result.totals;
  add('合计', '', '', '', '', t.barCount, '', '', '', t.netLengthMm, t.remainderMm,
    `采购总长 ${t.purchasedLengthMm} mm；锯损 ${t.kerfLossMm} mm；净料利用率 ${t.utilization}`);
  add('供料说明', '', '', '', '', '', '', '', '', '', '', '原料长度为输入假设；实际供料长度、截面和表面处理尚未核验。未计端头修齐、夹持区和加工余量。');
  for (const warning of result.warnings || []) add('提示', '', '', '', '', '', '', '', '', '', '', warning);
  for (const item of result.excluded) add('排除', '', '', '', '', '', '', '', item.name, '', '', item.reason);
  return `\ufeff${rows.join('\r\n')}\r\n`;
}
