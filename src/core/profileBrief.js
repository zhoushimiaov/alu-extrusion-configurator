import { DEFAULT_CONFIG, LIMITS, normalizeConfig } from '../config/product.js';

// 只识别有明确定义的字段；未识别的文字一律报错，避免漏掉用户的约束。
const NUMBER = '(?:[+-]?(?:\\d+(?:\\.\\d+)?|[零〇一二两三四五六七八九十]+))';
const UNIT = '(?:毫米|厘米|公分|米|mm|cm|m)';
const MEASURE = `${NUMBER}\\s*(?:${UNIT})?(?![\\d.])(?!\\s*[跨层])`;
const numberPattern = new RegExp(`^(${NUMBER})\\s*(${UNIT})?$`, 'i');

function chineseNumber(value) {
  if (/^[+-]?\d/.test(value)) return Number(value);
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (Object.prototype.hasOwnProperty.call(digits, value)) return digits[value];
  const match = /^([一二两三四五六七八九])?十([一二两三四五六七八九])?$/.exec(value);
  return match ? (match[1] ? digits[match[1]] : 1) * 10 + (match[2] ? digits[match[2]] : 0) : NaN;
}

function measureParts(value) {
  const match = numberPattern.exec(value.trim());
  if (!match) throw new Error('尺寸格式无法识别，请用数字和 mm、cm 或 m 表示。');
  const number = chineseNumber(match[1]);
  if (!Number.isFinite(number)) throw new Error('尺寸数字无法识别，请使用阿拉伯数字。');
  return { number, unit: match[2]?.toLowerCase() };
}

function centimeters({ number, unit }, inheritedUnit = 'cm') {
  const actualUnit = unit || inheritedUnit;
  if (actualUnit === 'mm' || actualUnit === '毫米') return number / 10;
  if (actualUnit === 'm' || actualUnit === '米') return number * 100;
  return number;
}

function widthInCentimeters(parts, inheritedUnit) {
  const cm = centimeters(parts, inheritedUnit);
  const [min, max] = LIMITS.bayWidth.map(value => value * 100);
  if (cm < min - 1e-8 || cm > max + 1e-8) {
    throw new Error(`每跨宽度须在 ${min}–${max} 厘米之间，请修改尺寸。`);
  }
  if (Math.abs(cm - Math.round(cm)) > 1e-7) {
    throw new Error('每跨宽度须按 1 厘米步进，请修改尺寸。');
  }
  return Math.round(cm);
}

function showNumber(value) {
  return String(+value.toFixed(4));
}

function validBase(baseConfig) {
  const source = {};
  if (baseConfig && typeof baseConfig === 'object' && !Array.isArray(baseConfig)) {
    // normalizeConfig 保留未知键：不能把 baseConfig 的 width/height/depth 等键传入。
    for (const key of Object.keys(DEFAULT_CONFIG)) {
      if (Object.prototype.hasOwnProperty.call(baseConfig, key)) source[key] = baseConfig[key];
    }
  }
  return normalizeConfig(source);
}

/**
 * 将完整、可识别的中文描述转换为一次性 store.set 补丁。
 * 失败时抛出中文 Error，不修改 baseConfig，不返回部分补丁。
 */
