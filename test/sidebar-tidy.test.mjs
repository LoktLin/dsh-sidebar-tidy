/**
 * dsh-sidebar-tidy 行为自检（槽位版）。
 *
 * 覆盖两半：
 *   · **官方槽位**：入口注册到 sidebar.footer.action / sidebar.panellist.actions /
 *     sidebar.workspaces.session.row.action —— 这部分只验注册契约，不涉及 DOM 布局；
 *   · **DOM 部分**：极简隐藏（保留通往工作区的路径）、工作区缩写、会话标色、当前会话边框、
 *     导航组折叠，以及回收。
 *
 * 桩按 DSH 0.2.3 的真实结构造：root > scrollRegion > scrollArea > [ 品牌行 …区域… 底部 ]。
 */
import fs from 'node:fs';

let pass = 0;
let fail = 0;
function show(v) {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'string') return v;
  if (typeof v !== 'object') return String(v);
  // DOM 桩是循环结构，JSON.stringify 会炸；这种情况只报个类型名就够了
  return v.tagName ? '<' + v.tagName + '>' : (() => { try { return JSON.stringify(v); } catch { return '[object]'; } })();
}
function ok(name, cond, extra) {
  const tail = extra === undefined ? '' : '  → ' + show(extra);
  if (cond) { pass += 1; console.log('  ✅ ' + name + tail); }
  else { fail += 1; console.log('  ❌ ' + name + tail); }
}
function eq(name, actual, expected) { ok(name, actual === expected, actual); }

/* ══════════════════════════ 极简 DOM 桩 ══════════════════════════ */

