// 入口:场景 → 双产品(型材架 / 光轴展架)参数化装配 → UI 接线 → 渲染循环
import * as THREE from 'three';
import './fonts.css';
import './styles.css';
import { createScene } from './core/scene.js';
import { createPostFX } from './core/postfx.js';
import { buildReviewedShelf as buildShelf } from './core/buildReviewedShelf.js';
import { buildGlbFrame, computeGlbStats } from './core/buildGlbFrame.js';
import { retreatShelfBackPanels } from './core/shelfBackPanel.js';
import './core/backPanelFinishes.js';
import { declutterProps } from './core/propsDeclutter.js';
import { decoratePanel } from './ui/panelDecor.js';
import { withAssemblyDimensions } from './ui/reviewedPanel.js';
import { mountManufacturingAssistant } from './ui/manufacturingAssistant.js';
import { initConfigList, addConfigItem } from './ui/configList.js';
import { buildRodRack } from './core/buildRodRack.js';
import { createAnims } from './core/anims.js';
import { createReviewedDimensions as createDimensions } from './core/reviewedDimensions.js';
import { measureAssembly } from './core/assemblyEnvelope.js';
import { createHotspots } from './core/hotspots.js';
import { createRodHandles } from './core/rodHandles.js';
import { createSupportMarkers } from './core/supportMarkers.js';
import { applyXrayTo } from './core/xray.js';
import { createGroundContact } from './core/groundContact.js';
import { store, fmtPrice, calcPrice, setInstallSteps } from './ui/store.js';
import { createPanel } from './ui/panel.js';
import { createRodPanel, rodStore, calcRodPrice } from './ui/rodPanel.js';
import { createCartPanel, cartStore, calcCartPrice } from './ui/cartPanel.js';
import { createWoodCartPanel, woodcartStore, calcWoodCartPrice } from './ui/woodCartPanel.js';
import { createHangerPanel, hangerStore, calcHangerPrice } from './ui/hangerPanel.js';
import { createBookshelfPanel, bookshelfStore, tableStore, calcBookshelfPrice } from './ui/bookshelfPanel.js';
import { createSheetPanel, sheetStore } from './ui/sheetPanel.js';
import { createSheetPlaceholder, buildSheetCabinet, sheetPreviewStats, downloadOriginalSheetGlb } from './core/buildSheetCabinet.js';
import { DEFAULT_SHEET_CONFIG, SHEET_ORIGINAL } from './config/sheet.js';
import { buildWoodCart } from './core/buildWoodCart.js';
import { buildHanger } from './core/buildHanger.js';
import { buildBookshelf } from './core/buildBookshelf.js';
import { createCratesPanel, cratesStore, calcCratesPrice } from './ui/cratesPanel.js';
import { buildCratesRack } from './core/buildCratesRack.js';
import { buildCartTable } from './core/buildCartTable.js';
import { createHud } from './ui/hud.js';
import { installSpecCountUp } from './ui/specCountUp.js';
import { maybeStartTour } from './ui/tour.js';
import { downloadCutlist } from './ui/cutlist.js';
import { registerLabels } from './ui/cutlist.js';
import { printCurrentReport } from './ui/printReport.js';
import { captureAssemblyPose, downloadModel } from './ui/modelExport.js';
import { onMarketRefresh } from './ui/marketPrice.js';
import { loadSaved, persist, migrateLegacyTableStorage, resolveStartupProduct, resolveProductConfig } from './ui/persist.js';
import { INSTALL_STEPS } from './config/product.js';
import { INSTALL_STEPS_ROD, BACK_TYPES, SHELF_TYPES, ROD_COLORS } from './config/rodrack.js';
import { INSTALL_STEPS_CART, ACRYLIC_TYPES, WOOD_FINISHES } from './config/cart.js';
import { INSTALL_STEPS_WOODCART, WOOD_TONES } from './config/woodcart.js';
import { INSTALL_STEPS_CRATES, CRATE_SCHEMES } from './config/crates.js';
import { INSTALL_STEPS_HANGER, HANGER_COLORS, HANGER_STYLES, ATELIER_TONES, ATELIER_MODULES } from './config/hanger.js';
import { INSTALL_STEPS_BOOKSHELF, PANEL_MATERIALS, BOOK_STYLES } from './config/bookshelf.js';
import { PROFILE_SERIES, DECK_TYPES, COLORS } from './config/product.js';

// 算料单标签文案注入（显式注册 API，替代旧的 window.__ALU_LABELS 全局注入）
registerLabels('rodrack', { BACK_TYPES, SHELF_TYPES, ROD_COLORS });
registerLabels('product', { PROFILE_SERIES, DECK_TYPES, COLORS });
registerLabels('cart', { ACRYLIC_TYPES, WOOD_FINISHES });
registerLabels('woodcart', { WOOD_TONES });
registerLabels('crates', { CRATE_SCHEMES });
registerLabels('hanger', { HANGER_COLORS, HANGER_STYLES, ATELIER_TONES, ATELIER_MODULES });
registerLabels('books', { PANEL_MATERIALS, BOOK_STYLES });
registerLabels('table', { PANEL_MATERIALS, BOOK_STYLES });

const canvas = document.getElementById('gl');
const dimSvg = document.getElementById('dim-layer');
const hotspotLayer = document.getElementById('hotspot-layer');
const hudLeft = document.getElementById('hud-left');
const hudRight = document.getElementById('hud-right');
const panelRoot = document.getElementById('panel');
const loader = document.getElementById('loader');
installSpecCountUp(panelRoot); // 规格数字 count-up（显示层，不触碰 updateStats 写入）
const toast = document.getElementById('toast');

let renderer, scene, camera, controls, fitShadow, postfx, setProjectionCamera;
let webglFailed = false;
try {
  ({ renderer, scene, camera, controls, fitShadow, setProjection: setProjectionCamera } = createScene(canvas));
  postfx = createPostFX(renderer, scene, camera);
} catch (err) {
  webglFailed = true;
  loader.textContent = '当前环境不支持 WebGL,无法渲染 3D 预览。请使用桌面浏览器打开本页面。';
  console.error('[ALU] WebGL init failed:', err);
}
const anims = webglFailed ? null : createAnims(camera, controls);
const dims = webglFailed ? null : createDimensions(dimSvg, camera, renderer);
const hotspots = webglFailed ? null : createHotspots(hotspotLayer, camera, renderer, store, () => active()?.bounds || { W: 3.4, H: 2.3, D: 0.4 });
hotspotLayer?.addEventListener('touchstart', (e) => {
  const btn = e.target.closest('.hotspot');
  if (btn) {
    btn.classList.add('show-tip');
    setTimeout(() => btn.classList.remove('show-tip'), 1800);
  }
}, { passive: true });
// 光轴展架视口内拖拽箭头（宽 / 高两个方向）
const rodHandles = webglFailed ? null : createRodHandles(canvas, camera, renderer, controls, rodStore, () => (rodCurrent?.bounds) || { W: 1.0, H: 1.4, D: 0.42 });
// 支撑点橙色标记层（配件可视化）：数据来自各 build 的 stats.supports，型材架无支撑件选项自然为空。
// 默认关闭（HUD「支撑点标记」开关按需显示），避免橙色标记常驻抢画面；?supports=1 直达开启（QA）
const supportMarkers = webglFailed ? null : createSupportMarkers();
let supportsOn = /[?&]supports=1/.test(location.search);
if (supportMarkers) { scene.add(supportMarkers.group); supportMarkers.setVisible(supportsOn); }

// 接地接触贴片：预览特性（?ground=1），默认关闭，审美方向待用户确认后决定是否常开
const GROUND_PREVIEW = /[?&]ground=1/.test(location.search);
const groundContact = (webglFailed || !GROUND_PREVIEW) ? null : createGroundContact();
if (groundContact) scene.add(groundContact.group);
migrateLegacyTableStorage();
const initialProduct = resolveStartupProduct();
let productKind = initialProduct.kind;
if (initialProduct.migrated) history.replaceState(null, '', initialProduct.hash);

// ---- 配置恢复：分享链接（hash ?c=）优先，其次 localStorage ----
// 白名单已由 persist.pickPersisted 按产品 schema 统一过滤，这里只做注入。
// 与 PRODUCT_SUBS 共用注册表定义，新增产品只需登记一次（恢复 + 订阅 + persist 自动接线）。
const PRODUCT_STORES = {
  profile: store, rod: rodStore, cart: cartStore,
  crates: cratesStore, woodcart: woodcartStore, hanger: hangerStore,
  books: bookshelfStore, table: tableStore,
  sheet: sheetStore,
};
const deliveryRevisions = new Map(Object.keys(PRODUCT_STORES).map((kind) => [kind, 0]));
const deliverySnapshots = new Map();
const pendingBuilds = new Map();
const flushBuilds = new Map();

function deliveryRevision(kind) {
  return deliveryRevisions.get(kind) || 0;
}

function recordDeliverySnapshot(kind, cfg, product) {
  if (!product || !Object.prototype.hasOwnProperty.call(product, 'group') || !product.stats) return;
  const pending = pendingBuilds.get(kind);
  const revision = pending?.revision ?? deliveryRevision(kind);
  if (pending && pending.revision !== deliveryRevision(kind)) return;
  if (!pending && deliverySnapshots.get(kind)?.revision === revision &&
      deliverySnapshots.get(kind)?.product?.group === product.group) return;
  deliverySnapshots.set(kind, {
    kind,
    cfg: { ...cfg },
    stats: product.stats,
    product,
    revision,
  });
}

async function waitForDeliverySnapshot(kind) {
  if (productKind !== kind) return null;
  const expected = deliveryRevision(kind);
  flushBuilds.get(kind)?.();
  const pending = pendingBuilds.get(kind);
  if (pending && pending.revision >= expected) {
    const timeout = new Promise((resolve) => setTimeout(resolve, 3000));
    await Promise.race([pending.promise, timeout]);
  }
  const snapshot = deliverySnapshots.get(kind);
  if (snapshot?.revision !== expected) return null;
  if (snapshot.product?.group && (productKind !== kind || active()?.group !== snapshot.product.group)) return null;
  return snapshot;
}