export function parseProfileBrief(text, baseConfig) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('请输入配置描述，例如：3跨，4层，每跨60厘米，黑色。');
  }
  if (text.length > 500) throw new Error('配置描述过长，请控制在 500 个字符以内。');
  let rest = text.normalize('NFKC');
  // 层高、总高度和进深均不是可配置参数，优先阻止其他字段的部分应用。
  if (/(?:高(?:度)?|深(?:度)?|height|depth)/i.test(rest)) {
    throw new Error('高度和深度不能直接设置：请改用层数；进深为模型固定尺寸。');
  }

  const request = {};
  const setOne = (key, value, label) => {
    if (Object.prototype.hasOwnProperty.call(request, key) && request[key] !== value) {
      throw new Error(`${label}存在冲突，请只填写一种。`);
    }
    request[key] = value;
  };
  const consume = (pattern, handler) => {
    rest = rest.replace(pattern, (...args) => {
      handler(...args);
      return ' ';
    });
  };

  // 最后一项的单位可用于整列，例如 逐跨600/700/800毫米。
  const listPattern = new RegExp(`逐跨(?:的)?(?:宽度|跨宽|跨距|宽)?\\s*(?:[:=]|为|是)?\\s*(${MEASURE}(?:\\s*[/、,，]\\s*${MEASURE})*)`, 'gi');
  consume(listPattern, (_match, values) => {
    if (request.widths || request.uniform !== undefined || request.outer !== undefined) {
      throw new Error('跨宽或总宽重复，请只填写一种尺寸方式。');
    }
    const pieces = values.split(/\s*[/、,，]\s*/).map(measureParts);
    const inheritedUnit = pieces.at(-1).unit || 'cm';
    request.widths = pieces.map(part => widthInCentimeters(part, inheritedUnit));
  });

  const uniformPattern = new RegExp(`(?:每跨(?:的)?(?:宽度|跨宽|跨距|宽)?|单跨(?:的)?(?:宽度|跨宽|跨距|宽)?|框架跨距|框架跨宽|跨宽|跨距)\\s*(?:[:=]|为|是)?\\s*(${MEASURE})`, 'gi');
  consume(uniformPattern, (_match, value) => {
    if (request.widths || request.uniform !== undefined || request.outer !== undefined) {
      throw new Error('跨宽或总宽重复，请只填写一种尺寸方式。');
    }
    request.uniform = widthInCentimeters(measureParts(value));
  });

  const outerPattern = new RegExp(`(?:总外宽|外总宽|成品(?:外)?宽(?:度)?|总宽(?:度)?|外宽(?:度)?|宽(?:度)?)\\s*(?:[:=]|为|是)?\\s*(${MEASURE})`, 'gi');
  consume(outerPattern, (_match, value) => {
    if (request.widths || request.uniform !== undefined || request.outer !== undefined) {
      throw new Error('跨宽或总宽重复，请只填写一种尺寸方式。');
    }
    const cm = centimeters(measureParts(value));
    if (!Number.isFinite(cm) || cm <= 0) throw new Error('成品外宽必须大于 0。');
    request.outer = cm;
  });

  const count = (raw, key, label, limits) => {
    const value = chineseNumber(raw);
    if (!Number.isInteger(value) || value < limits[0] || value > limits[1]) {
      throw new Error(`${label}须为 ${limits[0]}–${limits[1]} 的整数。`);
    }
    setOne(key, value, label);
  };
  const countPattern = new RegExp(`(${NUMBER})\\s*([跨层])`, 'g');
  consume(countPattern, (_match, value, kind) => {
    if (kind === '跨') count(value, 'bays', '跨数', LIMITS.bays);
    else count(value, 'levels', '层数', LIMITS.levels);
  });
  const countLabelPattern = new RegExp(`(跨数|层数)\\s*(?:[:=]|为|是)?\\s*(${NUMBER})`, 'g');
  consume(countLabelPattern, (_match, kind, value) => {
    if (kind === '跨数') count(value, 'bays', '跨数', LIMITS.bays);
    else count(value, 'levels', '层数', LIMITS.levels);
  });

  consume(/(?:不(?:要|用|装)|没有|去掉|关闭|取消|移除|拆除|无)\s*背板|背板\s*[:=]?\s*(?:关闭|关|不要|不用|不装|无|取消|移除|拆除)/g,
    () => setOne('back', false, '背板开关'));
  consume(/(?:要|有|带|安装|开启|打开|加装|加上|加)\s*背板|背板\s*[:=]?\s*(?:开启|打开|开|有|安装|要|启用)/g,
    () => setOne('back', true, '背板开关'));

  consume(/(?:(?:型材(?:系列|规格)?|系列)\s*(?:[:=]|为|是)?\s*)?(2020|2040)(?:\s*(?:型材|系列))?/g,
    (_match, value) => setOne('series', value, '型材系列'));
  consume(/(?:(?:型材颜色|颜色|配色)\s*(?:[:=]|为|是)?\s*)?(香槟色|香槟|银色|黑色|银|黑)/g,
    (_match, value) => setOne('color', value.startsWith('香槟') ? 'champagne' : value.startsWith('银') ? 'silver' : 'black', '型材颜色'));

  if (rest.replace(/[\s,，。.;；、/|!！?？]+/g, '') !== '') {
    throw new Error('有未识别或不支持的需求，请只填写跨数、层数、跨宽、成品外宽、型材颜色/系列和背板开关。');
  }
  if (!Object.keys(request).length) {
    throw new Error('未识别到配置，请填写跨数、层数、跨宽、颜色或背板开关。');
  }

  const base = validBase(baseConfig);
  const bays = request.bays ?? base.bays;
  const levels = request.levels ?? base.levels;
  if (request.widths && request.widths.length !== bays) {
    throw new Error(`逐跨宽度有 ${request.widths.length} 项，当前要求 ${bays} 跨；请补齐或明确指定对应跨数。`);
  }

  // 先确定最终背板及层数，以便总外宽按最终成品的实际包络计算。
  const changes = {};
  if (request.bays !== undefined) changes.bays = bays;
  if (request.levels !== undefined) changes.levels = levels;
  if (request.series !== undefined) changes.series = request.series;
  if (request.color !== undefined) changes.color = request.color;
  if (request.back !== undefined) {
    changes.sidePanels = request.back;
    // 打开背板保证至少不是“总开关开启但各层均关闭”；明确打开/关闭均作用于全部层。
    changes.backs = Array(levels).fill(request.back ? 'panel' : 'none');
  }
  let target = normalizeConfig({ ...base, ...changes });
  let outerDescription = '';
  if (request.outer !== undefined) {
    if (target.frameMode !== 'glb') {
      throw new Error('标准模式暂不支持按成品外宽反推；请改用每跨宽度或逐跨宽度。');
    }
    const hasBack = target.sidePanels && target.backs.slice(0, levels).some(value => value !== 'none');
    const extraCm = hasBack ? 6 : 3.4;
    const minSpan = LIMITS.bayWidth[0] * 100;
    const maxSpan = LIMITS.bayWidth[1] * 100;
    const minOuter = bays * minSpan + extraCm;
    const maxOuter = bays * maxSpan + extraCm;
    if (request.outer < minOuter - 1e-7 || request.outer > maxOuter + 1e-7) {
      throw new Error(`当前 ${bays} 跨的成品外宽范围为 ${showNumber(minOuter)}–${showNumber(maxOuter)} 厘米；请调整外宽，或明确指定其他跨数。`);
    }
    const totalSpanCm = Math.round(request.outer - extraCm);
    const each = Math.floor(totalSpanCm / bays);
    const remainder = totalSpanCm - each * bays;
    changes.bayWidths = Array.from({ length: bays }, (_, i) => (each + (i < remainder ? 1 : 0)) / 100);
    changes.bays = bays;
    const actual = totalSpanCm + extraCm;
    const delta = +(actual - request.outer).toFixed(6);
    outerDescription = `按成品外宽 ${showNumber(request.outer)} 厘米计算；预计实际外宽 ${showNumber(actual)} 厘米`;
    if (Math.abs(delta) > 1e-7) {
      outerDescription += `（跨距按 1 厘米网格舍入，${delta > 0 ? '增加' : '减少'} ${showNumber(Math.abs(delta))} 厘米）`;
    } else {
      outerDescription += '（跨距按 1 厘米网格分配）';
    }
  } else if (request.widths) {
    changes.bayWidths = request.widths.map(value => value / 100);
    changes.bays = bays;
  } else if (request.uniform !== undefined) {
    changes.bayWidths = Array(bays).fill(request.uniform / 100);
    changes.bays = bays;
  }

  target = normalizeConfig({ ...base, ...changes });
  // 数量变化时将裁补后的数组一并提交，避免 patch 的含义取决于后续调用顺序。
  const patch = { ...changes };
  if (request.bays !== undefined || changes.bayWidths) {
    patch.bays = target.bays;
    patch.bayWidths = [...target.bayWidths];
  }
  if (request.levels !== undefined) {
    patch.levels = target.levels;
    patch.decks = [...target.decks];
    patch.backs = [...target.backs];
  } else if (request.back !== undefined) {
    patch.backs = [...target.backs];
  }

  const colors = { silver: '银色', black: '黑色', champagne: '香槟色' };
  const description = [`${target.bays} 跨，${target.levels} 层`];
  if (changes.bayWidths || request.bays !== undefined) {
    description.push(`逐跨跨距 ${target.bayWidths.map(width => showNumber(width * 100)).join('/')} 厘米`);
  }
  if (outerDescription) description.push(outerDescription);
  if (request.color !== undefined) description.push(`型材${colors[target.color]}`);
  if (request.series !== undefined) {
    description.push(`型材系列 ${target.series}${target.frameMode === 'glb' ? '（GLB 模型截面固定，系列设置不改变模型几何）' : ''}`);
  }
  if (request.back !== undefined) description.push(request.back ? '全部层开启背板' : '全部层关闭背板');
  return { patch, summary: `已识别：${description.join('；')}。` };
}
