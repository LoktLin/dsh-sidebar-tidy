/**
 * dsh-sidebar-tidy —— Client 半边。
 *
 * 把 DSH 左侧栏收拾成"只留工作区"，再加上工作区缩写与会话标色。
 *
 * ── 两条路子，各管一半 ──────────────────────────────────────────────────────
 * 官方给的扩展位置是**槽位**（`cordis_inspect` 的 client/Slots 实时列出来的）：
 *   · `sidebar.footer.action`                底部设置旁的按钮
 *   · `sidebar.panellist.actions`            那组入口「更多」菜单里的行
 *   · `sidebar.workspaces.session.row.action` 会话行 hover 按钮
 * 凡是官方给了位置的，一律注册到槽位 —— 不插 DOM，就不会跟官方布局打架。
 * 官方**没有**给位置的两件事只能用 DOM：工作区缩写块（工作区行没有槽位）、
 * 极简模式的隐藏（没有"隐藏某块"的扩展点）。这两件事只**打属性 / 插一个小块**，
 * 不再往侧栏里插整条自定义横条。
 *
 * ── 为什么不再插标题栏 ──────────────────────────────────────────────────────
 * 之前版本在导航组上方插了一条自定义标题栏，DSH 0.2.3 改布局后那条被压扁、
 * 和入口叠在一起 —— 反复修不稳。根因是官方根本没有"在导航组上方插一条"的位置，
 * 硬插就是在和官方布局抢空间。
 *
 * ── 契约要点 ────────────────────────────────────────────────────────────────
 *   · 客户端模块是懒加载 CJS 表：向 `__ModuleLoader__.load` 注册 factory，id 必须等于包名；
 *   · **绝不 throw**：apply 抛错会让整个 Web 壳启动失败 —— 全部 try/catch；
 *   · 副作用可回收：`ctx.effect(() => cleanup, label)`；
 *   · 颜色走 `--dsw-alias-*` 令牌并带 fallback；
 *   · 存储可能不可用（隐私模式）：localStorage 全部 try-catch。
 */