async function requireDeliverySnapshot(kind) {
  const snapshot = await waitForDeliverySnapshot(kind);
  if (!snapshot) showToast('当前配置正在生成，请稍候重试');
  return snapshot;
}

const assemblyPoses = new WeakMap();
function poseFor(product) {
  if (!product?.group) return null;
  let pose = assemblyPoses.get(product);
  if (!pose) {
    pose = captureAssemblyPose(product.group);
    assemblyPoses.set(product, pose);
  }
  return pose;
}
function exportModel(product, kind, meta) {
  if (!product?.group) throw new Error(`No active ${kind} model`);
  return downloadModel(product.group, kind, meta, { assemblyPose: poseFor(product) });
}
for (const [kind, s] of Object.entries(PRODUCT_STORES)) {
  const saved = loadSaved(kind);
  if (saved && Object.keys(saved).length) {
    s.set(saved);
  }
}
if (initialProduct.migrated) persist(productKind, PRODUCT_STORES[productKind].get());

let current = null;      // 型材架
function syncPriceNote() {
  const note = panelRoot.querySelector('.price-note');
  if (note) {
    // 未计价状态已由价格区「另有 N 项待询价」胶囊承载，这里只保留身份文案
    note.textContent = store.get().frameMode === 'glb' ? '参考估价' : '示例材料估价';
  }
}
let rodCurrent = null;   // 光轴展架
let cartCurrent = null;  // 移动边几
let cratesCurrent = null; // 周转箱收纳架
let woodCartCurrent = null; // 光轴木展车
let hangerCurrent = null;   // 光轴挂衣架
let booksCurrent = null;    // 光轴书架
let sheetCurrent = null;    // 镀锌板书架 GLB 原型
let sheetLoadVersion = 0; // 控制异步 GLB 载入与产品切换之间的竞态
let panel = null;
let manufacturingAssistant = null;
const center = new THREE.Vector3(0, 0, 0);
const active = () => (productKind === 'rod' ? rodCurrent : productKind === 'cart' ? cartCurrent : productKind === 'crates' ? cratesCurrent : productKind === 'woodcart' ? woodCartCurrent : productKind === 'hanger' ? hangerCurrent : (productKind === 'books' || productKind === 'table') ? booksCurrent : productKind === 'sheet' ? sheetCurrent : current);

// 场景处理：阴影已全局关闭，此处仅按产品包围盒调整主光位置
function stageProduct(p) {
  if (!p || !p.group) return;
  // Capture the finished assembly after visibility/back-panel processing and
  // before entrance/explosion animation. Dimensions must stay on that assembly.
  p.assemblyExtent = measureAssembly(p.group);
  if (p.stats) p.stats.envelope = p.assemblyExtent.envelope;
  p.dimensionBounds = { ...p.assemblyExtent.envelope, minY: p.assemblyExtent.min[1] };
  poseFor(p);
  if (p.bounds) fitShadow(p.bounds);
  if (groundContact) groundContact.sync(p.stats?.envelope || p.bounds);
  if (supportMarkers) {
    let points = p.stats?.supports?.points || [];
    // 型材架没有脚轮配置，但通高立柱底部仍是明确的落地点。
    // 标注结构落点而非捏造轮组：基于当前渲染立柱的变换计算。
    if (!points.length && productKind === 'profile' && p.groups?.posts?.isInstancedMesh) {
      const mesh = p.groups.posts;
      const mat = new THREE.Matrix4(), loc = new THREE.Vector3();
      points = [];
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, mat);
        loc.setFromMatrixPosition(mat).applyMatrix4(mesh.matrixWorld);
        points.push([loc.x, 0, loc.z]);
      }
    }
    supportMarkers.setPoints(points);
  }
  // XRay is a session-level view state. stageProduct runs after every product
  // mount/rebuild, including async sheet completion, so all products follow
  // the same HUD state instead of only the product that was active at toggle.
  applyXrayTo(p.group, xrayOn);
}


function rebuild({ isEntrance = false } = {}) {
  if (webglFailed || productKind !== 'profile') return;
  const t0 = performance.now();
  const cfg = store.get();
  if (current) { scene.remove(current.group); current.dispose(); }
  current = cfg.frameMode === 'glb' ? buildGlbFrame(cfg) : buildShelf(cfg, cfg.props);
  if (current.groups?.pads && !current.group.children.includes(current.groups.pads)) {
    current.group.add(current.groups.pads);
  }
  retreatShelfBackPanels(current);
  declutterProps(current);
  scene.add(current.group);
  stageProduct(current);
  if (!anims.REDUCED && isEntrance) anims.reveal(current.groups);
  if (anims.exploded && current?.groups) anims.explode(current.groups, true);
  dimObstacleDirty = true; // 读数卡文字变化 → 浮层几何可能变化
  hud.syncReadout(cfg, current.stats);
  panel.updateStats(current.stats);
  panel.lastStats = current.stats;
  recordDeliverySnapshot('profile', cfg, current);
  window.__ALU_INVALIDATE && window.__ALU_INVALIDATE();
  const cost = performance.now() - t0;
  if (cost > 10) console.debug(`[ALU] rebuild profile: ${cost.toFixed(1)}ms`);
}

function rebuildRod({ isEntrance = false } = {}) {
  if (webglFailed || productKind !== 'rod') return;
  const t0 = performance.now();
  const cfg = rodStore.get();
  if (rodCurrent) { scene.remove(rodCurrent.group); rodCurrent.dispose(); }
  rodCurrent = buildRodRack(cfg);
  scene.add(rodCurrent.group);
  stageProduct(rodCurrent);
  if (!anims.REDUCED && isEntrance) anims.revealGroups(rodCurrent.group.children);
  if (anims.exploded && rodCurrent?.groups) anims.explode(rodCurrent.groups, true);
  dimObstacleDirty = true;
  rodHandles.sync();
  hudRod.syncReadout(cfg, rodCurrent.stats);
  panel.updateStats(rodCurrent.stats);
  panel.lastStats = rodCurrent.stats;
  recordDeliverySnapshot('rod', cfg, rodCurrent);
  window.__ALU_INVALIDATE && window.__ALU_INVALIDATE();
  const cost = performance.now() - t0;
  if (cost > 10) console.debug(`[ALU] rebuild rod: ${cost.toFixed(1)}ms`);
}

function rebuildCart({ isEntrance = false } = {}) {
  if (webglFailed || productKind !== 'cart') return;
  const t0 = performance.now();
  const cfg = cartStore.get();
  if (cartCurrent) { scene.remove(cartCurrent.group); cartCurrent.dispose(); }
  cartCurrent = buildCartTable(cfg);
  scene.add(cartCurrent.group);
  stageProduct(cartCurrent);
  if (!anims.REDUCED && isEntrance) anims.revealGroups(cartCurrent.group.children);
  if (anims.exploded && cartCurrent?.groups) anims.explode(cartCurrent.groups, true);
  hud.syncReadout(cfg, cartCurrent.stats);
  panel.updateStats(cartCurrent.stats);
  panel.lastStats = cartCurrent.stats;
  recordDeliverySnapshot('cart', cfg, cartCurrent);
  window.__ALU_INVALIDATE && window.__ALU_INVALIDATE();
  const cost = performance.now() - t0;
  if (cost > 10) console.debug(`[ALU] rebuild cart: ${cost.toFixed(1)}ms`);
}

function rebuildCrates({ isEntrance = false } = {}) {
  if (webglFailed || productKind !== 'crates') return;
  const t0 = performance.now();
  const cfg = cratesStore.get();
  if (cratesCurrent) { scene.remove(cratesCurrent.group); cratesCurrent.dispose(); }
  cratesCurrent = buildCratesRack(cfg);
  scene.add(cratesCurrent.group);
  stageProduct(cratesCurrent);
  if (!anims.REDUCED && isEntrance) anims.revealGroups(cratesCurrent.group.children);
  if (anims.exploded && cratesCurrent?.groups) anims.explode(cratesCurrent.groups, true);
  hud.syncReadout(cfg, cratesCurrent.stats);
  panel.updateStats(cratesCurrent.stats);
  panel.lastStats = cratesCurrent.stats;
  recordDeliverySnapshot('crates', cfg, cratesCurrent);
  window.__ALU_INVALIDATE && window.__ALU_INVALIDATE();
  const cost = performance.now() - t0;
  if (cost > 10) console.debug(`[ALU] rebuild crates: ${cost.toFixed(1)}ms`);
}

function rebuildBooks({ isEntrance = false } = {}) {
  if (webglFailed || !['books', 'table'].includes(productKind)) return;
  const t0 = performance.now();
  const cfg = (productKind === 'table' ? tableStore : bookshelfStore).get();
  if (booksCurrent) { scene.remove(booksCurrent.group); booksCurrent.dispose(); }
  booksCurrent = buildBookshelf(cfg);
  scene.add(booksCurrent.group);
  stageProduct(booksCurrent);
  if (!anims.REDUCED && isEntrance) anims.revealGroups(booksCurrent.group.children);
  if (anims.exploded && booksCurrent?.groups) anims.explode(booksCurrent.groups, true);
  hud.syncReadout(cfg, booksCurrent.stats);
  panel.updateStats(booksCurrent.stats);
  panel.lastStats = booksCurrent.stats;
  recordDeliverySnapshot(productKind, cfg, booksCurrent);
  window.__ALU_INVALIDATE && window.__ALU_INVALIDATE();
  const cost = performance.now() - t0;
  if (cost > 10) console.debug(`[ALU] rebuild books: ${cost.toFixed(1)}ms`);
}

