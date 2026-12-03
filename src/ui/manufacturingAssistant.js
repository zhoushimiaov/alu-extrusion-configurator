// Optional profile workflow, mounted by main.js without changing the original panel/store.
import './manufacturingAssistant.css';
import { parseProfileBrief } from '../core/profileBrief.js';
import { planProfileCuts, buildCutPlanCsv } from '../core/cutOptimization.js';

const format = (value, digits = 0) => new Intl.NumberFormat('zh-CN', {
  maximumFractionDigits: digits,
  minimumFractionDigits: digits,
}).format(value);
const preferences = { stockLengthMm: 6000, kerfMm: 3 };
let nextId = 0;

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
}

function button(className, text, onClick) {
  const element = node('button', className, text);
  element.type = 'button';
  if (onClick) element.addEventListener('click', onClick);
  return element;
}

function metric(label, value, unit) {
  const element = node('div', 'make-plan-metric');
  const readout = node('p', '', value);
  if (unit) readout.append(node('small', '', unit));
  element.append(node('span', '', label), readout);
  return element;
}

function cutPatterns(bins) {
  const patterns = new Map();
  for (const bin of bins) {
    const key = JSON.stringify(bin.cuts.map(cut => [cut.id, cut.length]));
    if (!patterns.has(key)) patterns.set(key, { bin, count: 0 });
    patterns.get(key).count++;
  }
  return [...patterns.values()];
}