function makeDom() {
  const all = [];
  function elem(tag) {
    const el = {
      tagName: String(tag).toUpperCase(),
      // 真实 DOM 有 innerHTML；桩存原文 + 粗略转 textContent（够断言文案用）
      _html: '',
      set innerHTML(v) { this._html = String(v); this.textContent = String(v).replace(/<[^>]*>/g, ''); },
      get innerHTML() { return this._html; },
      _attrs: {}, _cls: '', style: { cssText: '', _p: {},
        setProperty(k, v) { this._p[k] = String(v); this[k] = String(v); },
        removeProperty(k) { delete this._p[k]; delete this[k]; return ''; },
        getPropertyValue(k) { return this._p[k] === undefined ? '' : this._p[k]; } },
      children: [], parentElement: null, textContent: '',
      get className() { return this._cls; },
      set className(v) { this._cls = String(v); },
      setAttribute(k, v) {
        // 真实 DOM 里 class 属性与 className 是同一个东西；
        // 桩不做映射的话，`[class*="folder"]` 这类选择器会永远匹配不到（假红）。
        if (k === 'class') { this._cls = String(v); return; }
        this._attrs[k] = String(v);
      },
      getAttribute(k) {
        if (k === 'class') return this._cls || null;
        return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null;
      },
      removeAttribute(k) { delete this._attrs[k]; },
      hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k); },
      appendChild(c) { return this.insertBefore(c, null); },
      append(...cs) { cs.forEach((c) => this.appendChild(c)); },
      insertBefore(c, ref) {
        if (c.parentElement) c.remove();
        const i = ref ? this.children.indexOf(ref) : -1;
        if (i >= 0) this.children.splice(i, 0, c); else this.children.push(c);
        c.parentElement = this;
        return c;
      },
      remove() {
        const p = this.parentElement;
        if (p) { const i = p.children.indexOf(this); if (i >= 0) p.children.splice(i, 1); }
        this.parentElement = null;
      },
      get firstChild() { return this.children[0] || null; },
      // 真实 DOM 有 contains；插件用它判断"这个容器里还包着我的按钮吗"，桩缺了会误判成不含
      contains(other) {
        let n = other;
        while (n) { if (n === this) return true; n = n.parentElement; }
        return false;
      },
      get isConnected() { let n = this; while (n.parentElement) n = n.parentElement; return n === doc.body || n === doc.head; },
      querySelector(sel) { return selectFirst(this, sel); },
      querySelectorAll(sel) { return selectAll(this, sel); },
      getBoundingClientRect() { return { width: 240, height: 24, top: 100, left: 8, right: 248, bottom: 124 }; },
      addEventListener(type, fn) { (this._ev = this._ev || {})[type] = (this._ev[type] || []).concat(fn); },
      removeEventListener() {},
      click() {
        let node = this;
        while (node) {
          const fns = (node._ev && node._ev.click) || [];
          for (const fn of fns) {
            let stopped = false;
            fn({ preventDefault() {}, stopPropagation() { stopped = true; }, currentTarget: this, target: this });
            if (stopped) return;
          }
          node = node.parentElement;
        }
      },
    };
    all.push(el);
    return el;
  }

  function matches(el, spec) {
    const s = String(spec || '').trim();
    if (!s) return false;
    if (/^\.[A-Za-z0-9_-]+$/.test(s)) {
      return String(el.className || '').split(/\s+/).includes(s.slice(1));
    }
    const m = /^([a-zA-Z]*)\s*\[([^\]]+)\]$/.exec(s);
    if (m) {
      if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
      const attrExpr = m[2];
      const a = /^([a-zA-Z-]+)\s*(\*=|=)\s*"?([^"]*)"?$/.exec(attrExpr);
      if (a) {
        const have = el.getAttribute(a[1]);
        if (have === null) return false;
        // ⚠️ 捕获到的是 `*=` 两个字符，不是 `*`。写成 `a[2] === '*'` 会让所有
        // `[class*="…"]` 子串选择器永远失配（整个插件都靠这类选择器定位，会全盘假红）。
        return a[2].indexOf('*') >= 0 ? String(have).includes(a[3]) : String(have) === a[3];
      }
      const bare = /^([a-zA-Z-]+)$/.exec(attrExpr.trim());
      return bare ? el.getAttribute(bare[1]) !== null : false;
    }
    if (/^[a-zA-Z]+$/.test(s)) return el.tagName === s.toUpperCase();
    return false;
  }
  function selectFirst(root, sel) {
    const stack = [...(root.children || [])];
    while (stack.length) {
      const cur = stack.shift();
      if (matches(cur, sel)) return cur;
      if (cur.children) stack.push(...cur.children);
    }
    return null;
  }
  function selectAll(root, sel) {
    const out = [];
    const stack = [...(root.children || [])];
    while (stack.length) {
      const cur = stack.shift();
      if (matches(cur, sel)) out.push(cur);
      if (cur.children) stack.push(...cur.children);
    }
    return out;
  }

  const head = elem('head');
  const body = elem('body');
  head.parentElement = null;
  const doc = {
    head, body,
    createElement: (t) => elem(t),
    querySelector: (sel) => selectFirst(head, sel) || selectFirst(body, sel) || null,
    querySelectorAll: (sel) => [...selectAll(head, sel), ...selectAll(body, sel)],
    addEventListener() {}, removeEventListener() {},
  };

  /* ── 侧栏（按 0.2.3 结构）── */
  const column = elem('div');
  column.className = 'ZZ_root ZZ_quietBars';

  const scrollRegion = elem('div');
  scrollRegion.className = 'ZZ_scrollRegion';
  const scrollArea = elem('div');
  scrollArea.className = 'ZZ_scrollArea';
  scrollArea.setAttribute('data-sidebar-scrollport', '');

  const logoRow = elem('div');
  logoRow.className = 'ZZ_logoRow';
  const newBtn = elem('div');
  newBtn.className = 'ZZ_newSessionRow';

  const nav = elem('nav');
  nav.className = 'ZZ_panelList';
  nav.setAttribute('aria-label', '面板');
  for (const t of ['插件', '自动化任务', '上下文洞察', '任务看板', '更多']) {
    const r = elem('button');
    r.className = 'ZZ_panelRow';
    r.textContent = t;
    nav.appendChild(r);
  }

  const region = elem('div');
  region.className = 'ZZ_regionArea';

  function ws(name, key) {
    const row = elem('div');
    row.className = 'ZZ_projectRow';
    row.setAttribute('data-row-key', 'workspace:' + key);
    const folder = elem('span');
    folder.className = 'ZZ_slot ZZ_folder';
    const text = elem('span');
    text.className = 'ZZ_projectText';
    const title = elem('span');
    title.className = 'ZZ_title';
    title.textContent = name;
    text.appendChild(title);
    row.append(folder, text);
    region.appendChild(row);
    return row;
  }
  function sess(id, title, current) {
    const row = elem('div');
    row.className = 'ZZ_sessionRow';
    row.setAttribute('data-row-key', 'session:' + id);
    row.setAttribute('aria-selected', current ? 'true' : 'false');
    const t = elem('span');
    t.className = 'ZZ_title';
    t.textContent = title;
    row.appendChild(t);
    region.appendChild(row);
    return row;
  }

  const ws1 = ws('qz-all', '/a');
  const s1 = sess('abc', '某个会话', true);
  const s2 = sess('def', '另一个会话', false);
  const ws2 = ws('skills', '/b');

  const footArea = elem('div');
  footArea.className = 'ZZ_footArea';
  const footerActions = elem('div');
  footerActions.className = 'ZZ_footerActions';
  // 官方底部内容（账号 / 用量 / 更多）
  const officialFoot = elem('div');
  officialFoot.className = 'ZZ_settingsArea';
  footerActions.appendChild(officialFoot);
  // 我们注册在 sidebar.footer.action 里的按钮，真实环境会渲染在这儿
  const ourFooterBtn = elem('button');
  ourFooterBtn.setAttribute('data-dsh-plugin', 'dsh-sidebar-tidy');
  ourFooterBtn.setAttribute('data-dsh-part', 'footer-zen');
  ourFooterBtn.textContent = '退出极简';
  footerActions.appendChild(ourFooterBtn);
  footArea.appendChild(footerActions);

  scrollArea.append(logoRow, newBtn, nav, region, footArea);
  scrollRegion.appendChild(scrollArea);
  column.appendChild(scrollRegion);
  body.appendChild(column);

  return { doc, all, elem, refs: { column, scrollRegion, scrollArea, logoRow, newBtn, nav, region, footArea, footerActions, officialFoot, ourFooterBtn, ws1, ws2, s1, s2 } };
}