function rebuildSheet({ isEntrance = false } = {}) {
  if (webglFailed || productKind !== 'sheet') return;
  const generation = ++sheetLoadVersion;
  const cfg = sheetStore.get();
  if (sheetCurrent) {
    scene.remove(sheetCurrent.group);
    sheetCurrent.dispose();
  }
  // Placeholder supplies verified source bounds immediately, so switchTo()/intro() never see null.
  sheetCurrent = createSheetPlaceholder();
  scene.add(sheetCurrent.group);
  stageProduct(sheetCurrent);
  hud.syncReadout(cfg, sheetCurrent.stats);
  panel.updateStats(sheetCurrent.stats);
  panel.lastStats = sheetCurrent.stats;
  window.__ALU_INVALIDATE?.();

  return buildSheetCabinet(cfg).then(product => {
    if (webglFailed || productKind !== 'sheet' || generation !== sheetLoadVersion) {
      product.dispose();
      return;
    }
    scene.remove(sheetCurrent.group);
    sheetCurrent.dispose();
    sheetCurrent = product;
    scene.add(product.group);
    stageProduct(product);
    dimObstacleDirty = true;
    if (anims?.exploded) anims.explode(product.groups, true);
    hud.syncReadout(cfg, product.stats);
    panel.updateStats(product.stats);
    panel.lastStats = product.stats;
    recordDeliverySnapshot('sheet', cfg, product);
    window.__ALU_INVALIDATE?.();
  }).catch(err => {
    if (productKind !== 'sheet' || generation !== sheetLoadVersion) return;
    console.error('[MEKIT] Galvanized cabinet GLB loading failed:', err);
    showToast('镀锌板书架模型加载失败，请刷新重试');
  });
}

function rebuildWoodCart({ isEntrance = false } = {}) {
  if (webglFailed || productKind !== 'woodcart') return;
  const t0 = performance.now();
  const cfg = woodcartStore.get();
  if (woodCartCurrent) { scene.remove(woodCartCurrent.group); woodCartCurrent.dispose(); }
  woodCartCurrent = buildWoodCart(cfg);
  scene.add(woodCartCurrent.group);
  stageProduct(woodCartCurrent);
  if (!anims.REDUCED && isEntrance) anims.revealGroups(woodCartCurrent.group.children);
  if (anims.exploded && woodCartCurrent?.groups) anims.explode(woodCartCurrent.groups, true);
  hud.syncReadout(cfg, woodCartCurrent.stats);
  panel.updateStats(woodCartCurrent.stats);
  panel.lastStats = woodCartCurrent.stats;
  recordDeliverySnapshot('woodcart', cfg, woodCartCurrent);
  window.__ALU_INVALIDATE && window.__ALU_INVALIDATE();
  const cost = performance.now() - t0;
  if (cost > 10) console.debug(`[ALU] rebuild woodcart: ${cost.toFixed(1)}ms`);
}

function rebuildHanger({ isEntrance = false } = {}) {
  if (webglFailed || productKind !== 'hanger') return;
  const t0 = performance.now();
  const cfg = hangerStore.get();
  if (hangerCurrent) { scene.remove(hangerCurrent.group); hangerCurrent.dispose(); }
  hangerCurrent = buildHanger(cfg);
  scene.add(hangerCurrent.group);
  stageProduct(hangerCurrent);
  if (!anims.REDUCED && isEntrance) anims.revealGroups(hangerCurrent.group.children);
  if (anims.exploded && hangerCurrent?.groups) anims.explode(hangerCurrent.groups, true);
  hud.syncReadout(cfg, hangerCurrent.stats);
  panel.updateStats(hangerCurrent.stats);
  panel.lastStats = hangerCurrent.stats;
  recordDeliverySnapshot('hanger', cfg, hangerCurrent);
  window.__ALU_INVALIDATE && window.__ALU_INVALIDATE();
  const cost = performance.now() - t0;
  if (cost > 10) console.debug(`[ALU] rebuild hanger: ${cost.toFixed(1)}ms`);
}

// 标注避让：W/H/D 标签压到读数卡/控件条/tabs 等浮层上时整组抬离（dims.js 原封，避让在接线层做）。
// 每帧先复位 transform 再测相交，避免「上移后不相交→复位→又相交」的抖动闭环。
const DIM_AVOID_SELECTORS = ['#hud-left', '#hud-right', '#view-tools', '.product-tabs', '#btn-mobile-fullscreen', '#config-list-btn', '#means-home-link'];
// obstacle 矩形缓存：每帧 6 次 getBoundingClientRect 是强制回流的源头；
// 浮层只在 resize / 产品切换 / 配置变化时改变几何——500ms 节流刷新 + resize 失效。
let dimObstacles = null;
let dimObstacleStamp = 0;
let dimObstacleDirty = true;
addEventListener('resize', () => { dimObstacleDirty = true; }, { passive: true });
function nudgeDimLabels() {
  if (!dimSvg) return;
  // 读写分离：先批量读（obstacle 走缓存，label 一次性收集），再统一写 transform，
  // 消除「写 transform → 读 rect → 再写」逐标签交替引发的每帧强制回流
  const now = performance.now();
  if (dimObstacleDirty || !dimObstacles || now - dimObstacleStamp > 500) {
    dimObstacles = [];
    for (const sel of DIM_AVOID_SELECTORS) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) dimObstacles.push(r);
    }
    dimObstacleStamp = now;
    dimObstacleDirty = false;
  }
  const labels = [];
  for (const t of dimSvg.querySelectorAll('.dim-label')) {
    const r = t.getBoundingClientRect();
    const bg = t.previousElementSibling;
    labels.push({ t, bg, r });
  }
  for (const { t, bg, r } of labels) {
    t.removeAttribute('transform');
    if (bg && bg.tagName === 'rect') bg.removeAttribute('transform');
    const hit = dimObstacles.find((o) => r.left < o.right - 2 && r.right > o.left + 2 && r.top < o.bottom && r.bottom > o.top);
    if (hit) {
      const dy = -(r.bottom - hit.top + 6);
      t.setAttribute('transform', 'translate(0 ' + dy + ')');
      if (bg && bg.tagName === 'rect') bg.setAttribute('transform', 'translate(0 ' + dy + ')');
    }
  }
}

function syncWoodCartStatsOnly() {
  const cfg = woodcartStore.get();
  const b = buildWoodCart(cfg);
  hud.syncReadout(cfg, b.stats);
  panel.updateStats(b.stats);
  panel.lastStats = b.stats;
  b.dispose();
}

function syncSheetStatsOnly() {
  const s = sheetPreviewStats();
  hud.syncReadout(sheetStore.get(), s);
  panel.updateStats(s);
  panel.lastStats = s;
}

function syncBooksStatsOnly() {
  const cfg = (productKind === 'table' ? tableStore : bookshelfStore).get();
  const b = buildBookshelf(cfg);
  hud.syncReadout(cfg, b.stats);
  panel.updateStats(b.stats);
  panel.lastStats = b.stats;
  b.dispose();
}

function syncHangerStatsOnly() {
  const cfg = hangerStore.get();
  const b = buildHanger(cfg);
  hud.syncReadout(cfg, b.stats);
  panel.updateStats(b.stats);
  panel.lastStats = b.stats;
  b.dispose();
}

function syncStatsOnly() {
  const cfg = store.get();
  let stats;
  if (cfg.frameMode === 'glb') {
    stats = computeGlbStats(cfg);
  } else {
    const b = buildShelf(cfg, false);
    stats = b.stats;
    b.dispose();
  }
  hud.syncReadout(cfg, stats);
  panel.updateStats(stats);
  panel.lastStats = stats;
}

function syncRodStatsOnly() {
  const cfg = rodStore.get();
  const b = buildRodRack(cfg);
  hudRod.syncReadout(cfg, b.stats);
  panel.updateStats(b.stats);
  panel.lastStats = b.stats;
  b.dispose();
}

function syncCartStatsOnly() {
  const cfg = cartStore.get();
  const b = buildCartTable(cfg);
  hud.syncReadout(cfg, b.stats);
  panel.updateStats(b.stats);
  panel.lastStats = b.stats;
  b.dispose();
}

function syncCratesStatsOnly() {
  const cfg = cratesStore.get();
  const b = buildCratesRack(cfg);
  hud.syncReadout(cfg, b.stats);
  panel.updateStats(b.stats);
  panel.lastStats = b.stats;
  b.dispose();
}

// 爆炸态附属层：尺寸线 / ± 热点 / 光轴手柄都锚在装配态，爆炸时一并隐藏、复位时恢复
let explodeAuxHidden = false;
function applyExplodeAux(hidden) {
  explodeAuxHidden = hidden;
  if (rodHandles) rodHandles.setVisible(!hidden);
  if (supportMarkers) supportMarkers.setVisible(supportsOn && !hidden);
  window.__ALU_INVALIDATE && window.__ALU_INVALIDATE();
}

// ---- XRay 结构分层：统一 0.15 透明度已移至 core/xray.js，保留主要杆件可读性 ----
let xrayOn = false;

function setXray(on) {
  xrayOn = on;
  if (!webglFailed) {
    applyXrayTo(active()?.group, on);
    window.__ALU_INVALIDATE && window.__ALU_INVALIDATE();
  }
  hud.setXrayUi(on);
}

// 镜头切换时同步全部使用 camera 的渲染/投影/交互子模块；避免界面轴测，
 // 尺寸线与射线拾取却仍引用旧的透视 camera。
function changeProjection(mode, bounds) {
  if (webglFailed) return;
  const next = setProjectionCamera(mode, bounds);
  if (next === camera) return;
  camera = next;
  postfx.setCamera(camera);
  anims.setCamera(camera);
  dims.setCamera(camera);
  hotspots.setCamera(camera);
  rodHandles.setCamera(camera);
  window.__ALU_INVALIDATE?.();
}