export function mountManufacturingAssistant(root, { getConfig, setConfig, getSnapshot, isCurrent }) {
  const id = `make-${++nextId}`;
  let disposed = false;
  let request = 0;
  let result = null;
  let source = null;
  let lastTrigger = null;
  let generating = false;
  const section = node('section', 'make-assistant');
  section.setAttribute('aria-label', '一句话配置与切料优化');
  const heading = node('div', 'sec-head');
  heading.append(node('span', 't', '从想法到材料'), node('span', 'en', 'DESIGN TO CUT'));
  const form = node('form', 'make-brief');
  const label = node('label', 'make-brief-label', '用一句话，设定这组架子');
  label.htmlFor = `${id}-brief`;
  const inputRow = node('div', 'make-brief-input');
  const input = node('input');
  input.id = `${id}-brief`;
  input.type = 'text';
  input.maxLength = 180;
  input.autocomplete = 'off';
  input.placeholder = '3跨，4层，每跨60厘米，黑色';
  input.setAttribute('aria-describedby', `${id}-feedback ${id}-hint`);
  const apply = button('', '应用');
  apply.type = 'submit';
  inputRow.append(input, apply);
  const feedback = node('p', 'make-feedback', '识别跨数、层数、每跨宽度和外观；在本地完成。');
  feedback.id = `${id}-feedback`;
  feedback.setAttribute('role', 'status');
  const hint = node('p', 'make-hint', '宽度按现有跨度规则计算；不支持的尺寸会明确提示。');
  hint.id = `${id}-hint`;
  form.append(label, inputRow, feedback, hint);
  const open = button('make-open');
  const openLabel = node('span', '', '切料与原料采购');
  openLabel.append(node('small', '', ' / CUT OPTIMIZATION'));
  open.append(openLabel, node('span', '', '↗'));
  open.setAttribute('aria-haspopup', 'dialog');
  open.setAttribute('aria-controls', `${id}-dialog`);
  section.append(heading, form, open);
  const firstRule = root.querySelector('.sec-head');
  if (firstRule) root.insertBefore(section, firstRule);
  else root.append(section);

  const dialog = node('dialog', 'make-dialog');
  dialog.id = `${id}-dialog`;
  dialog.setAttribute('aria-labelledby', `${id}-title`);
  const head = node('header', 'make-dialog-head');
  const titleBlock = node('div');
  const title = node('h2', '', '把每一根料，排明白。');
  title.id = `${id}-title`;
  titleBlock.append(title, node('p', '', 'MEKIT / PROFILE CUT OPTIMIZATION'));
  const close = button('make-close', '×', () => dialog.close());
  close.setAttribute('aria-label', '关闭切料方案');
  head.append(titleBlock, close);
  const body = node('div', 'make-dialog-body');
  const settings = node('form', 'make-plan-settings');
  const stockLabel = node('label', '', '原料长度 / mm');
  const stock = node('select');
  stock.id = `${id}-stock`;
  stockLabel.htmlFor = stock.id;
  for (const length of [6000, 3000]) {
    const option = node('option', '', `${format(length)} mm / 根`);
    option.value = String(length);
    stock.append(option);
  }
  stock.value = String(preferences.stockLengthMm);
  stockLabel.append(stock);
  const kerfLabel = node('label', '', '单次锯缝 / mm');
  const kerf = node('input');
  kerf.id = `${id}-kerf`;
  kerfLabel.htmlFor = kerf.id;
  kerf.type = 'number';
  kerf.min = '0';
  kerf.max = '10';
  kerf.step = '0.1';
  kerf.value = String(preferences.kerfMm);
  kerfLabel.append(kerf);
  const refresh = button('make-primary', '重新排料');
  refresh.type = 'submit';
  settings.append(stockLabel, kerfLabel, refresh);
  const status = node('p', 'make-plan-status');
  status.id = `${id}-status`;
  status.setAttribute('role', 'status');
  kerf.setAttribute('aria-describedby', status.id);
  const content = node('div', 'make-plan-content');
  const actions = node('div', 'make-plan-actions');
  const exportStatus = node('p', '', '只导出当前配置对应的排料结果。');
  exportStatus.setAttribute('role', 'status');
  const download = button('make-ghost', '导出排料清单 .csv');
  download.disabled = true;
  actions.append(exportStatus, download);
  body.append(settings, status, content, actions);
  dialog.append(head, body);
  document.body.append(dialog);

  function invalidate() {
    request++;
    generating = false;
    result = null;
    source = null;
    download.disabled = true;
    refresh.disabled = false;
    refresh.textContent = '重新排料';
    content.replaceChildren();
    status.dataset.error = 'false';
    if (dialog.open) status.textContent = '配置已变化，请重新排料。';
    exportStatus.textContent = '只导出当前配置对应的排料结果。';
  }

  function render(plan) {
    const t = plan.totals;
    const metrics = node('div', 'make-plan-metrics');
    metrics.append(
      metric('原料采购', format(t.barCount), '根'),
      metric('净用量', format(t.netLengthMm / 1000, 2), 'm'),
      metric('净料利用率', format(t.utilization * 100, 1), '%'),
      metric('余料合计', format(t.remainderMm / 1000, 2), 'm'),
    );
    content.append(metrics);
    content.append(node('p', 'make-plan-summary', `采购总长 ${format(t.purchasedLengthMm / 1000, 2)} m；锯损 ${format(t.kerfLossMm, 1)} mm。按截面、材料与表面处理分组，组间不混排。`));
    for (const group of plan.groups) {
      const groupSection = node('section', 'make-group');
      const groupHead = node('div', 'make-group-head');
      groupHead.append(node('h3', '', group.label), node('span', '', `${group.plan.pieceCount} 件 / ${group.plan.bins.length} 根原料`));
      const proof = group.plan.optimal ? '已证明该规格原料根数最少' : '当前方案，尚未证明原料根数最少';
      groupSection.append(groupHead, node('p', 'make-group-meta', `${proof} · 净料利用率 ${format(group.plan.utilization * 100, 1)}%`));
      const bars = node('div', 'make-bars');
      const patterns = cutPatterns(group.plan.bins);
      patterns.forEach(({ bin, count }, index) => {
        const row = node('div', 'make-stock-row');
        const track = node('div', 'make-stock-track');
        track.setAttribute('role', 'img');
        track.setAttribute('aria-label', `切法 ${index + 1}，重复 ${count} 根：${bin.cuts.map(cut => `${cut.name} ${cut.length}毫米`).join('，')}。余料 ${bin.remainder}毫米。`);
        bin.cuts.forEach((cut, cutIndex) => {
          const span = node('span', 'make-cut', (cut.length + preferences.kerfMm) / preferences.stockLengthMm >= .07 ? format(cut.length, cut.length % 1 ? 1 : 0) : '');
          span.style.width = `${(cut.length + preferences.kerfMm) / preferences.stockLengthMm * 100}%`;
          span.dataset.tone = String(cutIndex % 3);
          span.title = `${cut.name} / ${cut.length} mm + ${preferences.kerfMm} mm 锯缝`;
          track.append(span);
        });
        row.append(node('span', 'make-stock-index', String(index + 1).padStart(2, '0')), track, node('span', 'make-stock-rest', `余 ${format(bin.remainder, 1)} mm`));
        bars.append(row);
        if (count > 1) bars.append(node('p', 'make-pattern-count', `相同切法 × ${count} 根`));
      });
      groupSection.append(bars);
      const detail = node('details', 'make-cut-details');
      detail.append(node('summary', '', '展开净料构件明细'));
      const table = node('table', 'make-cut-table');
      const thead = node('thead');
      const tr = node('tr');
      for (const label of ['构件', '净长 / mm', '数量']) {
        const th = node('th', '', label);
        th.scope = 'col';
        tr.append(th);
      }
      thead.append(tr);
      const tbody = node('tbody');
      for (const part of group.parts) {
        const row = node('tr');
        row.append(node('td', '', part.name), node('td', '', format(part.lengthMm, 1)), node('td', '', format(part.quantity)));
        tbody.append(row);
      }
      table.append(thead, tbody);
      detail.append(table);
      groupSection.append(detail);
      content.append(groupSection);
    }
    if (plan.excluded.length) {
      const exclusions = node('section', 'make-exclusions');
      exclusions.append(node('h3', '', '未纳入长料排切'));
      const list = node('ul');
      for (const item of plan.excluded) list.append(node('li', '', `${item.name}：${item.reason}`));
      exclusions.append(list);
      content.append(exclusions);
    }
    const foot = node('div', 'make-plan-foot');
    foot.append(node('p', '', '每件预留一次锯缝，含每根原料上的最后一件；未计端头修齐、夹持区和加工余量。相同切法合并显示，CSV 保留每根原料与每次切割。'));
    foot.append(node('p', '', '此方案来自当前模型的 BOM，是排料估算。GLB 参考型材须先确认实际可采购截面与供货长度。原有材料估价口径保持独立，排料结果不自动改写报价。'));
    for (const warning of plan.warnings || []) foot.append(node('p', '', warning));
    content.append(foot);
  }

  async function generate() {
    if (generating || disposed) return;
    const stockValue = Number(stock.value);
    const kerfValue = Number(kerf.value);
    if (kerf.value.trim() === '' || !Number.isFinite(kerfValue) || kerfValue < 0 || kerfValue > 10) {
      status.textContent = '锯缝请输入 0–10 mm 的有效数字。';
      status.dataset.error = 'true';
      return;
    }
    preferences.stockLengthMm = stockValue;
    preferences.kerfMm = kerfValue;
    const token = ++request;
    generating = true;
    result = null;
    source = null;
    download.disabled = true;
    refresh.disabled = true;
    refresh.textContent = '正在排料…';
    content.replaceChildren();
    status.dataset.error = 'false';
    status.textContent = '正在读取当前配置和材料清单…';
    try {
      const snapshot = await getSnapshot();
      if (disposed || token !== request) return;
      if (!snapshot || !isCurrent(snapshot)) throw new Error('配置仍在生成，请稍后重新排料。');
      const plan = planProfileCuts(snapshot.stats, snapshot.cfg, { stockLengthMm: stockValue, kerfMm: kerfValue });
      if (disposed || token !== request || !isCurrent(snapshot)) return;
      source = snapshot;
      result = plan;
      render(plan);
      status.textContent = plan.groups.length ? `已按 ${plan.groups.length} 个独立规格排料。` : '当前配置没有可排切的长料，请查看下方说明。';
      download.disabled = !plan.groups.length;
      exportStatus.textContent = '结果与当前配置一致，可导出。';
    } catch (error) {
      if (disposed || token !== request) return;
      status.textContent = error.message || '排料失败，请检查尺寸后重试。';
      status.dataset.error = 'true';
    } finally {
      if (!disposed && token === request) {
        generating = false;
        refresh.disabled = false;
        refresh.textContent = '重新排料';
      }
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (disposed || apply.disabled) return;
    try {
      const parsed = parseProfileBrief(input.value, getConfig());
      apply.disabled = true;
      setConfig(parsed.patch);
      const snapshot = await getSnapshot();
      if (disposed) return;
      if (!snapshot || !isCurrent(snapshot)) throw new Error('参数已写入；模型仍在生成，请稍后查看。');
      feedback.dataset.error = 'false';
      feedback.textContent = parsed.summary;
    } catch (error) {
      feedback.dataset.error = 'true';
      feedback.textContent = error.message || '未能识别，请按示例填写。';
    } finally {
      if (!disposed) apply.disabled = false;
    }
  });
  open.addEventListener('click', () => {
    lastTrigger = open;
    dialog.showModal();
    close.focus();
    generate();
  });
  dialog.addEventListener('close', () => {
    request++;
    generating = false;
    refresh.disabled = false;
    refresh.textContent = '重新排料';
    if (!disposed && lastTrigger?.isConnected) lastTrigger.focus();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  settings.addEventListener('submit', (event) => { event.preventDefault(); generate(); });
  kerf.addEventListener('input', () => {
    invalidate();
    status.textContent = '排料条件已变化，请重新排料。';
  });
  for (const field of [stock, kerf]) field.addEventListener('change', () => { invalidate(); generate(); });
  download.addEventListener('click', () => {
    if (!result || !source || !isCurrent(source)) {
      invalidate();
      status.textContent = '配置已变化，请重新排料后导出。';
      return;
    }
    const csv = buildCutPlanCsv(result);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = node('a');
    anchor.href = url;
    anchor.download = `MEKIT-profile-cut-plan-${source.cfg.bays}x${source.cfg.levels}.csv`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    exportStatus.textContent = '排料清单已生成，包含逐根切序、余料和排料条件。';
  });

  return {
    invalidate,
    dispose() {
      disposed = true;
      request++;
      if (dialog.open) dialog.close();
      dialog.remove();
      section.remove();
    },
  };
}