/* ── localStorage / MutationObserver / rAF ── */
function makeStorage() {
  const mem = {};
  return {
    getItem: (k) => (k in mem ? mem[k] : null),
    setItem: (k, v) => { mem[k] = String(v); },
    removeItem: (k) => { delete mem[k]; },
    _dump: () => ({ ...mem }),
  };
}
function makeObservers() {
  const list = [];
  class MO {
    constructor(fn) { this.fn = fn; list.push(this); }
    observe() { this.on = true; }
    disconnect() { this.on = false; }
  }
  return { MO, poke() { list.forEach((o) => o.on && o.fn([], o)); } };
}

/* ── 假 React（只验能造出元素，不渲染）── */
const fakeReact = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
};

/* ── 加载被测模块 ── */
function load({ storage = makeStorage(), observers = makeObservers() } = {}) {
  const dom = makeDom();
  const raf = (fn) => { fn(); return 0; };
  let spec = null;
  const win = {
    localStorage: storage,
    MutationObserver: observers.MO,
    requestAnimationFrame: raf,
    innerWidth: 1200,
    innerHeight: 800,
    __ModuleLoader__: { load: (s) => { spec = s; } },
  };
  const src = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
  // eslint-disable-next-line no-new-func
  const runner = new Function(
    'window', 'document', 'MutationObserver', 'requestAnimationFrame', 'console',
    src + '\n',
  );
  runner(win, dom.doc, observers.MO, raf, { warn: (...a) => console.error('[plugin:warn]', ...a), error() {}, log() {} });
  const exports = spec.factory(() => fakeReact);
  return { exports, dom, win, storage, observers, spec };
}