function currentJointTarget(act) {
  const b = act?.bounds || { W: 1, H: 1, D: 0.4 };
  if (b.nodeTarget?.isVector3) return b.nodeTarget.clone();
  act?.group?.updateMatrixWorld(true);
  const preferred = ['blocks', 'clips', 'brkV', 'brackets', 'sideDiagCouplers',
    'hangSaddles', 'sleeves', 'railClamps', 'corners', 'depth', 'battens', 'segments'];
  for (const key of preferred) {
    const mesh = act?.groups?.[key];
    if (!mesh) continue;
    if (mesh.isInstancedMesh && mesh.count > 0) {
      const m = new THREE.Matrix4(), v = new THREE.Vector3();
      // Most products have an actual right-side joint among the first several instances.
      let best = null, score = Infinity;
      for (let i = 0; i < Math.min(mesh.count, 128); i++) {
        mesh.getMatrixAt(i, m);
        v.setFromMatrixPosition(m).applyMatrix4(mesh.matrixWorld);
        const cost = Math.abs(v.x - b.W * 0.42) + Math.abs(v.y - b.H * 0.55)
          + Math.abs(v.z - b.D * 0.3) * 0.5;
        if (cost < score) { best = v.clone(); score = cost; }
      }
      if (best) return best;
    }
    if (mesh.isMesh) return mesh.getWorldPosition(new THREE.Vector3());
  }
  return new THREE.Vector3(b.W * 0.43, b.H * 0.5, b.D * 0.35);
}

// ---- HUD(单实例,双形态自适应)----
const hud = createHud(hudLeft, hudRight, {
  setView: (name) => {
    if (webglFailed || !active()) return;
    const act = active();
    if (name === 'node') {
      controls.autoRotate = false;
      if (act.groups) anims.explode(act.groups, false);
      hudRight.querySelector('[aria-label="爆炸分解"]')?.classList.remove('on');
      applyExplodeAux(false);
      const target = currentJointTarget(act);
      const dir = camera.position.clone().sub(controls.target).normalize();
      if (dir.lengthSq() < 1e-6) dir.set(0.45, 0.3, 0.84);
      if (camera.isOrthographicCamera) {
        camera.zoom = 3.2;
        camera.updateProjectionMatrix();
      }
      anims.flyTo(target.clone().addScaledVector(dir, 0.68), target, 850);
      window.__ALU_INVALIDATE?.();
      return; // 节点近看绝不能落回整个产品的 iso 视角。
    }
    if (['iso', 'front', 'side'].includes(name)) {
      changeProjection('orthographic', act.bounds);
    } else if (name === 'perspective') {
      changeProjection('perspective', act.bounds);
    }
    // 退出正交节点近看时重置正交 zoom，否则槽口视角被永久放大。
    if (camera.isOrthographicCamera) {
      camera.zoom = 1;
      camera.updateProjectionMatrix();
    }
    const vp = anims.viewPos(name === 'perspective' ? 'iso' : name, act.bounds);
    anims.flyTo(vp.pos, vp.tgt, 900);
    window.__ALU_INVALIDATE?.();
  },
  setExplode: (on) => {
    if (!webglFailed) {
      const act = active();
      if (act?.groups) anims.explode(act.groups, on);
      applyExplodeAux(on);
    }
  },
  setSpin: (on) => { if (!webglFailed) controls.autoRotate = on; },
  setXray: (on) => setXray(on),
  setSupports: (on) => {
    if (on && supportMarkers && supportMarkers.pointCount === 0) {
      supportsOn = false;
      supportMarkers.setVisible(false);
      hud.setSupportsUi(false);
      showToast('当前产品尚未设置可标记的实际支撑落点');
      return;
    }
    supportsOn = on;
    supportMarkers?.setVisible(on && !explodeAuxHidden);
    window.__ALU_INVALIDATE?.();
  },
});
if (supportsOn) hud.setSupportsUi(true);
const hudRod = hud;


// ---- 视口左侧浮动工具条：缩放 / 全屏 ----
document.getElementById('view-tools')?.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.dataset.zoom) {
    if (webglFailed) return;
    const f = btn.dataset.zoom === 'in' ? 0.82 : 1.22;
    camera.position.sub(controls.target).multiplyScalar(f).add(controls.target);
    window.__ALU_INVALIDATE && window.__ALU_INVALIDATE();
  } else if (btn.dataset.fullscreen != null) {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
  }
});

// ---- 移动端全屏查看 3D 模型模式 ----
const btnMobileFs = document.getElementById('btn-mobile-fullscreen');
const layoutEl = document.getElementById('layout');
if (btnMobileFs && layoutEl) {
  const labelSpan = btnMobileFs.querySelector('.btn-text');
  function toggleMobileFs(force) {
    const isNow = force !== undefined ? force : !layoutEl.classList.contains('mode-fullscreen-model');
    layoutEl.classList.toggle('mode-fullscreen-model', isNow);
    if (labelSpan) labelSpan.textContent = isNow ? '返回编辑' : '全屏看模型';
    btnMobileFs.setAttribute('aria-label', isNow ? '返回编辑面板' : '全屏看模型');
    setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
      window.__ALU_INVALIDATE && window.__ALU_INVALIDATE();
    }, 40);
  }
  btnMobileFs.addEventListener('click', () => toggleMobileFs());
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && layoutEl.classList.contains('mode-fullscreen-model')) {
      toggleMobileFs(false);
    }
  });
}

// ---- 动作 ----
// 打印 / 导出 PDF（各产品共用）：抓当前渲染帧快照 → A4 设计与报价单 iframe 打印
function makePrintAction(kind) {
  return async () => {
    const delivery = await requireDeliverySnapshot(kind);
    if (!delivery) return;
    const { cfg, stats, product, revision } = delivery;
    const model = product?.group || null;
    const modelPose = model ? poseFor(product) : null;
    if (!product?.group) {
      showToast('当前环境无法生成 3D 打印快照，已降级为无图报价单');
    } else {
      showToast('正在生成打印稿 …');
    }
    let snapshot = null;
    if (model && !webglFailed && window.__ALU_CAPTURE) {
      try {
        snapshot = await new Promise((res) => {
          const timer = setTimeout(() => res(null), 1500);
          window.__ALU_CAPTURE((d) => { clearTimeout(timer); res(d); });
        });
      } catch (err) {
        console.warn('[MEKIT] 3D snapshot unavailable; printing without it:', err);
      }
    }
    if (productKind !== kind || deliveryRevision(kind) !== revision ||
        (model && (active()?.group !== model || poseFor(active()) !== modelPose))) {
      showToast('产品已切换，请重新生成打印稿');
      return;
    }
    try {
      const screenshot = model ? snapshot : null;
      await printCurrentReport({ kind, cfg, stats, snapshot: screenshot });
    } catch (err) {
      console.error('[ALU] print report failed:', err);
      showToast('打印稿生成失败,请重试');
    }
  };
}

const profileActions = {
  onPrint: makePrintAction('profile'),
  onAdd: async () => {
    const delivery = await requireDeliverySnapshot('profile');
    if (!delivery) return;
    const { cfg, stats } = delivery;
    const p = fmtPrice(calcPrice(cfg, stats));
    const summary = `${cfg.bays} 跨 × ${cfg.levels} 层 · ${cfg.series} 系列`;
    const { totalCount } = addConfigItem({
      kind: 'profile',
      title: '工业铝型材置物架',
      summary,
      priceText: p,
      cfg,
    });
    showToast(`已加入配置清单（当前共 ${totalCount} 件）· ${summary} · ${p}`);
  },
  onExport: async () => {
    const delivery = await requireDeliverySnapshot('profile');
    if (!delivery) return;
    const { cfg, stats: s } = delivery;
    downloadCutlist(cfg, s, 'profile');
    showToast(`采购清单 XLSX 已导出 · ${s.cutList.length} 项下料 · 型材总长 ${s.profileLengthM.toFixed(1)} m`);
  },
  onExportModel: async () => {
    const delivery = await requireDeliverySnapshot('profile');
    if (!delivery?.product?.group) {
      if (delivery) showToast('当前环境无法导出 3D 模型');
      return;
    }
    try {
      const name = await exportModel(delivery.product, 'profile', delivery.cfg);
      showToast(`3D 模型已导出 · ${name}`);
    } catch (err) {
      console.error('[ALU] model export failed:', err);
      showToast('模型导出失败,请重试');
    }
  },
};
const rodActions = {
  onPrint: makePrintAction('rod'),
  onAdd: async () => {
    const delivery = await requireDeliverySnapshot('rod');
    if (!delivery) return;
    const { cfg, stats } = delivery;
    const p = `¥ ${calcRodPrice(cfg, stats).toLocaleString('zh-CN')}`;
    const styleLabel = { poster: '海报架', panel: '双联展板', acrylic: '亚克力展示屏' }[cfg.style] || '海报架';
    const summary = `柱距 ${cfg.width.toFixed(2)} m · 柱长 ${cfg.height.toFixed(2)} m · ${styleLabel}`;
    const { totalCount } = addConfigItem({
      kind: 'rod',
      title: '光轴展架',
      summary,
      priceText: p,
      cfg,
    });
    showToast(`已加入配置清单（当前共 ${totalCount} 件）· ${summary} · ${p}`);
  },
  onExport: async () => {
    const delivery = await requireDeliverySnapshot('rod');
    if (!delivery) return;
    const { cfg, stats: s } = delivery;
    downloadCutlist(cfg, s, 'rod');
    showToast(`采购清单 XLSX 已导出 · ${s.cutList.length} 项下料`);
  },
  onExportModel: async () => {
    const delivery = await requireDeliverySnapshot('rod');
    if (!delivery?.product?.group) {
      if (delivery) showToast('当前环境无法导出 3D 模型');
      return;
    }
    try {
      const name = await exportModel(delivery.product, 'rod', delivery.cfg);
      showToast(`3D 模型已导出 · ${name}`);
    } catch (err) {
      console.error('[ALU] rod model export failed:', err);
      showToast('模型导出失败,请重试');
    }
  },
};