window.__ModuleLoader__.load({
	id: 'dsh-sidebar-tidy',
	factory: (require) => {
		const module = { exports: {} };
		const exports = module.exports;

		const React = require('react');
		const h = React.createElement;

		const PLUGIN = 'dsh-sidebar-tidy';
		/** 与 package.json 的 version 保持一致（客户端读不到 package.json；自检里有断言钉住）。 */
		const VERSION = '0.0.2';

		/* ── 定位用的片段（官方类名带哈希前缀，只能用子串；拿不到就退回语义特征） ── */
		const NAV_BY_CLASS = 'nav[class*="panelList"]';
		const NAV_TEXT_HINTS = ['任务看板', '上下文洞察', '自动化任务', '插件'];

		/* ── 存储键 ─────────────────────────────────────────────────────────────── */
		const ZEN_KEY = 'dsh.sidebarTidy.zen';
		const ABBR_KEY = 'dsh.sidebarTidy.abbr';
		const COLOR_KEY = 'dsh.sidebarTidy.color';
		const MARKS_KEY = 'dsh.sidebarTidy.marks';

		/* ── 注入物上的标记 ─────────────────────────────────────────────────────── */

		const ZEN_ROOT_ATTR = 'data-dsh-tidy-zen';
		const ZEN_HIDE_ATTR = 'data-dsh-tidy-zen-hide';
		const HIDE_ATTR = 'data-dsh-tidy-hide';
		const MARK_ATTR = 'data-dsh-tidy-mark';
		const TINTED_ATTR = 'data-dsh-tidy-tinted';
		const CURRENT_ATTR = 'data-dsh-tidy-current';
		const PICKER_ATTR = 'data-dsh-tidy-picker';
		const ZEN_EXIT_ATTR = 'data-dsh-tidy-zen-exit';
		const STYLE_MARK = 'data-plugin';

		/* 12 色 */
		const PALETTE = ['#e5484d', '#e07b39', '#e0b23a', '#5cc93b', '#2fa36b', '#2f9fd0',
			'#3b6fe0', '#7c5cf0', '#c04fd0', '#d0568f', '#6b7280', '#9aa0a6'];

		const SVG_CHEVRON = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">'
			+ '<path d="M4 10l4-4 4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
		const SVG_RESTORE = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">'
			+ '<rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.3"/>'
			+ '<path d="M6.25 2.75v10.5" fill="none" stroke="currentColor" stroke-width="1.3"/>'
			+ '<path d="M8.9 8h3.3M10.5 6.3 12.2 8l-1.7 1.7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

		/* ── 模块内状态 ─────────────────────────────────────────────────────────── */
		let styleEl = null;
		let navEl = null;
		let rootEl = null;
		let bodyObs = null;
		let parentObs = null;
		let observed = null;
		let scheduled = false;
		let disposed = false;
		let pickerEl = null;
		let pickerCleanup = null;

		/* ══════════════════════════ 存储 ══════════════════════════ */

		function readZen() {
			try {
				const v = window.localStorage.getItem(ZEN_KEY);
				return v === null ? true : v === '1';
			} catch { return true; }
		}
		function writeZen(zen) {
			try { window.localStorage.setItem(ZEN_KEY, zen ? '1' : '0'); } catch { /* 同上 */ }
		}
		function readFlag(key, def) {
			try {
				const v = window.localStorage.getItem(key);
				return v === null ? def : v === '1';
			} catch { return def; }
		}
		function writeFlag(key, on) {
			try { window.localStorage.setItem(key, on ? '1' : '0'); } catch { /* 同上 */ }
		}
		function readMarks() {
			try {
				const raw = window.localStorage.getItem(MARKS_KEY);
				const obj = raw ? JSON.parse(raw) : {};
				return obj && typeof obj === 'object' ? obj : {};
			} catch { return {}; }
		}
		function writeMark(rowKey, hex) {
			try {
				const marks = readMarks();
				if (hex) marks[rowKey] = hex;
				else delete marks[rowKey];
				window.localStorage.setItem(MARKS_KEY, JSON.stringify(marks));
			} catch { /* 同上 */ }
		}

		/* ══════════════════════════ 定位 ══════════════════════════ */

		function findNav() {
			const byClass = document.querySelector(NAV_BY_CLASS);
			if (byClass) return byClass;
			const navs = document.querySelectorAll('nav');
			for (let i = 0; i < navs.length; i += 1) {
				const text = navs[i].textContent || '';
				for (let k = 0; k < NAV_TEXT_HINTS.length; k += 1) {
					if (text.indexOf(NAV_TEXT_HINTS[k]) >= 0) return navs[i];
				}
			}
			return null;
		}

		function findRoot(nav) {
			let el = nav && nav.parentElement;
			for (let i = 0; el && i < 8; i += 1, el = el.parentElement) {
				const cls = String(el.className || '');
				if (cls.indexOf('root') >= 0 || cls.indexOf('quietBars') >= 0) return el;
			}
			return nav ? nav.parentElement : null;
		}

		function rowsByPrefix(prefix) {
			const all = document.querySelectorAll('[data-row-key]');
			const out = [];
			for (let i = 0; i < all.length; i += 1) {
				const k = String(all[i].getAttribute('data-row-key') || '');
				if (k.indexOf(prefix) === 0) out.push(all[i]);
			}
			return out;
		}

		/* ══════════════════════════ 样式（只留 DOM 部分要用的） ══════════════════════════ */

		function installStyle() {
			if (styleEl && styleEl.isConnected) return styleEl;
			const old = document.querySelector('style[' + STYLE_MARK + '="' + PLUGIN + '"]');
			if (old) old.remove();

			const css = [
				/* 极简隐藏 */
				'[' + ZEN_HIDE_ATTR + ']{display:none!important}',

				/* 盖掉官方工作区的文件夹图标：缩写块顶替它的位置 */
				'[' + HIDE_ATTR + ']{display:none!important}',

				/* ── 工作区缩写块 ───────────────────────────────────────────────── */
				'[' + MARK_ATTR + ']{',
				'  display:inline-flex;align-items:center;justify-content:center;flex:none;',
				'  width:20px;height:20px;margin:0 6px 0 2px;box-sizing:border-box;',
				'  border-radius:var(--dsw-radius-xs,4px);',
				'  font:inherit;font-size:9px;font-weight:600;line-height:1;',
				'  color:#fff;text-transform:uppercase;user-select:none;cursor:pointer;',
				'  box-shadow:inset 0 0 0 1px rgba(0,0,0,.12);',
				'}',
				'[' + MARK_ATTR + ']:hover{box-shadow:inset 0 0 0 1px rgba(0,0,0,.25)}',
				'[' + MARK_ATTR + ']:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c8dff);outline-offset:1px}',

				/* ── 「当前打开的会话」边框 ───────────────────────────────────────
				 * 用 outline：标色用的是 inset box-shadow，同一元素只能有一个 box-shadow 值。 */
				'[' + CURRENT_ATTR + '="1"]{',
				'  outline:1.5px solid var(--dsw-alias-state-business-primary,#4c8dff);',
				'  outline-offset:-1.5px;border-radius:var(--dsw-radius-sm,6px);',
				'}',

				/* ── 极简模式的退出按钮 ────────────────────────────────────────────
				 * `position:fixed` 挂在页面根上：不进侧栏布局，任何"隐藏某块"的逻辑
				 * （极简收顶部 / 收底部）都碰不到它 —— 这是最后一道防锁死的出口。 */
				'[' + ZEN_EXIT_ATTR + ']{',
				'  position:fixed;z-index:2147482000;box-sizing:border-box;',
				'  display:inline-flex;align-items:center;gap:8px;',
				'  height:36px;padding:0 12px;margin:0;',
				'  border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));',
				'  border-radius:var(--dsw-radius-md,8px);',
				'  background:var(--dsw-specific-menu-fill,var(--dsw-alias-bg-overlay,#2a2a2c));',
				'  color:var(--dsw-alias-label-secondary,#cfd3d6);',
				'  font:inherit;font-size:13px;line-height:20px;',
				'  box-shadow:var(--dsw-elevation-panel,0 6px 18px rgba(0,0,0,.3));',
				'  cursor:pointer;user-select:none;white-space:nowrap;',
				'}',
				'[' + ZEN_EXIT_ATTR + ']:hover{',
				'  color:var(--dsw-alias-label-primary,#f9fafb);',
				'  background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14));',
				'}',
				'[' + ZEN_EXIT_ATTR + '] svg{flex:none}',

				/* ── 颜色选择浮层 ───────────────────────────────────────────────── */
				'[' + PICKER_ATTR + ']{',
				'  position:fixed;z-index:2147483000;width:196px;box-sizing:border-box;',
				'  padding:8px;border-radius:var(--dsw-radius-md,8px);',
				'  background:var(--dsw-specific-menu-fill,var(--dsw-alias-bg-overlay,#2a2a2c));',
				'  color:var(--dsw-alias-label-primary,#f9fafb);',
				'  border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));',
				'  box-shadow:var(--dsw-elevation-panel,0 8px 24px rgba(0,0,0,.28));',
				'  font:inherit;',
				'}',
				'[' + PICKER_ATTR + '] .dsh-tidy-swatches{display:grid;grid-template-columns:repeat(6,1fr);gap:6px}',
				'[' + PICKER_ATTR + '] .dsh-tidy-swatch{',
				'  width:100%;height:20px;border:0;border-radius:var(--dsw-radius-xs,4px);cursor:pointer;padding:0;',
				'  box-shadow:inset 0 0 0 1px rgba(0,0,0,.15);',
				'}',
				'[' + PICKER_ATTR + '] .dsh-tidy-swatch:hover{transform:scale(1.12)}',
				'[' + PICKER_ATTR + '] .dsh-tidy-reset{',
				'  display:block;width:100%;margin-top:8px;height:22px;padding:0;',
				'  border:0;border-radius:var(--dsw-radius-xs,4px);background:0 0;',
				'  color:var(--dsw-alias-label-secondary,#cfd3d6);font:inherit;font-size:.85em;',
				'  cursor:pointer;text-align:center;',
				'}',
				'[' + PICKER_ATTR + '] .dsh-tidy-reset:hover{background:var(--dsw-alias-interactive-bg-hover)}',

				/* 「更多」菜单里那三行的 hover：官方菜单项有悬停底色，没有的话手感对不上 */
				'.dsh-tidy-menu-action:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}',
				'.dsh-tidy-menu-action:focus-visible{',
				'  outline:2px solid var(--dsw-alias-state-business-primary,#4c8dff);outline-offset:-2px;',
				'}',
			].join('');

			const el = document.createElement('style');
			el.setAttribute(STYLE_MARK, PLUGIN);
			el.textContent = css;
			(document.head || document.documentElement).appendChild(el);
			styleEl = el;
			return el;
		}

		/* ══════════════════════════ 工作区缩写 ══════════════════════════ */

		function abbrOf(name) {
			const raw = String(name ?? '').trim();
			if (!raw) return '?';
			const cjk = raw.match(/[\u4e00-\u9fa5]/);
			if (cjk) {
				const i = raw.indexOf(cjk[0]);
				return raw.slice(i, i + 1);
			}
			const words = raw.split(/[\s_\-./\\]+/).filter(Boolean);
			if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
			const w = words[0] || raw;
			const caps = w.match(/[A-Z]/g);
			if (caps && caps.length >= 1 && /^[a-z]/.test(w)) return (w[0] + caps[0]).toUpperCase();
			return w[0].toUpperCase();
		}

		function autoColor(key) {
			let hash = 0;
			const s = String(key ?? '');
			for (let i = 0; i < s.length; i += 1) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
			return PALETTE[hash % PALETTE.length];
		}

		function rowInfo(row) {
			const rowKey = String(row.getAttribute('data-row-key') || '');
			const titleEl = row.querySelector('[class*="title"]') || row.querySelector('[class*="projectText"]');
			const name = String((titleEl && titleEl.textContent) || row.textContent || '').trim();
			return { rowKey, name };
		}

		function syncWorkspaceMarks() {
			const rows = rowsByPrefix('workspace:');
			const show = readFlag(ABBR_KEY, true);
			const marks = readMarks();

			for (let i = 0; i < rows.length; i += 1) {
				const row = rows[i];
				try {
					const folder = row.querySelector('[class*="folder"]');
					let mark = row.querySelector('[' + MARK_ATTR + ']');
					if (!show) {
						if (mark) mark.remove();
						if (folder && folder.getAttribute(HIDE_ATTR) !== null) folder.removeAttribute(HIDE_ATTR);
						continue;
					}
					if (folder && folder.getAttribute(HIDE_ATTR) !== '1') folder.setAttribute(HIDE_ATTR, '1');

					const info = rowInfo(row);
					if (!mark) {
						mark = document.createElement('span');
						mark.setAttribute(MARK_ATTR, '');
						mark.setAttribute('role', 'button');
						mark.setAttribute('tabindex', '0');
						mark.addEventListener('click', (ev) => {
							ev.preventDefault();
							ev.stopPropagation();
							const now = rowInfo(row);
							openPicker(mark, now.rowKey, now.name);
						});
						mark.addEventListener('keydown', (ev) => {
							if (ev.key !== 'Enter' && ev.key !== ' ') return;
							ev.preventDefault();
							ev.stopPropagation();
							const now = rowInfo(row);
							openPicker(mark, now.rowKey, now.name);
						});
						row.insertBefore(mark, row.firstChild);
					}
					const hex = marks[info.rowKey] || autoColor(info.rowKey || info.name);
					if (mark.getAttribute('data-hex') !== hex) {
						mark.setAttribute('data-hex', hex);
						mark.style.background = hex;
					}
					const text = abbrOf(info.name);
					if (mark.textContent !== text) mark.textContent = text;
					mark.setAttribute('title', (info.name || info.rowKey) + '（点一下改颜色）');
				} catch (e) {
					console.warn('[dsh-sidebar-tidy] 工作区缩写失败：', e);
				}
			}
		}

		/* ══════════════════════════ 会话标色 / 当前会话 ══════════════════════════ */

		function tintOf(hex) {
			const m = /^#([0-9a-fA-F]{6})$/.exec(String(hex || ''));
			if (!m) return null;
			const n = parseInt(m[1], 16);
			return 'rgba(' + ((n >> 16) & 255) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ', 0.18)';
		}

		function syncSessionMarks() {
			const rows = rowsByPrefix('session:');
			const show = readFlag(COLOR_KEY, true);
			const marks = readMarks();

			for (let i = 0; i < rows.length; i += 1) {
				const row = rows[i];
				try {
					const rowKey = String(row.getAttribute('data-row-key') || '');
					const isCurrent = show && row.getAttribute('aria-selected') === 'true';
					const hasCurrent = row.getAttribute(CURRENT_ATTR) === '1';
					if (isCurrent && !hasCurrent) row.setAttribute(CURRENT_ATTR, '1');
					else if (!isCurrent && hasCurrent) row.removeAttribute(CURRENT_ATTR);

					const tint = show ? tintOf(marks[rowKey]) : null;
					if (tint === null) {
						if (row.getAttribute(TINTED_ATTR) !== null) {
							row.style.removeProperty('box-shadow');
							row.removeAttribute(TINTED_ATTR);
						}
						continue;
					}
					const want = 'inset 0 0 0 9999px ' + tint;
					if (row.style.boxShadow !== want) row.style.boxShadow = want;
					row.setAttribute(TINTED_ATTR, '1');
				} catch (e) {
					console.warn('[dsh-sidebar-tidy] 会话标色失败：', e);
				}
			}
		}

		/* ══════════════════════════ 极简模式 ══════════════════════════ */

		/**
		 * 极简时**总是保留**的块：顶部拖拽条、底部（里面有极简开关本身）。
		 * 底部必须留 —— 否则极简一开就没有退出的入口了。
		 */
		function keepAlways(el) {
			const cls = String(el.className || '');
			if (cls.indexOf('topStrip') >= 0) return true;
			if (cls.indexOf('footArea') >= 0) return true;
			if (cls.indexOf('footerActions') >= 0) return true;
			if (cls.indexOf('settingsArea') >= 0) return true;
			return false;
		}

		function findWorkspaceArea(root) {
			if (!root) return null;
			return root.querySelector('[class*="regionArea"]')
				|| root.querySelector('[data-sidebar-list-area]')
				|| null;
		}

		/**
		 * 极简：**从工作区往上，每层只留通向它的那一个兄弟**。
		 * 不写死"root 的直接子里留 regionArea"——DSH 0.2.3 在中间加了 scrollRegion/scrollArea 两层，
		 * 按老写法会把整条滚动区判成"该隐藏的块"，侧栏连同工作区一起变空白。
		 */
		function syncZen(root) {
			if (!root) return;
			const zen = readZen();
			const want = zen ? '1' : '0';
			if (root.getAttribute(ZEN_ROOT_ATTR) !== want) root.setAttribute(ZEN_ROOT_ATTR, want);

			const hiddenNow = root.querySelectorAll('[' + ZEN_HIDE_ATTR + ']');
			for (let i = 0; i < hiddenNow.length; i += 1) hiddenNow[i].removeAttribute(ZEN_HIDE_ATTR);

			if (zen) {
				// 底部：只留我们自己的按钮（退出极简），把官方那几行（账号 / 用量 / 更多）收掉。
				// 注意不能整块隐藏 footer —— 极简开关本身就在里面，藏了就退不出去。
				// 底部是嵌套结构（我们的按钮在 footerActions 里），所以按"只留通往自己那条路径"递归：
				// 容器里只要还包着我们的按钮就别整块藏，继续往里走；其它分支整块收掉。
				const foot = root.querySelector('[class*="footArea"]');
				// ⚠️ 只有在**确实找到了自己的按钮**时才收底部。
				// 找不到还硬收的话，会把「退出极简」本身一起藏掉 —— 用户就被锁死在极简里
				// （这个 bug 真发生过）。失败方向选安全的一边：宁可底部不收，也不能断了出口。
				const ours = foot ? foot.querySelector('[data-dsh-plugin="' + PLUGIN + '"]') : null;
				if (foot && ours) {
					const walk = (container) => {
						const kids = container.children || [];
						for (let i = 0; i < kids.length; i += 1) {
							const child = kids[i];
							if (!child.setAttribute) continue;
							const holdsOurs = ours && (child === ours
								|| (typeof child.contains === 'function' && child.contains(ours)));
							if (holdsOurs) walk(child);
							else child.setAttribute(ZEN_HIDE_ATTR, '1');
						}
					};
					walk(foot);
				}

				const keep = findWorkspaceArea(root);
				if (!keep) {
					console.warn('[dsh-sidebar-tidy] 没找到工作区区域，本次不启用极简隐藏');
				} else {
					let el = keep;
					while (el && el !== root) {
						const parent = el.parentElement;
						if (!parent) break;
						const kids = parent.children || [];
						for (let i = 0; i < kids.length; i += 1) {
							const sib = kids[i];
							if (sib === el || keepAlways(sib)) continue;
							sib.setAttribute(ZEN_HIDE_ATTR, '1');
						}
						el = parent;
					}
				}
			}
		}

		/**
		 * 极简模式的**常驻出口**。
		 *
		 * 之前的出口放在侧栏底部，结果被"极简收底部"的逻辑连带藏掉，用户被锁死。
		 * 现在改成 `position:fixed` 挂在 body 上：不在侧栏的 DOM 子树里，
		 * 收顶部、收底部都碰不到它 —— 无论别处怎么出错，这一颗按钮都能退出。
		 */
		function syncZenExit() {
			try {
				let btn = document.querySelector('[' + ZEN_EXIT_ATTR + ']');
				if (!readZen()) {
					if (btn) btn.remove();
					return;
				}
				if (btn) return;
				btn = document.createElement('button');
				btn.type = 'button';
				btn.setAttribute(ZEN_EXIT_ATTR, '');
				btn.setAttribute('data-dsh-plugin', PLUGIN);
				btn.setAttribute('data-dsh-part', 'zen-exit');
				btn.title = '退出极简：把品牌行 / 新会话 / 面板入口 / 底部都放回来';
				// 贴在侧栏底部那一角：位置按侧栏实际宽度算，不写死像素
				try {
					const side = document.querySelector('[class*="root"]') || document.body.firstElementChild;
					const w = side && side.getBoundingClientRect ? side.getBoundingClientRect().width : 0;
					if (w > 0) btn.style.left = Math.max(8, Math.round(w) - 8 - 108) + 'px';
					else btn.style.left = '8px';
				} catch { btn.style.left = '8px'; }
				btn.style.bottom = '12px';
				btn.innerHTML = SVG_RESTORE + '<span>退出极简</span>';
				btn.addEventListener('click', (ev) => {
					ev.preventDefault();
					ev.stopPropagation();
					try {
						writeZen(false);
						ensure();
					} catch (e) { console.warn('[dsh-sidebar-tidy] 退出极简失败：', e); }
				});
				document.body.appendChild(btn);
			} catch (e) {
				console.warn('[dsh-sidebar-tidy] 挂退出按钮失败：', e);
			}
		}

		/* ══════════════════════════ 颜色选择浮层 ══════════════════════════ */

		function onPickerDocDown(ev) {
			if (pickerEl && !pickerEl.contains(ev.target)) closePicker();
		}
		function onPickerEsc(ev) {
			if (ev.key === 'Escape') closePicker();
		}
		function closePicker() {
			try {
				if (pickerCleanup) { pickerCleanup(); pickerCleanup = null; }
				if (pickerEl) { pickerEl.remove(); pickerEl = null; }
			} catch { /* 关不掉也别抛 */ }
		}

		function openPicker(anchorEl, rowKey, rowName) {
			try {
				closePicker();
				const box = document.createElement('div');
				box.setAttribute(PICKER_ATTR, '');
				box.setAttribute('data-dsh-plugin', PLUGIN);
				box.setAttribute('role', 'dialog');
				box.setAttribute('aria-label', '给「' + (rowName || rowKey) + '」选颜色');

				const grid = document.createElement('div');
				grid.className = 'dsh-tidy-swatches';
				for (let i = 0; i < PALETTE.length; i += 1) {
					const hex = PALETTE[i];
					const sw = document.createElement('button');
					sw.type = 'button';
					sw.className = 'dsh-tidy-swatch';
					sw.style.background = hex;
					sw.setAttribute('aria-label', hex);
					sw.title = hex;
					sw.addEventListener('click', (ev) => {
						ev.preventDefault();
						ev.stopPropagation();
						writeMark(rowKey, hex);
						closePicker();
						ensure();
					});
					grid.appendChild(sw);
				}
				box.appendChild(grid);

				const reset = document.createElement('button');
				reset.type = 'button';
				reset.className = 'dsh-tidy-reset';
				reset.textContent = '默认颜色';
				reset.addEventListener('click', (ev) => {
					ev.preventDefault();
					ev.stopPropagation();
					writeMark(rowKey, null);
					closePicker();
					ensure();
				});
				box.appendChild(reset);

				const r = anchorEl && anchorEl.getBoundingClientRect
					? anchorEl.getBoundingClientRect()
					: { left: 0, right: 0, bottom: 0 };
				const vw = window.innerWidth || 1200;
				const vh = window.innerHeight || 800;
				const w = 196;
				const hgt = 132;
				const rightEdge = (r.right === undefined ? r.left + (r.width || 0) : r.right) + 8;
				const leftEdge = r.left - w - 8;
				let left = rightEdge;
				if (left + w > vw - 8) left = leftEdge;
				if (left < 8) left = Math.max(8, vw - w - 8);
				let top = Math.round((r.bottom || 0) + 6);
				if (top + hgt > vh - 8) top = Math.max(8, vh - hgt - 8);
				box.style.left = Math.round(left) + 'px';
				box.style.top = top + 'px';

				document.body.appendChild(box);
				pickerEl = box;
				document.addEventListener('mousedown', onPickerDocDown, true);
				document.addEventListener('keydown', onPickerEsc, true);
				pickerCleanup = () => {
					document.removeEventListener('mousedown', onPickerDocDown, true);
					document.removeEventListener('keydown', onPickerEsc, true);
				};
			} catch (e) {
				console.warn('[dsh-sidebar-tidy] 打开颜色选择失败：', e);
			}
		}

		/* ══════════════════════════ DOM 自愈 ══════════════════════════ */

		function ensure() {
			if (disposed) return;
			installStyle();
			const nav = findNav();

			if (!nav) {
				if (navEl && !navEl.isConnected) navEl = null;
				// 即使找不到侧栏，退出按钮也要在（否则极简出问题就没法自救）
				syncZenExit();
				return;
			}

			const parent = nav.parentElement;
			if (!parent) return;
			navEl = nav;
			rootEl = findRoot(nav);

			syncZen(rootEl);
			syncZenExit();
			syncWorkspaceMarks();
			syncSessionMarks();

			observeParent(parent);
		}

		function observeParent(parent) {
			if (parentObs && observed === parent) return;
			if (parentObs) { parentObs.disconnect(); parentObs = null; }
			observed = parent;
			parentObs = new MutationObserver(() => schedule());
			try {
				parentObs.observe(parent, { childList: true, subtree: true });
			} catch {
				parentObs = null;
				observed = null;
			}
		}

		function schedule() {
			if (scheduled || disposed) return;
			scheduled = true;
			const raf = typeof requestAnimationFrame === 'function'
				? requestAnimationFrame
				: (fn) => setTimeout(fn, 16);
			raf(() => {
				scheduled = false;
				try { ensure(); } catch (e) { console.warn('[dsh-sidebar-tidy] 自愈失败：', e); }
			});
		}

		function teardown() {
			disposed = true;
			try {
				if (bodyObs) { bodyObs.disconnect(); bodyObs = null; }
				if (parentObs) { parentObs.disconnect(); parentObs = null; }
				observed = null;
				closePicker();

				if (rootEl) {
					rootEl.removeAttribute(ZEN_ROOT_ATTR);
					const hiddenAll = rootEl.querySelectorAll('[' + ZEN_HIDE_ATTR + ']');
					for (let i = 0; i < hiddenAll.length; i += 1) hiddenAll[i].removeAttribute(ZEN_HIDE_ATTR);
				}
				navEl = null;
				rootEl = null;

				const marks = document.querySelectorAll('[' + MARK_ATTR + ']');
				for (let i = 0; i < marks.length; i += 1) marks[i].remove();
				const hidden = document.querySelectorAll('[' + HIDE_ATTR + ']');
				for (let i = 0; i < hidden.length; i += 1) hidden[i].removeAttribute(HIDE_ATTR);
				const tinted = document.querySelectorAll('[' + TINTED_ATTR + ']');
				for (let i = 0; i < tinted.length; i += 1) {
					tinted[i].style.removeProperty('box-shadow');
					tinted[i].removeAttribute(TINTED_ATTR);
				}
				const exitBtn = document.querySelectorAll('[' + ZEN_EXIT_ATTR + ']');
				for (let i = 0; i < exitBtn.length; i += 1) exitBtn[i].remove();
				const current = document.querySelectorAll('[' + CURRENT_ATTR + ']');
				for (let i = 0; i < current.length; i += 1) current[i].removeAttribute(CURRENT_ATTR);

				if (styleEl) { styleEl.remove(); styleEl = null; }
				delete window.__dshSidebarTidy;
			} catch (e) {
				console.warn('[dsh-sidebar-tidy] 卸载时出错（已忽略）：', e);
			}
		}

		/* ══════════════════════════ 槽位组件（官方位置） ══════════════════════════ */

		/** 底部那个「极简模式」开关（注册到 sidebar.footer.action）。 */
		function FooterZen(props) {
			const wide = props && props.wide !== false;
			const zen = readZen();
			const label = zen ? '退出极简' : '极简模式';
			return h('button', {
				type: 'button',
				'data-dsh-plugin': PLUGIN,
				'data-dsh-part': 'footer-zen',
				title: zen ? '退出极简：把品牌行 / 新会话 / 面板入口都放回来' : '极简模式：只保留工作区',
				'aria-label': label,
				'aria-pressed': zen ? 'true' : 'false',
				style: {
					display: 'flex', alignItems: 'center', gap: '6px',
					height: '28px', padding: wide ? '0 8px' : '0', width: wide ? 'auto' : '28px',
					justifyContent: wide ? 'flex-start' : 'center',
					border: 0, borderRadius: '6px', background: 'transparent',
					color: 'var(--dsw-alias-label-secondary, inherit)',
					fontFamily: 'inherit', fontSize: '13px', lineHeight: '20px',
					cursor: 'pointer', whiteSpace: 'nowrap',
				},
				onClick: () => {
					try {
						writeZen(!readZen());
						ensure();
					} catch (e) { console.warn('[dsh-sidebar-tidy] 切换极简失败：', e); }
				},
			}, wide
				? [h('span', { key: 'i', 'aria-hidden': 'true', dangerouslySetInnerHTML: { __html: SVG_RESTORE } }), h('span', { key: 't' }, label)]
				: h('span', { 'aria-hidden': 'true', dangerouslySetInnerHTML: { __html: SVG_RESTORE } }));
		}

		/** 「更多」菜单里的行（注册到 sidebar.panellist.actions）：两个开关。 */
		function makePanelAction(id, label, isOn, onClick) {
			return function PanelAction(props) {
				const on = isOn();
				const dismiss = props && props.onDismiss;
				return h('button', {
					type: 'button',
					className: 'dsh-tidy-menu-action',
					'data-dsh-plugin': PLUGIN,
					'data-dsh-part': 'panellist-action',
					'data-action': id,
					'aria-pressed': on ? 'true' : 'false',
					// 字号/颜色照官方菜单项来：`font: inherit` 拿到的是菜单**容器**的基准字号，
					// 比官方那几行大一号、颜色也更亮，并排看就不齐。
					// 用主题令牌 + 与官方菜单一致的字号，并补上 hover 背景。
					style: {
						display: 'flex', alignItems: 'center', justifyContent: 'space-between',
						width: '100%', minHeight: '32px', padding: '0 10px', margin: 0,
						border: 0, borderRadius: '6px', background: 'transparent',
						color: 'var(--dsw-alias-label-secondary, inherit)',
						fontFamily: 'inherit', fontSize: '13px', lineHeight: '20px',
						cursor: 'pointer', textAlign: 'left',
					},
					onClick: (ev) => {
						ev.preventDefault();
						ev.stopPropagation();
						try { onClick(on); } catch (e) { console.warn('[dsh-sidebar-tidy] 菜单项失败：', e); }
						if (typeof dismiss === 'function') dismiss();
					},
				}, [
					h('span', { key: 'l' }, label),
					h('span', {
						key: 's',
						style: {
							fontSize: '12px',
							color: 'var(--dsw-alias-label-caption, currentColor)',
						},
					}, on ? '已开' : '已关'),
				]);
			};
		}

		/** 会话行 hover 按钮（注册到 sidebar.workspaces.session.row.action）：给这条会话标色。 */
		function SessionTint(props) {
			const sessionId = props && props.sessionId;
			const title = (props && props.displayTitle) || '';
			const rowKey = 'session:' + String(sessionId ?? '');
			const marks = readMarks();
			const hex = marks[rowKey] || null;
			return h('button', {
				type: 'button',
				'data-dsh-plugin': PLUGIN,
				'data-dsh-part': 'session-tint',
				title: hex ? '改 / 清除这条会话的颜色' : '给这条会话标色',
				'aria-label': (hex ? '改' : '设置') + '颜色：' + title,
				style: {
					display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
					width: '18px', height: '18px', padding: 0, border: 0,
					borderRadius: '4px', background: 'transparent', cursor: 'pointer',
					color: 'inherit',
				},
				onClick: (ev) => {
					ev.preventDefault();
					ev.stopPropagation();
					openPicker(ev.currentTarget, rowKey, title);
				},
			}, h('span', {
				'aria-hidden': 'true',
				style: {
					display: 'block', width: '10px', height: '10px', borderRadius: '3px',
					background: hex || 'transparent',
					border: hex ? 'none' : '1.5px solid currentColor',
					opacity: hex ? 1 : 0.6,
				},
			}));
		}

		/* ══════════════════════════ 入口 ══════════════════════════ */

		function apply(ctx) {
			if (typeof document === 'undefined') return;
			try {
				disposed = false;
				installStyle();
				ensure();

				bodyObs = new MutationObserver(() => schedule());
				bodyObs.observe(document.body, {
					childList: true,
					subtree: true,
					attributes: true,
					attributeFilter: ['aria-selected'],
				});

				// ── 官方槽位：入口全部注册在这里，不插 DOM ──
				if (ctx && ctx.slots && typeof ctx.slots.register === 'function') {
					ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
						name: 'sidebar.footer.action',
						id: 'dsh-sidebar-tidy-zen',
						order: 10,
						label: () => (readZen() ? '退出极简' : '极简模式'),
					}, FooterZen));

					ctx.slots.inject('sidebar.panellist.actions', () => [
						ctx.slots.register({
							name: 'sidebar.panellist.actions',
							id: 'dsh-sidebar-tidy-abbr',
							order: 20,
							label: () => '工作区缩写',
						}, makePanelAction('abbr', '工作区缩写', () => readFlag(ABBR_KEY, true), () => {
							writeFlag(ABBR_KEY, !readFlag(ABBR_KEY, true));
							syncWorkspaceMarks();
						})),
						ctx.slots.register({
							name: 'sidebar.panellist.actions',
							id: 'dsh-sidebar-tidy-color',
							order: 30,
							label: () => '会话标色',
						}, makePanelAction('color', '会话标色', () => readFlag(COLOR_KEY, true), () => {
							writeFlag(COLOR_KEY, !readFlag(COLOR_KEY, true));
							syncSessionMarks();
						})),
					]);

					ctx.slots.inject('sidebar.workspaces.session.row.action', () => ctx.slots.register({
						name: 'sidebar.workspaces.session.row.action',
						id: 'dsh-sidebar-tidy-tint',
						order: 10,
						label: () => '标色',
					}, SessionTint));
				} else {
					console.warn('[dsh-sidebar-tidy] 没有可用的 slots 服务，入口未注册（缩进/标色仍生效）');
				}

				window.__dshSidebarTidy = {
					status: () => ({
						plugin: PLUGIN,
						version: VERSION,
						found: Boolean(findNav()),
						zen: readZen(),
						abbr: readFlag(ABBR_KEY, true),
						color: readFlag(COLOR_KEY, true),
						slotsBound: Boolean(ctx && ctx.slots),
					}),
				};

				if (ctx && typeof ctx.effect === 'function') {
					ctx.effect(() => teardown, 'dsh-sidebar-tidy:dom');
				}
			} catch (e) {
				// 这里绝不能抛：Client apply 抛错会让整个 Web 壳起不来
				console.warn('[dsh-sidebar-tidy] 挂载失败（侧栏精简不可用，其它功能不受影响）：', e);
			}
		}

		exports.name = PLUGIN;
		exports.inject = ['slots'];
		exports.apply = apply;
		return module.exports;
	},
});