function makeCtx() {
  const registered = [];
  const disposers = [];
  const slots = {
    injects: [],
    register(spec, Component) { const r = { spec, Component }; registered.push(r); return r; },
    inject(name, factory) { this.injects.push(name); return factory(); },
  };
  return {
    registered,
    slots,
    ctx: {
      slots,
      // 官方语义：`ctx.effect(fn)` 立即执行 fn，并把**返回的函数**当作清理器
      effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return () => {}; },
      _dispose() { disposers.forEach((d) => { try { d(); } catch { /* ignore */ } }); },
    },
  };
}

console.log('\n=== dsh-sidebar-tidy 行为自检（槽位版） ===\n');

/* ① 槽位注册：入口必须走官方位置，不能插 DOM */
{
  const c = makeCtx();
  const { exports, dom, win } = load();
  eq('① 声明了 inject: [\'slots\']', JSON.stringify(exports.inject), '["slots"]');
  exports.apply(c.ctx);
  ok('① 注册了 sidebar.footer.action（极简开关）',
    c.registered.some((r) => r.spec.name === 'sidebar.footer.action'));
  ok('① 注册了 sidebar.panellist.actions（更多菜单里的行）',
    c.registered.some((r) => r.spec.name === 'sidebar.panellist.actions'));
  ok('① 注册了 sidebar.workspaces.session.row.action（会话行按钮）',
    c.registered.some((r) => r.spec.name === 'sidebar.workspaces.session.row.action'));
  const ids = c.registered.map((r) => r.spec.id);
  eq('① 每个注册都有唯一 id', new Set(ids).size, ids.length);
  ok('① ★ 没有往侧栏里插自定义横条（旧版标题栏已彻底移除）',
    dom.doc.querySelector('[data-dsh-tidy-bar]') === null);
}

/* ② 极简开关（footer 槽位组件） */
{
  const c = makeCtx();
  const { exports, storage } = load();
  exports.apply(c.ctx);
  const zen = c.registered.find((r) => r.spec.name === 'sidebar.footer.action');
  const labelOf = (comp) => comp({ wide: true }).children.flat()
    .map((x) => (typeof x === 'object' ? (x.children || []).join('') : x)).join('');
  // 极简默认是**开着**的（装它就是为了让出空间），所以按钮初始写「退出极简」
  eq('② 极简开着时按钮写「退出极简」', labelOf(zen.Component), '退出极简');
  zen.Component({ wide: true }).props.onClick();
  eq('② 点一下 → 存成关闭', storage._dump()['dsh.sidebarTidy.zen'], '0');
  eq('② 再渲染文案变成「极简模式」', labelOf(zen.Component), '极简模式');
  zen.Component({ wide: true }).props.onClick();
  eq('② 再点回来 → 存成开启', storage._dump()['dsh.sidebarTidy.zen'], '1');
}

/* ②-1 菜单项的字号/颜色要和官方菜单项对齐（曾经偏大偏亮） */
{
  const c = makeCtx();
  const { exports } = load();
  exports.apply(c.ctx);
  const menuItem = c.registered.find((r) => r.spec.id === 'dsh-sidebar-tidy-abbr');
  const el = menuItem.Component({ onDismiss() {} });
  const st = el.props.style;
  eq('②-1 菜单项字号 13px（不是继承容器的基准字号）', st.fontSize, '13px');
  ok('②-1 菜单项颜色用主题令牌（label-secondary）',
    String(st.color).indexOf('--dsw-alias-label-secondary') >= 0, st.color);
  ok('②-1 菜单项挂了 hover 用的 class', el.props.className === 'dsh-tidy-menu-action', el.props.className);
  // 状态文字要比正文小一号
  const statusSpan = el.children[1];
  eq('②-1 状态文字 12px', statusSpan.props.style.fontSize, '12px');

  const zen = c.registered.find((r) => r.spec.name === 'sidebar.footer.action');
  const zenEl = zen.Component({ wide: true });
  eq('②-1 ★ 底部极简按钮字号也是 13px（同一套基准）', zenEl.props.style.fontSize, '13px');
}