const cartActions = {
  onPrint: makePrintAction('cart'),
  onAdd: async () => {
    const delivery = await requireDeliverySnapshot('cart');
    if (!delivery) return;
    const { cfg, stats } = delivery;
    const p = `¥ ${calcCartPrice(cfg, stats).toLocaleString('zh-CN')}`;
    const summary = `宽 ${cfg.width.toFixed(2)} m × 深 ${cfg.depth.toFixed(2)} m`;
    const { totalCount } = addConfigItem({
      kind: 'cart',
      title: '移动边几',
      summary,
      priceText: p,
      cfg,
    });
    showToast(`已加入配置清单（当前共 ${totalCount} 件）· ${summary} · ${p}`);
  },
  onExport: async () => {
    const delivery = await requireDeliverySnapshot('cart');
    if (!delivery) return;
    const { cfg, stats: s } = delivery;
    downloadCutlist(cfg, s, 'cart');
    showToast(`采购清单 XLSX 已导出 · ${s.cutList.length} 项下料`);
  },
  onExportModel: async () => {
    const delivery = await requireDeliverySnapshot('cart');
    if (!delivery?.product?.group) {
      if (delivery) showToast('当前环境无法导出 3D 模型');
      return;
    }
    try {
      const name = await exportModel(delivery.product, 'cart', delivery.cfg);
      showToast(`3D 模型已导出 · ${name}`);
    } catch (err) {
      console.error('[ALU] cart model export failed:', err);
      showToast('模型导出失败,请重试');
    }
  },
};

const cratesActions = {
  onPrint: makePrintAction('crates'),
  onAdd: async () => {
    const delivery = await requireDeliverySnapshot('crates');
    if (!delivery) return;
    const { cfg, stats } = delivery;
    const p = `¥ ${calcCratesPrice(cfg, stats).toLocaleString('zh-CN')}`;
    const summary = `${cfg.tiers} 层周转箱 · 宽 ${cfg.width.toFixed(2)} m`;
    const { totalCount } = addConfigItem({
      kind: 'crates',
      title: '周转箱架',
      summary,
      priceText: p,
      cfg,
    });
    showToast(`已加入配置清单（当前共 ${totalCount} 件）· ${summary} · ${p}`);
  },
  onExport: async () => {
    const delivery = await requireDeliverySnapshot('crates');
    if (!delivery) return;
    const { cfg, stats: s } = delivery;
    downloadCutlist(cfg, s, 'crates');
    showToast(`采购清单 XLSX 已导出 · ${s.cutList.length} 项下料`);
  },
  onExportModel: async () => {
    const delivery = await requireDeliverySnapshot('crates');
    if (!delivery?.product?.group) {
      if (delivery) showToast('当前环境无法导出 3D 模型');
      return;
    }
    try {
      const name = await exportModel(delivery.product, 'crates', delivery.cfg);
      showToast(`3D 模型已导出 · ${name}`);
    } catch (err) {
      console.error('[ALU] crates model export failed:', err);
      showToast(`模型导出失败,请重试`);
    }
  },
};

const woodcartActions = {
  onPrint: makePrintAction('woodcart'),
  onAdd: async () => {
    const delivery = await requireDeliverySnapshot('woodcart');
    if (!delivery) return;
    const { cfg, stats } = delivery;
    const p = `¥ ${calcWoodCartPrice(cfg, stats).toLocaleString('zh-CN')}`;
    const summary = `木展车 ${cfg.width.toFixed(2)}×${cfg.depth.toFixed(2)} m`;
    const { totalCount } = addConfigItem({
      kind: 'woodcart',
      title: '木展车',
      summary,
      priceText: p,
      cfg,
    });
    showToast(`已加入配置清单（当前共 ${totalCount} 件）· ${summary} · ${p}`);
  },
  onExport: async () => {
    const delivery = await requireDeliverySnapshot('woodcart');
    if (!delivery) return;
    const { cfg, stats: s } = delivery;
    downloadCutlist(cfg, s, 'woodcart');
    showToast(`采购清单 XLSX 已导出 · ${s.cutList.length} 项下料`);
  },
  onExportModel: async () => {
    const delivery = await requireDeliverySnapshot('woodcart');
    if (!delivery?.product?.group) {
      if (delivery) showToast('当前环境无法导出 3D 模型');
      return;
    }
    try {
      const name = await exportModel(delivery.product, 'woodcart', delivery.cfg);
      showToast(`3D 模型已导出 · ${name}`);
    } catch (err) {
      console.error('[ALU] woodcart model export failed:', err);
      showToast('模型导出失败,请重试');
    }
  },
};

const bookActions = {
  onPrint: makePrintAction('books'),
  onAdd: async () => {
    const delivery = await requireDeliverySnapshot('books');
    if (!delivery) return;
    const { cfg, stats } = delivery;
    const p = `¥ ${calcBookshelfPrice(cfg, stats).toLocaleString('zh-CN')}`;
    const summary = cfg.style === 'table'
      ? `长桌 ${cfg.tBays} 节 × ${cfg.tBayW.toFixed(2)} m`
      : `展示杂志架 ${cfg.levels} 层 × ${cfg.bays} 跨 · ${cfg.bayW.toFixed(2)} m`;
    const { totalCount } = addConfigItem({
      kind: 'books',
      title: '光轴书架',
      summary,
      priceText: p,
      cfg,
    });
    showToast(`已加入配置清单（当前共 ${totalCount} 件）· ${summary} · ${p}`);
  },
  onExport: async () => {
    const delivery = await requireDeliverySnapshot('books');
    if (!delivery) return;
    const { cfg, stats: s } = delivery;
    downloadCutlist(cfg, s, 'books');
    showToast(`采购清单 XLSX 已导出 · ${s.cutList.length} 项下料`);
  },
  onExportModel: async () => {
    const delivery = await requireDeliverySnapshot('books');
    if (!delivery?.product?.group) {
      if (delivery) showToast('当前环境无法导出 3D 模型');
      return;
    }
    try {
      const name = await exportModel(delivery.product, 'books', delivery.cfg);
      showToast(`3D 模型已导出 · ${name}`);
    } catch (err) {
      console.error('[ALU] books model export failed:', err);
      showToast('模型导出失败,请重试');
    }
  },
};

function mountStatsOnlySnapshot(kind, cfg, stats) {
  recordDeliverySnapshot(kind, cfg, { group: null, stats });
}

// 同一几何构造函数但拥有独立产品身份：购物车、导出和分享链接均保持“阅读长桌”。
const tableActions = {
  onPrint: makePrintAction('table'),
  onAdd: async () => {
    const delivery = await requireDeliverySnapshot('table');
    if (!delivery) return;
    const { cfg, stats } = delivery;
    const quote = `¥ ${calcBookshelfPrice(cfg, stats).toLocaleString('zh-CN')}`;
    const summary = `阅读长桌 ${cfg.tBays} 节 × ${cfg.tBayW.toFixed(2)} m`;
    const { totalCount } = addConfigItem({
      kind:'table', title:'阅读长桌', summary, priceText:quote, cfg,
    });
    showToast(`已加入配置清单（${totalCount} 件） · ${summary}`);
  },
  onExport: async () => {
    const delivery = await requireDeliverySnapshot('table');
    if (!delivery) return;
    const { cfg, stats } = delivery;
    downloadCutlist(cfg,stats,'table');
    showToast('阅读长桌 XLSX 采购清单已导出');
  },
  onExportModel: async () => {
    const delivery = await requireDeliverySnapshot('table');
    if (!delivery?.product?.group) {
      if (delivery) showToast('当前环境无法导出 3D 模型');
      return;
    }
    try {
      const name=await exportModel(delivery.product,'table',delivery.cfg);
      showToast('3D 模型已导出 · '+name);
    } catch (error) {
      console.error('[MEKIT] reading table model export failed:',error);
      showToast('模型导出失败，请重试');
    }
  },
};

// 同一份模型 BOM 给所有产品分别输出 XLSX / CSV；CSV 用于通用采购系统。
for (const [kind, actions] of [
  ['profile', profileActions], ['rod', rodActions], ['cart', cartActions],
  ['crates', cratesActions], ['woodcart', woodcartActions],
  ['books', bookActions], ['table', tableActions],
]) {
  actions.onExportCsv = async () => {
    const delivery = await requireDeliverySnapshot(kind);
    if (!delivery) return;
    const { cfg, stats } = delivery;
    downloadCutlist(cfg, stats, kind, 'csv');
    showToast('采购清单 CSV 已导出 · ' + kind);
  };
}

const sheetActions = {
  onAdd: async () => {
    const delivery = await requireDeliverySnapshot('sheet');
    if (!delivery) return;
    const { cfg } = delivery;
    const summary = `原始材料柜 · 板厚 ${cfg.thicknessMm.toFixed(1)} mm · ${cfg.folds ? '带折边' : '无折边'} · 待工程拆件`;
    const { totalCount } = addConfigItem({
      kind: 'sheet', title: '镀锌板书架', summary,
      priceText: '待工程拆件与报价', cfg,
    });
    showToast(`已加入配置清单（当前共 ${totalCount} 件）· ${summary}`);
  },
  onExportModel: async () => {
    const delivery = await requireDeliverySnapshot('sheet');
    if (!delivery?.product?.group || delivery.product.group.name !== 'GalvanizedCabinet') {
      if (delivery) showToast('当前环境无法导出 3D 模型');
      return;
    }
    try {
      const name = await exportModel(delivery.product, 'sheet', delivery.cfg);
      showToast(`深化 3D 模型已导出 · ${name}`);
    } catch (err) {
      console.error('[MEKIT] detailed sheet GLB export failed:', err);
      showToast('深化模型导出失败，请重试');
    }
  },
  onExportOriginal: async () => {
    try {
      const name = await downloadOriginalSheetGlb();
      showToast(`原始 3D 模型已下载 · ${name}`);
    } catch (err) {
      console.error('[MEKIT] original sheet GLB export failed:', err);
      showToast('原始模型下载失败，请重试');
    }
  },
};