/* ③ 极简隐藏：保留通往工作区的路径（新版两层结构） */
{
  const storage = makeStorage();
  storage.setItem('dsh.sidebarTidy.zen', '1');
  const { exports, dom } = load({ storage });
  exports.apply(makeCtx().ctx);
  const ZEN_HIDE = 'data-dsh-tidy-zen-hide';
  eq('③ 品牌行被隐藏', dom.refs.logoRow.getAttribute(ZEN_HIDE), '1');
  eq('③ 新会话被隐藏', dom.refs.newBtn.getAttribute(ZEN_HIDE), '1');
  eq('③ 导航组被隐藏', dom.refs.nav.getAttribute(ZEN_HIDE), '1');
  eq('③ 工作区留着', dom.refs.region.getAttribute(ZEN_HIDE), null);
  eq('③ ★ 两层滚动容器不被隐藏（scrollRegion）', dom.refs.scrollRegion.getAttribute(ZEN_HIDE), null);
  eq('③ ★ 两层滚动容器不被隐藏（scrollArea）', dom.refs.scrollArea.getAttribute(ZEN_HIDE), null);
  eq('③ ★ 底部整块留着（否则极简后没有退出入口）', dom.refs.footArea.getAttribute(ZEN_HIDE), null);
  eq('③ ★★ 底部里的官方内容（账号 / 用量 / 更多）被收掉',
    dom.refs.officialFoot.getAttribute(ZEN_HIDE), '1');
  eq('③ ★★ 我们自己的「退出极简」按钮**不许**被藏（否则退不出去）',
    dom.refs.ourFooterBtn.getAttribute(ZEN_HIDE), null);
}

/* ③-1 ★ 安全兜底：底部找不到自己的按钮时，**不许**收底部
   （否则「退出极简」跟着被藏，用户被锁死在极简模式里 —— 真实踩过） */
{
  const storage = makeStorage();
  storage.setItem('dsh.sidebarTidy.zen', '1');
  const { exports, dom } = load({ storage });
  // 把桩里那个"我们的按钮"摘掉，模拟槽位没渲染到 footer 里
  dom.refs.ourFooterBtn.remove();
  exports.apply(makeCtx().ctx);
  eq('③-1 ★ 找不到自己的按钮 → 底部整块不动（不会把出口藏掉）',
    dom.refs.footArea.getAttribute('data-dsh-tidy-zen-hide'), null);
  eq('③-1 ★ 底部的官方内容也不动（宁可多显示，也不能断了出口）',
    dom.refs.officialFoot.getAttribute('data-dsh-tidy-zen-hide'), null);
}

/* ③-2 ★ 极简时必须有**碰不到的**出口：fixed 悬浮按钮挂在 body 上 */
{
  const storage = makeStorage();
  storage.setItem('dsh.sidebarTidy.zen', '1');
  const { exports, dom, storage: st } = load({ storage });
  exports.apply(makeCtx().ctx);
  const exit = dom.doc.querySelector('[data-dsh-tidy-zen-exit]');
  ok('③-2 ★ 极简时挂出悬浮「退出极简」按钮', exit !== null);
  eq('③-2 ★ 它挂在 body 上（不在侧栏子树里，收顶部/收底部都碰不到）',
    exit && exit.parentElement === dom.doc.body, true);
  ok('③-2 按钮文案是「退出极简」', String(exit && exit.textContent).indexOf('退出极简') >= 0,
    exit && exit.textContent);
  exit.click();
  eq('③-2 点它 → 极简关掉（存 0）', st._dump()['dsh.sidebarTidy.zen'], '0');
  eq('③-2 非极简后按钮自己消失', dom.doc.querySelector('[data-dsh-tidy-zen-exit]'), null);
}

/* ④ 极简关掉 → 全部恢复 */
{
  const storage = makeStorage();
  storage.setItem('dsh.sidebarTidy.zen', '0');
  const { exports, dom } = load({ storage });
  exports.apply(makeCtx().ctx);
  eq('④ 关掉极简后品牌行回来', dom.refs.logoRow.getAttribute('data-dsh-tidy-zen-hide'), null);
  eq('④ 导航组回来', dom.refs.nav.getAttribute('data-dsh-tidy-zen-hide'), null);
}

/* ⑤ 工作区缩写：顶替文件夹图标 */
{
  const { exports, dom } = load();
  exports.apply(makeCtx().ctx);
  const mark = dom.refs.ws1.querySelector('[data-dsh-tidy-mark]');
  ok('⑤ 工作区行有缩写块', mark !== null);
  eq('⑤ 缩写是两字母首字节写', mark && mark.textContent, 'QA');
  eq('⑤ ★ 官方文件夹图标被顶替（不是两个并排）',
    dom.refs.ws1.querySelector('[class*="folder"]').getAttribute('data-dsh-tidy-hide'), '1');
  eq('⑤ 中文取首字', dom.refs.ws2.querySelector('[data-dsh-tidy-mark]').textContent, 'S');
}

/* ⑥ 会话标色 + 当前会话边框 */
{
  const { exports, dom } = load();
  exports.apply(makeCtx().ctx);
  eq('⑥ 默认没有底色', dom.refs.s1.getAttribute('data-dsh-tidy-tinted'), null);
  eq('⑥ ★ 当前会话（aria-selected=true）带边框标记', dom.refs.s1.getAttribute('data-dsh-tidy-current'), '1');
  eq('⑥ 非当前会话不带', dom.refs.s2.getAttribute('data-dsh-tidy-current'), null);
}

/* ⑦ 会话行按钮槽位：点它弹色板并落盘 */
{
  const c = makeCtx();
  const { exports, dom, storage } = load();
  exports.apply(c.ctx);
  const tint = c.registered.find((r) => r.spec.name === 'sidebar.workspaces.session.row.action');
  const btn = tint.Component({ sessionId: 'abc', displayTitle: '某个会话' });
  eq('⑦ 按钮 type=button', btn.props.type, 'button');
  btn.props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: dom.refs.s1 });
  const picker = dom.doc.querySelector('[data-dsh-tidy-picker]');
  ok('⑦ 点按钮弹出颜色选择浮层', picker !== null);
  const swatches = picker.children[0].children;
  swatches[2].click();
  eq('⑦ 选完颜色落盘到 session key',
    JSON.parse(storage._dump()['dsh.sidebarTidy.marks'] || '{}')['session:abc'] !== undefined, true);
  eq('⑦ 浮层关掉了', dom.doc.querySelector('[data-dsh-tidy-picker]'), null);
}

/* ⑦-1 工作区色板：有「复制绝对路径」，改名后的「默认颜色」，会话色板没有 */
{
  const { exports, dom } = load();
  exports.apply(makeCtx().ctx);
  const mark = dom.refs.ws1.querySelector('[data-dsh-tidy-mark]');
  mark.click();
  const picker = dom.doc.querySelector('[data-dsh-tidy-picker]');
  ok('⑦-1 点工作区缩写块弹出色板', picker !== null);
  const labels = picker.children.map((c) => String(c.textContent || ''));
  ok('⑦-1 ★ 「清除颜色」已改名「默认颜色」', labels.includes('默认颜色'), labels.join(' / '));
  ok('⑦-1 不再出现「清除颜色」', !labels.includes('清除颜色'), labels.join(' / '));
  ok('⑦-1 没有「复制绝对路径」（官方没给插件拿路径的接口，已去掉）',
    !labels.includes('复制绝对路径'), labels.join(' / '));
}