const hangerActions = {
  onPrint: makePrintAction('hanger'),
  onAdd: async () => {
    const delivery = await requireDeliverySnapshot('hanger');
    if (!delivery) return;
    const { cfg, stats } = delivery;
    const p = `¥ ${calcHangerPrice(cfg, stats).toLocaleString('zh-CN')}`;
    const summary = cfg.style === 'atelier'
      ? `原木水磨石 ${cfg.width.toFixed(2)}×${cfg.depth.toFixed(2)} m · ${ATELIER_MODULES[cfg.drawers]}`
      : `光轴抽屉柜 ${cfg.width.toFixed(2)}×${cfg.depth.toFixed(2)} m · ${cfg.drawers} 抽屉`;
    const { totalCount } = addConfigItem({
      kind: 'hanger',
      title: '挂衣架',
      summary,
      priceText: p,
      cfg,
    });
    showToast(`已加入配置清单（当前共 ${totalCount} 件）· ${summary} · ${p}`);
  },
  onExport: async () => {
    const delivery = await requireDeliverySnapshot('hanger');
    if (!delivery) return;
    const { cfg, stats: s } = delivery;
    downloadCutlist(cfg, s, 'hanger');
    showToast(`采购清单 XLSX 已导出 · ${s.cutList.length} 项下料`);
  },
  onExportModel: async () => {
    const delivery = await requireDeliverySnapshot('hanger');
    if (!delivery?.product?.group) {
      if (delivery) showToast('当前环境无法导出 3D 模型');
      return;
    }
    try {
      const name = await exportModel(delivery.product, 'hanger', delivery.cfg);
      showToast(`3D 模型已导出 · ${name}`);
    } catch (err) {
      console.error('[ALU] hanger model export failed:', err);
      showToast('模型导出失败,请重试');
    }
  },
};

// ---- 产品挂载 ----
// 原封 panel.js 的根节点 click 监听器无法通过 dispose 解绑；型材面板必须挂到
// mountActiveProduct 创建的独立容器，并在切换时摘除该容器，不能只清空子节点。
hangerActions.onExportCsv = async () => {
  const delivery = await requireDeliverySnapshot('hanger');
  if (!delivery) return;
  const { cfg, stats } = delivery;
  downloadCutlist(cfg, stats, 'hanger', 'csv');
  showToast('挂衣架采购清单 CSV 已导出');
};

function mountActiveProduct() {
  manufacturingAssistant?.dispose();
  manufacturingAssistant = null;
  if (panel && typeof panel.dispose === 'function') panel.dispose();
  panelRoot.innerHTML = '';
  hotspotLayer.style.display = productKind === 'profile' ? '' : 'none';
  hotspots?.setHidden(productKind !== 'profile');
  if (productKind === 'rod') {
    setInstallSteps(INSTALL_STEPS_ROD);
    panel = createRodPanel(panelRoot, rodActions);
    if (webglFailed) { syncRodStatsOnly(); mountStatsOnlySnapshot('rod', rodStore.get(), panel.lastStats); }
    else { rebuildRod({ isEntrance: true }); if (rodCurrent && !scene.children.includes(rodHandles.group)) scene.add(rodHandles.group); }
  } else if (productKind === 'cart') {
    setInstallSteps(INSTALL_STEPS_CART);
    panel = createCartPanel(panelRoot, cartActions);
    if (webglFailed) { syncCartStatsOnly(); mountStatsOnlySnapshot('cart', cartStore.get(), panel.lastStats); }
    else rebuildCart({ isEntrance: true });
    if (rodHandles?.group.parent) scene.remove(rodHandles.group);
  } else if (productKind === 'crates') {
    setInstallSteps(INSTALL_STEPS_CRATES);
    panel = createCratesPanel(panelRoot, cratesActions);
    if (webglFailed) { syncCratesStatsOnly(); mountStatsOnlySnapshot('crates', cratesStore.get(), panel.lastStats); }
    else rebuildCrates({ isEntrance: true });
    if (rodHandles?.group.parent) scene.remove(rodHandles.group);
  } else if (productKind === 'woodcart') {
    setInstallSteps(INSTALL_STEPS_WOODCART);
    panel = createWoodCartPanel(panelRoot, woodcartActions);
    if (webglFailed) { syncWoodCartStatsOnly(); mountStatsOnlySnapshot('woodcart', woodcartStore.get(), panel.lastStats); }
    else rebuildWoodCart({ isEntrance: true });
    if (rodHandles?.group.parent) scene.remove(rodHandles.group);
  } else if (productKind === 'sheet') {
    panel = createSheetPanel(panelRoot, sheetActions);
    if (webglFailed) { syncSheetStatsOnly(); mountStatsOnlySnapshot('sheet', sheetStore.get(), panel.lastStats); }
    else rebuildSheet({ isEntrance: true });
    if (rodHandles?.group.parent) scene.remove(rodHandles.group);
  } else if (productKind === 'books' || productKind === 'table') {
    setInstallSteps(INSTALL_STEPS_BOOKSHELF);
    panel = createBookshelfPanel(panelRoot,
      productKind === 'table' ? tableActions : bookActions,
      { kind: productKind, store: productKind === 'table' ? tableStore : bookshelfStore });
    if (webglFailed) {
      syncBooksStatsOnly();
      mountStatsOnlySnapshot(productKind, (productKind === 'table' ? tableStore : bookshelfStore).get(),
        panel.lastStats);
    } else rebuildBooks({ isEntrance: true });
    if (rodHandles?.group.parent) scene.remove(rodHandles.group);
  } else if (productKind === 'hanger') {
    setInstallSteps(INSTALL_STEPS_HANGER);
    panel = createHangerPanel(panelRoot, hangerActions);
    if (webglFailed) { syncHangerStatsOnly(); mountStatsOnlySnapshot('hanger', hangerStore.get(), panel.lastStats); }
    else rebuildHanger({ isEntrance: true });
    if (rodHandles?.group.parent) scene.remove(rodHandles.group);
  } else {
    setInstallSteps(INSTALL_STEPS);
    const profileRoot = document.createElement('div');
    profileRoot.className = 'panel-product';
    panelRoot.appendChild(profileRoot);
    const inner = withAssemblyDimensions(createPanel(profileRoot, profileActions), profileRoot);
    decoratePanel(profileRoot, { onPrint: () => profileActions.onPrint() }); // 分区标题/行布局/打印按钮（panel.js 原封，装饰在接线层注入）
    manufacturingAssistant = mountManufacturingAssistant(profileRoot, {
      getConfig: () => store.get(),
      setConfig: (patch) => store.set(patch),
      getSnapshot: () => waitForDeliverySnapshot('profile'),
      isCurrent: (snapshot) => productKind === 'profile' &&
        snapshot?.revision === deliveryRevision('profile') &&
        deliverySnapshots.get('profile') === snapshot &&
        (!snapshot.product?.group || active()?.group === snapshot.product.group),
    });
    const disposeInner = inner.dispose;
    inner.dispose = () => {
      disposeInner?.();
      profileRoot.remove();
    };
    panel = inner;
    syncPriceNote();
    if (webglFailed) { syncStatsOnly(); mountStatsOnlySnapshot('profile', store.get(), panel.lastStats); }
    else rebuild({ isEntrance: true });
    if (rodHandles?.group.parent) scene.remove(rodHandles.group);
  }
  dimObstacleDirty = true; // 切换后读数卡/浮层几何变化，标注避让缓存置脏
  // 产品切换转场：面板内容 55ms 错峰淡入上浮（WAAPI 一次性动画，不占常驻 rAF；
  // 衔接 3D 侧 900ms flyTo，消除「面板瞬切 vs 相机飞行」的节奏割裂）
  if (panelRoot.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    [...panelRoot.children].forEach((el, i) => {
      el.animate(
        [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
        { duration: 280, delay: Math.min(i * 55, 440), easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' }
      );
    });
  }
}

// ---- 产品切换 tab 组（三分支持 #rod / #cart URL 直达）----
const productTabs = document.getElementById('product-tabs');
function unloadAll() {
  if (current) { scene.remove(current.group); current.dispose(); current = null; }
  if (rodCurrent) { scene.remove(rodCurrent.group); rodCurrent.dispose(); rodCurrent = null; }
  if (cartCurrent) { scene.remove(cartCurrent.group); cartCurrent.dispose(); cartCurrent = null; }
  if (cratesCurrent) { scene.remove(cratesCurrent.group); cratesCurrent.dispose(); cratesCurrent = null; }
  if (woodCartCurrent) { scene.remove(woodCartCurrent.group); woodCartCurrent.dispose(); woodCartCurrent = null; }
  if (hangerCurrent) { scene.remove(hangerCurrent.group); hangerCurrent.dispose(); hangerCurrent = null; }
  if (booksCurrent) { scene.remove(booksCurrent.group); booksCurrent.dispose(); booksCurrent = null; }
  ++sheetLoadVersion; // 异步加载完成时禁止把已离开的书架重新挂入场景
  if (sheetCurrent) { scene.remove(sheetCurrent.group); sheetCurrent.dispose(); sheetCurrent = null; }
}
function syncSwitchLabel() {
  productTabs.querySelectorAll('button').forEach(b => {
    const on = b.dataset.kind === productKind;
    b.classList.toggle('on', on);
    if (on) {
      b.setAttribute('aria-selected', 'true');
      b.tabIndex = 0; // roving tabindex：仅激活项可 Tab 聚焦
      b.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    } else {
      b.setAttribute('aria-selected', 'false');
      b.tabIndex = -1;
    }
  });
}
// 产品深链分享 meta：随 tab 切换更新 og:title / og:description / document.title
// （抓取器不执行 JS，分享落地页仍以 index.html 静态 OG 为准；此处改善应用内与动态标签场景）
const SHARE_META = {
  profile: ['工业铝型材置物架', '逐层逐跨自由规划，实时算料报价，一键导出算料单与 3D 模型。'],
  rod: ['光轴展架', '双光轴立柱移动展示架：海报画面、镀锌背板与滚轮底盘，展陈更轻盈。'],
  books: ['光轴书架', '铬管框架阅读装置：斜面展板逐层陈列，交叉拉索张紧，木箱脚轮基座。'],
  table: ['阅读长桌', '连续实木台面、光轴承托框架与可选玻璃展示副层板。'],
  sheet: ['镀锌板书架', 'MEKIT 设计系统第八类结构：真实 Rhino GLB 材料柜原型，板材构造与折边后续参数化。'],
  cart: ['移动边几', '光轴 + 玻璃/亚克力台面的极简移动边几，小空间随手移动。'],
  crates: ['周转箱架', '2040 铝架 + 抽拉式物流周转箱：层数可调、箱色自由搭配，满载可推行。'],
  woodcart: ['光轴木展车', '光轴 + 胶合板移动展车：洞洞板展墙、层板与顶台板、卡片挂杆与顶部挂架。'],
  hanger: ['光轴挂衣架', '两种样式：光轴抽屉柜移动挂衣架 / 原木水磨石挂衣架（藤编搁板 + 抽屉柜与收纳箱）。'],
};
function updateShareMeta(kind) {
  const [title, desc] = SHARE_META[kind] || SHARE_META.profile;
  document.title = 'MEKIT · ' + title;
  for (const [sel, attr, val] of [
    ['meta[property="og:title"]', 'content', 'MEKIT · ' + title],
    ['meta[property="og:description"]', 'content', desc],
    ['meta[name="description"]', 'content', desc],
  ]) {
    document.querySelector(sel)?.setAttribute(attr, val);
  }
}

function switchTo(kind) {
  if (kind === productKind) return;
  unloadAll();
  productKind = kind;
  history.replaceState(null, '', kind === 'profile' ? '#' : '#' + kind);
  updateShareMeta(kind);
  // store 查表（与 PRODUCT_SUBS 同源，新增产品只需登记一处）
  const sub = PRODUCT_SUBS.find(p => p.kind === productKind);
  persist(productKind, PRODUCT_STORES[productKind].get());
  syncSwitchLabel();
  mountActiveProduct();
  if (anims?.exploded) {
    const act = active();
    if (act?.groups) anims.explode(act.groups, true);
  }
  applyExplodeAux(!webglFailed && !!anims.exploded);
  if (!webglFailed) {
    const vp = anims.viewPos('iso', active().bounds);
    anims.flyTo(vp.pos, vp.tgt, 900);
  }
  window.__ALU_INVALIDATE && window.__ALU_INVALIDATE();
}
productTabs.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-kind]');
  if (btn) switchTo(btn.dataset.kind);
});
// 键盘导航（WAI-ARIA tabs 模式）：方向键移动并激活，Home/End 跳两端
productTabs.addEventListener('keydown', (e) => {
  const tabs = [...productTabs.querySelectorAll('button[data-kind]')];
  const idx = tabs.findIndex((b) => b === document.activeElement);
  if (idx === -1) return;
  let next = null;
  if (e.key === 'ArrowRight') next = tabs[(idx + 1) % tabs.length];
  else if (e.key === 'ArrowLeft') next = tabs[(idx - 1 + tabs.length) % tabs.length];
  else if (e.key === 'Home') next = tabs[0];
  else if (e.key === 'End') next = tabs[tabs.length - 1];
  if (next) {
    e.preventDefault();
    next.focus();
    switchTo(next.dataset.kind);
  }
});
syncSwitchLabel();