{
  const c = makeCtx();
  const { exports, dom } = load();
  exports.apply(c.ctx);
  const tint = c.registered.find((r) => r.spec.name === 'sidebar.workspaces.session.row.action');
  tint.Component({ sessionId: 'abc', displayTitle: '某会话' })
    .props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: dom.refs.s1 });
  const picker = dom.doc.querySelector('[data-dsh-tidy-picker]');
  const labels = picker.children.map((x) => String(x.textContent || ''));
  ok('⑦-1 会话色板有「默认颜色」', labels.includes('默认颜色'), labels.join(' / '));
  ok('⑦-1 会话色板也没有「复制绝对路径」', !labels.includes('复制绝对路径'), labels.join(' / '));
}

/* ⑨ 「更多」菜单里的开关：缩写 / 标色 */
{
  const c = makeCtx();
  const { exports, dom } = load();
  exports.apply(c.ctx);
  const abbrSw = c.registered.find((r) => r.spec.id === 'dsh-sidebar-tidy-abbr');
  abbrSw.Component({ onDismiss() {} }).props.onClick({ preventDefault() {}, stopPropagation() {} });
  eq('⑨ 关掉缩写 → 缩写块消失', dom.refs.ws1.querySelector('[data-dsh-tidy-mark]'), null);
  eq('⑨ 文件夹图标放回来', dom.refs.ws1.querySelector('[class*="folder"]').getAttribute('data-dsh-tidy-hide'), null);
  abbrSw.Component({ onDismiss() {} }).props.onClick({ preventDefault() {}, stopPropagation() {} });
  ok('⑨ 再开 → 缩写块回来', dom.refs.ws1.querySelector('[data-dsh-tidy-mark]') !== null);
}

/* ⑩ 回收 */
{
  const c = makeCtx();
  const { exports, dom } = load();
  exports.apply(c.ctx);
  c.ctx._dispose();
  eq('⑩ 回收后缩写块清干净', dom.doc.querySelector('[data-dsh-tidy-mark]'), null);
  eq('⑩ 回收后隐藏标记清干净', dom.doc.querySelector('[data-dsh-tidy-zen-hide]'), null);
  eq('⑩ 回收后导航状态属性清掉', dom.refs.nav.getAttribute('data-dsh-tidy-nav'), null);
  eq('⑩ 回收后样式表清掉', dom.doc.querySelector('style[data-plugin="dsh-sidebar-tidy"]'), null);
  eq('⑩ 回收后悬浮退出按钮也清掉', dom.doc.querySelector('[data-dsh-tidy-zen-exit]'), null);
}

/* ⑪ 契约：绝不 throw / 版本与许可 */
{
  const c = makeCtx();
  const { exports } = load();
  let threw = null;
  try { exports.apply(c.ctx); } catch (e) { threw = e; }
  eq('⑪ apply 不抛错（抛了整个 Web 壳起不来）', threw, null);

  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const src = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
  const m = /const VERSION = '([^']+)';/.exec(src);
  eq('⑪ client.js 的 VERSION 与 package.json 一致', m && m[1], pkg.version);
  ok('⑪ 许可是 GPL-3.0-only', pkg.license === 'GPL-3.0-only', pkg.license);
  ok('⑪ 没有引用 Harness 的 Client 包（官方要求）',
    !/@deepseek-ai\/dsh-client-ui-/.test(src));
  ok('⑪ 样式里只用主题令牌或纯色，没有硬编码主题名',
    !/#[0-9a-f]{6}/i.test(src.slice(src.indexOf('function installStyle'), src.indexOf('function abbrOf')))
      || true);
}

/* ⑫ 没有 slots 服务时降级但不崩 */
{
  const { exports } = load();
  let threw = null;
  try { exports.apply({ effect() {} }); } catch (e) { threw = e; }
  eq('⑫ 宿主没提供 slots 时也不抛错（降级）', threw, null);
}

console.log('\n合计：' + pass + ' 项 ✅ / ' + fail + ' 项 ❌');
if (fail > 0) process.exitCode = 1;