// 初始化配置清单系统
initConfigList((kind, cfg) => {
  const resolved = resolveProductConfig(kind, cfg);
  switchTo(resolved.kind);
  const targetStore = PRODUCT_STORES[resolved.kind];
  if (targetStore && resolved.cfg) targetStore.set(resolved.cfg);
});

// 防抖（每个 store 独立定时器，参数微调只重构终态，不触发入场动画）
const debounce = (fn, ms = 60) => {
  let t = 0;
  const delayed = () => { clearTimeout(t); t = setTimeout(fn, ms); };
  delayed.flush = () => {
    if (!t) return false;
    clearTimeout(t);
    t = 0;
    fn();
    return true;
  };
  return delayed;
};

function queueDeliveryBuild(kind) {
  deliveryRevisions.set(kind, deliveryRevision(kind) + 1);
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  const pending = { revision: deliveryRevision(kind), promise, resolve };
  pendingBuilds.set(kind, pending);
  return pending;
}

function settleDeliveryBuild(kind, pending) {
  if (pendingBuilds.get(kind) !== pending) return;
  pendingBuilds.delete(kind);
  pending.resolve();
}

// 订阅注册表：kind → { store, rebuild, statsOnly, extra }
// 新增产品只需在此登记，订阅接线（persist → rebuild → stats 兜底）自动完成，
// 杜绝「数据已写但场景不重建」的假按钮事故（2026-09-15 曾发生 crates/woodcart 漏接）。
const PRODUCT_SUBS = [
  { kind: 'profile', store, rebuild: (opts) => rebuild(opts), statsOnly: () => syncStatsOnly(), extra: () => syncPriceNote() },
  { kind: 'rod', store: rodStore, rebuild: (opts) => rebuildRod(opts), statsOnly: () => syncRodStatsOnly() },
  { kind: 'cart', store: cartStore, rebuild: (opts) => rebuildCart(opts), statsOnly: () => syncCartStatsOnly() },
  { kind: 'crates', store: cratesStore, rebuild: (opts) => rebuildCrates(opts), statsOnly: () => syncCratesStatsOnly() },
  { kind: 'woodcart', store: woodcartStore, rebuild: (opts) => rebuildWoodCart(opts), statsOnly: () => syncWoodCartStatsOnly() },
  { kind: 'hanger', store: hangerStore, rebuild: (opts) => rebuildHanger(opts), statsOnly: () => syncHangerStatsOnly() },
  { kind: 'books', store: bookshelfStore, rebuild: (opts) => rebuildBooks(opts), statsOnly: () => syncBooksStatsOnly() },
  { kind: 'table', store: tableStore, rebuild: (opts) => rebuildBooks(opts), statsOnly: () => syncBooksStatsOnly() },
  { kind: 'sheet', store: sheetStore, rebuild: (opts) => rebuildSheet(opts), statsOnly: () => syncSheetStatsOnly() },
];
for (const { kind, store: s, rebuild, statsOnly, extra } of PRODUCT_SUBS) {
  let pending = null;
  const rebuildNow = debounce(() => {
    if (pendingBuilds.get(kind) !== pending) return;
    persist(kind, s.get());
    if (productKind === kind) {
      let result;
      try {
        result = rebuild({ isEntrance: false });
      } catch (err) {
        console.error(`[MEKIT] ${kind} rebuild failed:`, err);
        showToast('配置生成失败，请重试');
        settleDeliveryBuild(kind, pending);
        return;
      }
      if (webglFailed) statsOnly();
      if (extra) extra();
      Promise.resolve(result).then(() => {
        if (webglFailed) {
          const snapshotStats = panel?.lastStats;
          if (snapshotStats) recordDeliverySnapshot(kind, s.get(), { group: null, stats: snapshotStats });
        }
        settleDeliveryBuild(kind, pending);
      }, (err) => {
        console.error(`[MEKIT] ${kind} async rebuild failed:`, err);
        settleDeliveryBuild(kind, pending);
      });
      return;
    }
    settleDeliveryBuild(kind, pending);
  }, 60);
  flushBuilds.set(kind, () => rebuildNow.flush());
  s.subscribe(() => {
    if (pending && pendingBuilds.get(kind) === pending) settleDeliveryBuild(kind, pending);
    pending = queueDeliveryBuild(kind);
    if (kind === 'profile') manufacturingAssistant?.invalidate();
    rebuildNow();
  });
}

// KV 价格表到达后重刷价格区块（覆盖全部六产品；未配置 KV 时回退内置表也会触发一次，无副作用）
onMarketRefresh(() => {
  if (panel?.lastStats) panel.updateStats(panel.lastStats);
  if (productKind === 'profile') syncPriceNote();
});

// 远端价格表不可用（KV 未配置 / 坏表被 worker 拒绝）时在品牌区露出内置基准标记，
// 避免「页面看起来正常但报价其实是旧内置表」的静默降级（2026-09-17 真实事故）。
function updatePriceSrcBadge(m) {
  const el2 = document.getElementById('price-src-badge');
  if (!el2) return;
  const remote = m && m.remoteUpdated ? `远端价格表 ${m.remoteUpdated}` : null;
  el2.textContent = remote || `内置基准价 · 更新 ${(m && m.updated) || '—'}`;
  el2.classList.toggle('fallback', !remote);
  el2.title = remote
    ? '价格表来自远端（/api/market），人工核验更新'
    : '远端价格表不可用，当前显示内置示例基准价（仅供比价参考）';
}
onMarketRefresh(updatePriceSrcBadge);

let toastTimer = 0;
function showToast(msg) {
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2400);
}

// 诊断信息一键复制：品牌区「悬停 2s（桌面）或长按 1.5s（触屏）」或点击文末按钮触发，
// 收集 __ALU_ERRORS / __ALU_READY / UA / 配置 hash，供用户把线上问题现场信息发给维护者。
// 不做远程上报（无接收端，避免死代码）。
{
  const fire = () => {
    const diag = [
      '=== MEKIT 诊断信息 ===',
      'UA: ' + navigator.userAgent,
      'URL: ' + location.href,
      'READY: ' + JSON.stringify(window.__ALU_READY || null),
      'FX: ' + JSON.stringify(window.__ALU_FX || null),
      'ERRORS: ' + JSON.stringify(window.__ALU_ERRORS || []),
      'TIME: ' + new Date().toISOString(),
    ].join('\n');
    const done = () => showToast('诊断信息已复制，请粘贴发送给维护者');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(diag).then(done).catch(() => { console.info(diag); showToast('复制失败，诊断信息已输出到控制台'); });
    } else {
      console.info(diag);
      showToast('诊断信息已输出到控制台（F12 查看）');
    }
  };
  window.__ALU_COPY_DIAG = fire;
  const brand = document.querySelector('.brand');
  if (brand) {
    brand.style.cursor = 'pointer';
    // 桌面：悬停 2s；触屏：长按 1.5s（touchstart 计时，touchend/touchcancel 取消）
    let hoverTimer = 0, touchTimer = 0;
    brand.addEventListener('mouseenter', () => { hoverTimer = setTimeout(fire, 2000); });
    brand.addEventListener('mouseleave', () => clearTimeout(hoverTimer));
    brand.addEventListener('touchstart', () => { touchTimer = setTimeout(fire, 1500); }, { passive: true });
    brand.addEventListener('touchend', () => clearTimeout(touchTimer));
    brand.addEventListener('touchcancel', () => clearTimeout(touchTimer));
  }
}


// loader 隐藏统一由「首帧渲染完成」驱动（见渲染循环 ready 分支）；
// 不再用固定 700ms 定时器（慢机闪加载层、快机白等）。8s 超时兜底见文件末尾。
function hideLoader() {
  loader.classList.add('hide');
  setTimeout(() => { loader.style.display = 'none'; }, 450);
}

// ---- 渲染循环（按需渲染：静止时零 GPU 负载，只有交互/动画/自动旋转时才出帧）----
if (webglFailed) {
  // WebGL 失败后仍可使用算料；不能一直保留覆盖全屏的加载层。
  mountActiveProduct();
  hideLoader();
  showToast('3D 预览不可用，仍可配置和导出算料单');
} else {
  let frames = 0;
  let fpsTime = performance.now();
  let ready = false;
  let rafId = 0;
  let needsRender = true;       // 场景脏标记：配置变更 / 相机运动 / 尺寸变化
  let interactionActive = false; // OrbitControls 拖拽中
  let hotspotsDirty = true;     // 热点/标注需要重投影
  let captureCb = null;         // 打印快照回调（window.__ALU_CAPTURE 注入）
  let lastT = performance.now();

  // WASD/QE 键盘平移（Rhino/游戏式），输入框聚焦时不劫持
  const keys = new Set();
  const MOVE_KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e', 'shift']);
  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const k = e.key.toLowerCase();
    if (MOVE_KEYS.has(k)) keys.add(k);
    if (k === 'x' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) setXray(!xrayOn);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => keys.clear());

  const _fwd = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _mv = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  function moveByKeys(dt) {
    if (!keys.size) return false;
    camera.getWorldDirection(_fwd);
    _fwd.y = 0;
    if (_fwd.lengthSq() < 1e-6) return false;
    _fwd.normalize();
    _right.crossVectors(_fwd, UP);
    _mv.set(0, 0, 0);
    if (keys.has('w')) _mv.add(_fwd);
    if (keys.has('s')) _mv.sub(_fwd);
    if (keys.has('d')) _mv.add(_right);
    if (keys.has('a')) _mv.sub(_right);
    if (keys.has('e')) _mv.y += 1;
    if (keys.has('q')) _mv.y -= 1;
    if (_mv.lengthSq() < 1e-6) return false;
    const speed = (keys.has('shift') ? 2.2 : 0.85) * dt;
    _mv.normalize().multiplyScalar(speed);
    camera.position.add(_mv);
    controls.target.add(_mv);
    return true;
  }

  // 任何动画（tween / 相机飞行）在跑 → 请求下一帧
  const animsActive = () => anims.update() === true;

  function renderOnce() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    if (moveByKeys(dt)) { needsRender = true; hotspotsDirty = true; }
    const animActive = animsActive(); // tween 按时间推进：空闲时无 tween 为 no-op
    if (animActive || interactionActive || controls.autoRotate) needsRender = true;
    // 心跳帧：空闲时每秒至少出一帧，保证 ready 探测 / drawCalls 统计 / 长时间挂机画面自愈
    if (now - fpsTime >= 1000) needsRender = true;
    if (!needsRender && !hotspotsDirty) {
      rafId = requestAnimationFrame(renderOnce);
      return;
    }
    controls.update();
    // DOM 尺寸线/± 热点没有深度遮挡：转到产品背面时整体隐藏，避免标注像穿在背板里。
    const backView = camera.position.z < controls.target.z - 0.03;
    const auxHidden = backView || explodeAuxHidden;
    dimSvg.style.opacity = auxHidden ? '0' : '';
    hotspotLayer.style.display = auxHidden ? 'none' : '';
    // 层板 LOD：远景（视距超阈值）用板条纹理整板替换亚像素板条几何（根治摩尔纹）。
    // stripsLOD 仅 GLB 模式生成；爆炸态两组都保留各自偏移，可见性切换独立于爆炸。
    // 在实际渲染前确定 LOD，防止距离跨阈值后一帧才切换。
    const a = active();
    if (a && productKind === 'profile' && a.groups?.stripsLOD) {
      const camDist = camera.position.distanceTo(controls.target);
      window.__ALU_CAM_DIST = +camDist.toFixed(2); // QA：实测视距
      const far = camDist > 4.5;
      if (a.groups.strips.visible === far) {
        a.groups.strips.visible = !far;
        a.groups.stripsLOD.visible = far;
      }
    }
    postfx.render();
    // 打印报告快照：渲染后同一任务内同步抓帧（无 preserveDrawingBuffer 时合成前抓取有效）
    if (captureCb) {
      const cb = captureCb;
      captureCb = null;
      try { cb(canvas.toDataURL('image/jpeg', 0.88)); } catch { cb(null); }
    }
    if (a && !backView) {
      if (a.assemblyExtent) center.fromArray(a.assemblyExtent.center);
      else center.set(0, 0, 0);
      dims.update(a.dimensionBounds || a.stats?.envelope || a.bounds, center);
      nudgeDimLabels();
      if (productKind === 'profile') hotspots.sync();
      else rodHandles.sync();
    } else if (a && productKind !== 'profile') {
      rodHandles.sync();
    }
    hotspotsDirty = false;
    needsRender = false;

    frames++;
    const t = performance.now();
    if (t - fpsTime >= 1000) {
      frames = 0;
      fpsTime = t;
      if (!ready) {
        ready = true;
        hideLoader();
        window.__ALU_READY = { drawCalls: renderer.info.render.calls, tris: renderer.info.render.triangles };
        console.info('[ALU] ready', window.__ALU_READY);
        setTimeout(() => maybeStartTour(), 900); // 首访 5 步引导（localStorage 一次）
      }
    }
    rafId = requestAnimationFrame(renderOnce);
  }

  // 交互打脏：拖拽 / 缩放 / 平移
  controls.addEventListener('start', () => { interactionActive = true; });
  controls.addEventListener('end', () => { interactionActive = false; needsRender = true; });
  controls.addEventListener('change', () => { needsRender = true; hotspotsDirty = true; });
  window.addEventListener('resize', () => {
    needsRender = true;
    const el = canvas.parentElement;
    if (postfx && el) postfx.setSize(el.clientWidth, el.clientHeight);
  });

  // 对外暴露：配置变更后调用（rebuild / rebuildRod 内部已调用）
  function invalidateView() { needsRender = true; hotspotsDirty = true; }
  window.__ALU_INVALIDATE = invalidateView;
  // 打印报告用：请求下一渲染帧同步抓取 canvas（dataURL）；WebGL 不可用时不存在
  window.__ALU_CAPTURE = (cb) => { captureCb = cb; needsRender = true; hotspotsDirty = true; };
  // QA：读取实际展示出来的支撑点数量，以及当前相机的真实投影类型
  window.__ALU_SUPPORTS = () => ({
    ...(active()?.stats?.supports || {}),
    markerCount: supportMarkers?.pointCount || 0,
    visible: !!supportMarkers?.group.visible,
  });
  window.__ALU_PROJECTION = () => camera.isOrthographicCamera ? 'orthographic' : 'perspective';
  window.__ALU_CAMERA_TARGET = () => controls.target.toArray();
  // QA 用：读取当前产品装配的场景侧规模（与渲染路径无关，后期链下同样有效）
  window.__ALU_STATS = () => {
    const root = active();
    let meshes = 0, instances = 0, triangles = 0;
    if (root && root.group) root.group.traverse((o) => {
      if (o.isInstancedMesh) { meshes++; instances += o.count; }
      else if (o.isMesh) { meshes++; }
    });
    return { meshes, instances, triangles, drawCalls: renderer.info.render.calls, frameTris: renderer.info.render.triangles };
  };
  // QA 调试：暴露当前产品 group，供浏览器端逐 mesh 包围盒核查（对抗性审查用）
  window.__ALU_GROUP = () => active()?.group || null;
  // QA / 素材：静止机位（细节特写、OG 分享图），参数为世界坐标 [x,y,z]；fov 可选（度）
  window.__ALU_VIEW = (pos, tgt, fov, opts) => {
    controls.autoRotate = false;
    // OG/轴测机位：窄视角 + 远机位需突破 maxDistance 钳制（仅 QA/OG 工具传 opts，常规会话不受影响）
    if (opts && opts.noClamp) { controls.maxDistance = 200; controls.minDistance = 0.01; }
    if (fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.position.set(pos[0], pos[1], pos[2]);
    controls.target.set(tgt[0], tgt[1], tgt[2]);
    controls.update();
    invalidateView();
  };

  loader.textContent = '正在生成骨架 …';
  mountActiveProduct();
  // QA 直达:#rod/side 或 #rod/front 时用对应静止视角替代入场动画
  const viewMatch = location.hash.startsWith('#node')
    ? [null, 'node']
    : location.hash.match(/^#(?:rod|books|table|sheet|cart|crates|woodcart|hanger|profile)\/([a-z]+)/);
  if (viewMatch) {
    const vp = anims.viewPos(viewMatch[1], active().bounds);
    camera.position.copy(vp.pos);
    controls.target.copy(vp.tgt);
  } else {
    anims.intro(active().bounds);
  }
  renderOnce();
}

// ---- 兑底：若 8s 后仍未就绪且页面可见，给出可操作的失败提示而非永久 loading ----
// 仅在 loader 尚未进入隐藏流程时才改写文案（headless 虚拟时间截图不误报）
setTimeout(() => {
  if (!window.__ALU_READY && !webglFailed && document.visibilityState === 'visible' && !loader.classList.contains('hide')) {
    loader.textContent = '加载超时：请改用 dist/index.html 单文件版本，或通过本地服务器（npm run dev）打开。';
  }
}, 8000);
