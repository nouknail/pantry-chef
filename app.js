'use strict';
/* Что приготовить? — офлайн PWA. Данные: data/products.json, data/recipes.json.
   Пользовательские данные хранятся на устройстве (IndexedDB, запасной вариант localStorage). */

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s).toLowerCase().replace(/ё/g, 'е').trim();
const plural = (n, f) => { const a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? f[2] : b > 1 && b < 5 ? f[1] : b === 1 ? f[0] : f[2]; };
const fmtTime = m => !m ? '' : m >= 60 ? `${Math.floor(m / 60)} ч${m % 60 ? ' ' + (m % 60) + ' мин' : ''}` : `${m} мин`;

/* ---------- хранилище ---------- */
const DB = {
  db: null,
  async open() {
    try {
      this.db = await new Promise((res, rej) => {
        const r = indexedDB.open('pantry-chef', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    } catch (e) { this.db = null; }
  },
  get(k) {
    if (!this.db) { try { return Promise.resolve(JSON.parse(localStorage.getItem('pc_' + k))); } catch (e) { return Promise.resolve(null); } }
    return new Promise(res => { const r = this.db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result ?? null); r.onerror = () => res(null); });
  },
  set(k, v) {
    if (!this.db) { try { localStorage.setItem('pc_' + k, JSON.stringify(v)); } catch (e) { } return Promise.resolve(); }
    return new Promise(res => { const tx = this.db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = () => res(); tx.onerror = () => res(); });
  }
};

const S = {
  base: { products: [], recipes: [], categories: [], pv: 0, rv: 0 },
  u: { pantry: [], shop: [], staples: true, customProducts: [], customRecipes: [], packs: {} },
  pantry: new Set(), products: new Map(), recipes: [], index: [],
  tab: 'pantry', bview: 'list', alc: 'all', f: { dish: 'miss2', cocktail: 'miss2' }, q: { dish: '', cocktail: '' }, zone: new Map(), open: new Set(), edit: null
};
const save = () => { S.u.pantry = [...S.pantry]; return DB.set('u', S.u); };

/* ---------- данные ---------- */
async function fetchJSON(url, force) {
  const r = await fetch(url, force ? { cache: 'reload' } : undefined);
  if (!r.ok) throw new Error(url);
  return r.json();
}
async function loadBase(force) {
  const [p, r] = await Promise.all([fetchJSON('data/products.json', force), fetchJSON('data/recipes.json', force)]);
  S.base = { products: p.products, categories: p.categories || [], recipes: r.recipes, pv: p.version || 0, rv: r.version || 0 };
}
function rebuild() {
  const pm = new Map();
  const addP = list => (list || []).forEach(p => pm.set(p.id, p));
  addP(S.base.products);
  Object.values(S.u.packs).forEach(k => addP(k.products));
  addP(S.u.customProducts);
  S.products = pm;
  const rm = new Map();
  const addR = (list, src) => (list || []).forEach(r => rm.set(r.id, { ...r, src }));
  addR(S.base.recipes, 'base');
  Object.values(S.u.packs).forEach(k => addR(k.recipes, 'pack'));
  addR(S.u.customRecipes, 'mine');
  S.recipes = [...rm.values()];
  const z = new Map();
  S.recipes.forEach(r => { const k = isCk(r) ? 'bar' : 'food'; r.ing.forEach(i => { const o = z.get(i[0]) || {}; o[k] = true; z.set(i[0], o); }); });
  S.zone = z;
  S.index = [...pm.values()].map(p => ({ p, names: [p.name, ...(p.syn || [])].map(norm) }));
}
const isCk = r => (r.tags || []).includes('коктейль');
const BAR_CATS = ['Алкоголь', 'Напитки и бар', 'Сиропы'];
const inZone = (p, zone) => { if (!zone) return true; if (BAR_CATS.includes(p.cat)) return zone === 'bar'; if (zone === 'food') return true; return !!(S.zone.get(p.id) || {}).bar; };
const zoneOf = () => S.tab === 'bar' ? 'bar' : 'food';
function search(q, zone) {
  const n = norm(q);
  if (!n) return [];
  const stem = n.length >= 5 ? n.slice(0, -2) : n;
  const out = [];
  for (const { p, names } of S.index) {
    if (!inZone(p, zone)) continue;
    let sc = 9;
    for (const nm of names) {
      const words = nm.split(/\s+/);
      if (nm.startsWith(n) || words.some(w => w.startsWith(n))) sc = Math.min(sc, 0);
      else if (nm.includes(n)) sc = Math.min(sc, 1);
      else if (words.some(w => w.startsWith(stem))) sc = Math.min(sc, 2);
    }
    if (sc < 9) out.push([sc, p]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name, 'ru')).slice(0, 12).map(x => x[1]);
}
function createProduct(name) {
  const nm = name.trim();
  const ex = search(nm).find(p => norm(p.name) === norm(nm));
  if (ex) return ex;
  const p = { id: 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: nm[0].toUpperCase() + nm.slice(1), cat: 'Другое', syn: [] };
  S.u.customProducts.push(p);
  rebuild(); save();
  return p;
}
const pname = id => (S.products.get(id) || { name: id }).name;
const hasP = id => S.pantry.has(id) || (S.u.staples && !!(S.products.get(id) || {}).staple);
function analyze(r) {
  const req = r.ing.filter(i => !i[2]);
  const miss = req.filter(i => !hasP(i[0])).map(i => i[0]);
  return { total: req.length, have: req.length - miss.length, miss, owned: req.filter(i => S.pantry.has(i[0])).length };
}

/* ---------- интерфейс ---------- */
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2600);
}
function render() {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  const v = { pantry: () => viewPantry('food'), recipes: () => viewRecipes('dish'), bar: viewBar, shop: viewShop, more: viewMore }[S.tab];
  document.body.classList.toggle('barmode', S.tab === 'bar');
  $('#app').innerHTML = v();
}
function rerender() { const y = window.scrollY; render(); window.scrollTo(0, y); }

function catsOrdered(zone) {
  const present = new Set([...S.products.values()].filter(p => inZone(p, zone)).map(p => p.cat));
  const first = zone === 'bar' ? BAR_CATS : [];
  const cats = [...first, ...S.base.categories.filter(c => !first.includes(c))];
  return [...cats.filter(c => present.has(c)), ...[...present].filter(c => !cats.includes(c))];
}
function suggHTML(q, act, zone) {
  const res = search(q, zone);
  let h = res.map(p => `<button data-act="${act}" data-id="${esc(p.id)}"><span>${esc(p.name)}</span><small>${S.pantry.has(p.id) && act === 'pick' ? '✓ есть' : esc(p.cat)}</small></button>`).join('');
  if (q.trim().length > 1 && !res.some(p => norm(p.name) === norm(q))) h += `<button data-act="${act}-new" class="new" data-name="${esc(q.trim())}"><span>+ Добавить «${esc(q.trim())}» как новый продукт</span></button>`;
  return h;
}

function viewPantry(zone) {
  const bar = zone === 'bar';
  const have = [...S.pantry].filter(id => S.products.has(id) && inZone(S.products.get(id), zone));
  let h = `<div class="search"><input type="search" id="pq" placeholder="${bar ? 'Добавить в бар: например, ром' : 'Добавить продукт: например, картошка'}" autocomplete="off" autocapitalize="none"><div class="sugg" id="sugg"></div></div>`;
  h += `<h2>В наличии (${have.length})</h2>`;
  h += have.length ? `<div class="chips">${have.map(id => `<button class="chip on" data-act="toggle" data-id="${esc(id)}">${esc(pname(id))} ✕</button>`).join('')}</div><div style="margin-top:10px"><button class="btn sec sm" data-act="clear-pantry" data-zone="${zone}">Очистить всё</button></div>` : `<div class="empty">Пока пусто. Найдите ${bar ? 'ингредиент' : 'продукт'} выше или выберите из списка ниже.</div>`;
  h += `<h2>${bar ? 'Все ингредиенты бара' : 'Все продукты'}</h2>`;
  for (const c of catsOrdered(zone)) {
    const items = [...S.products.values()].filter(p => p.cat === c && inZone(p, zone)).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    const n = items.filter(p => S.pantry.has(p.id)).length;
    h += `<details data-cat="${esc(c)}" ${S.open.has(c) ? 'open' : ''}><summary>${esc(c)} <small>${n ? n + ' из ' : ''}${items.length}</small></summary><div class="chips grid">${items.map(p => `<button class="chip ${S.pantry.has(p.id) ? 'on' : ''}" data-act="toggle" data-id="${esc(p.id)}">${S.pantry.has(p.id) ? '✓ ' : ''}${esc(p.name)}</button>`).join('')}</div></details>`;
  }
  if (have.length) { const k = bar ? 'cocktail' : 'dish'; const n = filterRecipes(k).length; h += `<div class="stickybar"><button class="btn big block" data-act="show-recipes" data-kind="${k}">Показать ${n} ${bar ? plural(n, ['коктейль', 'коктейля', 'коктейлей']) : plural(n, ['рецепт', 'рецепта', 'рецептов'])}</button></div>`; }
  return h;
}

function filterRecipes(kind) {
  const q = norm(S.q[kind]);
  const list = S.recipes.map(r => ({ r, a: analyze(r) })).filter(({ r, a }) => {
    if (q && !norm(r.title).includes(q)) return false;
    if ((kind === 'cocktail') !== isCk(r)) return false;
    if (kind === 'cocktail' && S.alc !== 'all' && (r.tags || []).includes('алкогольный') !== (S.alc === 'alc')) return false;
    if (S.f[kind] === 'all') return true;
    const lim = { ready: 0, miss1: 1, miss2: 2 }[S.f[kind]];
    return a.owned >= 1 && a.miss.length <= lim;
  });
  return list.sort((x, y) => x.a.miss.length - y.a.miss.length || (y.a.have / y.a.total) - (x.a.have / x.a.total) || x.r.title.localeCompare(y.r.title, 'ru'));
}
const ageTag = r => (r.tags || []).includes('алкогольный') ? '<span class="age">18+</span>' : '';
function cardHTML({ r, a }) {
  const sorted = [...r.ing].sort((x, y) => (hasP(x[0]) ? 1 : 0) - (hasP(y[0]) ? 1 : 0));
  const chips = sorted.map(i => { const ok = hasP(i[0]); return `<span class="chip ${ok ? 'ok' : 'miss'} ${i[2] ? 'opt' : ''}">${ok ? '✓' : '−'} ${esc(pname(i[0]))}</span>`; }).join('');
  const low = a.miss.length > 2;
  return `<div class="card" data-act="open" data-id="${esc(r.id)}">
    <div class="ctop">${r.img ? `<img class="thumb" src="${esc(r.img)}" alt="" loading="lazy">` : ''}
    <div class="cinfo"><h3>${esc(r.title)}${ageTag(r)}</h3>
    <div class="meta"><span class="badge ${low ? 'low' : ''}">${a.miss.length ? `${a.have} из ${a.total}` : 'всё есть ✓'}</span>${r.time ? `<span>⏱ ${fmtTime(r.time)}</span>` : ''}${r.src === 'mine' ? '<span>★ мой</span>' : ''}</div></div></div>
    <div class="body"><div class="chips small">${chips}</div>
    ${a.miss.length ? `<button class="btn sec sm" data-act="shop-add" data-id="${esc(r.id)}">🛒 Добавить недостающее в покупки</button>` : ''}</div></div>`;
}
function recipesListHTML(kind) {
  const l = filterRecipes(kind), ck = kind === 'cocktail';
  const has = [...S.pantry].some(id => S.products.has(id) && inZone(S.products.get(id), ck ? 'bar' : 'food'));
  if (!l.length) return `<div class="empty">${has ? 'Нет подходящих рецептов. Выберите «Все» или добавьте ' + (ck ? 'ингредиенты.' : 'продукты.') : (ck ? 'Сначала отметьте ингредиенты на странице «Мой бар».' : 'Сначала отметьте продукты на вкладке «Продукты».')}</div>`;
  return `<div class="empty">Найдено: ${l.length} ${ck ? plural(l.length, ['коктейль', 'коктейля', 'коктейлей']) : plural(l.length, ['рецепт', 'рецепта', 'рецептов'])}</div>` + l.map(cardHTML).join('');
}
function viewRecipes(kind) {
  const seg = (v, t) => `<button class="${S.f[kind] === v ? 'on' : ''}" data-act="filter" data-kind="${kind}" data-f="${v}">${t}</button>`;
  const alc = kind === 'cocktail' ? `<div class="seg">${[['all', 'Все'], ['alc', '18+ алкогольные'], ['na', 'Безалкогольные']].map(([v, t]) => `<button class="${S.alc === v ? 'on' : ''}" data-act="alc" data-f="${v}">${t}</button>`).join('')}</div>` : '';
  return `<div class="bar"><input type="search" id="rq" data-kind="${kind}" placeholder="Поиск по названию" value="${esc(S.q[kind])}"></div>
    ${alc}
    <div class="seg">${seg('ready', 'Всё есть')}${seg('miss1', 'До 1')}${seg('miss2', 'До 2')}${seg('all', 'Все')}</div>
    <div class="empty">«До 1» и «До 2»: сколько ${kind === 'cocktail' ? 'ингредиентов' : 'продуктов'} не хватает.</div>
    <div id="rlist">${recipesListHTML(kind)}</div>`;
}
function viewBar() {
  const sw = (v, t) => `<button class="${S.bview === v ? 'on' : ''}" data-act="bview" data-f="${v}">${t}</button>`;
  const n = [...S.pantry].filter(id => S.products.has(id) && inZone(S.products.get(id), 'bar')).length;
  return `<div class="seg">${sw('list', 'Коктейли')}${sw('stock', 'Мой бар (' + n + ')')}</div>` + (S.bview === 'list' ? viewRecipes('cocktail') : viewPantry('bar'));
}

function viewShop() {
  const items = S.u.shop.filter(id => S.products.has(id));
  if (!items.length) return `<h2>Список покупок</h2><div class="empty">Пусто. В рецепте нажмите «Добавить недостающее в покупки».</div>`;
  return `<h2>Список покупок (${items.length})</h2><div class="list">${items.map(id => `<div class="item"><span>${esc(pname(id))}</span><span class="row"><button class="btn sm" data-act="bought" data-id="${esc(id)}">Купил</button><button class="btn sec sm" data-act="unshop" data-id="${esc(id)}">✕</button></span></div>`).join('')}</div>
    <button class="btn sec block" data-act="clear-shop">Очистить список</button><div class="empty">«Купил» переносит продукт в «В наличии».</div>`;
}

function viewMore() {
  const mine = S.u.customRecipes;
  const packs = Object.keys(S.u.packs);
  return `<h2>Свои рецепты</h2>
    <button class="btn block" data-act="new-recipe">+ Добавить рецепт</button>
    ${mine.length ? `<div class="list">${mine.map(r => `<div class="item"><span>${esc(r.title)}</span><span class="row"><button class="btn sec sm" data-act="edit" data-id="${esc(r.id)}">Править</button></span></div>`).join('')}</div>` : ''}
    <h2>Настройки</h2>
    <div class="box"><label class="sw"><input type="checkbox" id="staples" ${S.u.staples ? 'checked' : ''}><span>Считать базовые продукты всегда в наличии<p>Соль, сахар, вода, растительное масло, чёрный перец.</p></span></label></div>
    <h2>База рецептов</h2>
    <div class="box"><p>Встроенная база: ${S.base.recipes.length} ${plural(S.base.recipes.length, ['рецепт', 'рецепта', 'рецептов'])}, ${S.base.products.length} продуктов (версия ${S.base.rv}).</p>
      <p>Всего в приложении: ${S.recipes.length} ${plural(S.recipes.length, ['рецепт', 'рецепта', 'рецептов'])}.</p>
      <button class="btn sec block" data-act="update-base">Проверить обновление базы</button>
      <button class="btn sec block" data-act="import">Загрузить пакет рецептов (.json)</button>
      <input type="file" id="file" accept=".json,application/json" hidden></div>
    ${packs.length ? `<div class="list">${packs.map(n => `<div class="item"><span>${esc(n)}<br><small>${S.u.packs[n].recipes.length} рецептов</small></span><button class="btn sec sm" data-act="rm-pack" data-id="${esc(n)}">Удалить</button></div>`).join('')}</div>` : ''}
    <h2>Данные</h2>
    <div class="box"><button class="btn sec block" data-act="export-mine">Экспорт моих рецептов (файл для обмена)</button>
      <button class="btn sec block" data-act="export-backup">Резервная копия всего</button>
      <button class="btn danger block" data-act="reset">Стереть мои данные</button></div>`;
}

/* ---------- окна ---------- */
function showModal(html) { const m = $('#modal'); m.innerHTML = `<div class="sheet">${html}</div>`; m.hidden = false; document.body.style.overflow = 'hidden'; }
function closeModal() { const m = $('#modal'); m.hidden = true; m.innerHTML = ''; document.body.style.overflow = ''; S.edit = null; }

function openRecipe(id) {
  const r = S.recipes.find(x => x.id === id); if (!r) return;
  const a = analyze(r);
  const ing = r.ing.map(i => `<li class="${hasP(i[0]) ? 'ok' : 'miss'}"><span>${hasP(i[0]) ? '✓' : '−'} ${esc(pname(i[0]))}${i[2] ? ' <small>(по желанию)</small>' : ''}</span><small>${esc(i[1] || '')}</small></li>`).join('');
  showModal(`${r.img ? `<img class="thumb" src="${esc(r.img)}" alt="">` : ''}
    <h2 class="t">${esc(r.title)}${ageTag(r)}</h2>
    <div class="meta">${r.time ? `<span>⏱ ${fmtTime(r.time)}</span>` : ''}${r.servings ? `<span>🍽 порций: ${r.servings}</span>` : ''}<span class="badge ${a.miss.length > 2 ? 'low' : ''}">${a.miss.length ? 'не хватает: ' + a.miss.map(pname).join(', ') : 'всё есть ✓'}</span></div>
    <h2>Ингредиенты</h2><ul class="ing">${ing}</ul>
    ${a.miss.length ? `<button class="btn block" data-act="shop-add" data-id="${esc(r.id)}">Добавить недостающее в покупки</button>` : ''}
    <h2>Приготовление</h2><ol>${(r.steps || []).map(s => `<li>${esc(s)}</li>`).join('')}</ol>
    ${(r.tags || []).includes('алкогольный') ? '<div class="empty">18+. Алкоголь вреден для здоровья. Не садитесь за руль.</div>' : ''}
    ${r.src === 'mine' ? `<button class="btn sec block" data-act="edit" data-id="${esc(r.id)}">Править рецепт</button>` : ''}
    <button class="btn sec block" data-act="close">Закрыть</button>`);
  $('#modal .sheet').classList.toggle('barmode', isCk(r));
}

function openEditor(id) {
  const r = id ? S.u.customRecipes.find(x => x.id === id) : null;
  S.edit = r ? { id: r.id, title: r.title, time: r.time || '', servings: r.servings || '', ing: r.ing.map(i => [...i]), steps: (r.steps || []).join('\n') }
    : { id: null, title: '', time: '', servings: '', ing: [], steps: '' };
  drawEditor();
}
function collectEditor() {
  const e = S.edit; if (!e || $('#modal').hidden) return;
  const g = s => $(s, $('#modal'));
  if (g('#e-title')) { e.title = g('#e-title').value; e.time = g('#e-time').value; e.servings = g('#e-serv').value; e.steps = g('#e-steps').value; }
  document.querySelectorAll('#modal [data-q]').forEach(el => { const i = +el.dataset.q; if (e.ing[i]) e.ing[i][1] = el.value; });
  document.querySelectorAll('#modal [data-o]').forEach(el => { const i = +el.dataset.o; if (e.ing[i]) e.ing[i][2] = el.checked ? 1 : 0; });
}
function drawEditor() {
  const e = S.edit;
  showModal(`<h2 class="t">${e.id ? 'Править рецепт' : 'Новый рецепт'}</h2>
    <div class="field"><span>Название</span><input type="text" id="e-title" value="${esc(e.title)}"></div>
    <div class="grid2"><div class="field"><span>Время, мин</span><input type="number" id="e-time" inputmode="numeric" value="${esc(e.time)}"></div><div class="field"><span>Порций</span><input type="number" id="e-serv" inputmode="numeric" value="${esc(e.servings)}"></div></div>
    <h2>Ингредиенты</h2>
    ${e.ing.map((i, n) => `<div class="erow"><b>${esc(pname(i[0]))}</b><input type="text" data-q="${n}" placeholder="сколько (текстом)" value="${esc(i[1] || '')}"><label title="по желанию"><input type="checkbox" data-o="${n}" ${i[2] ? 'checked' : ''}> опц.</label><button class="x" data-act="e-del" data-n="${n}">✕</button></div>`).join('')}
    <div class="search"><input type="search" id="eq" placeholder="Найти продукт и добавить" autocomplete="off"><div class="sugg" id="esugg"></div></div>
    <h2>Приготовление (каждый шаг с новой строки)</h2>
    <textarea id="e-steps">${esc(e.steps)}</textarea>
    <button class="btn block" data-act="e-save">Сохранить</button>
    ${e.id ? `<button class="btn danger block" data-act="e-remove">Удалить рецепт</button>` : ''}
    <button class="btn sec block" data-act="close">Отмена</button>`);
}
function saveEditor() {
  collectEditor();
  const e = S.edit;
  if (!e.title.trim()) return toast('Введите название');
  if (!e.ing.length) return toast('Добавьте хотя бы один ингредиент');
  const rec = { id: e.id || 'u_' + Date.now().toString(36), title: e.title.trim(), time: +e.time || 0, servings: +e.servings || 0, tags: [], ing: e.ing.map(i => [i[0], (i[1] || '').trim(), i[2] ? 1 : 0].slice(0, i[2] ? 3 : 2)), steps: e.steps.split('\n').map(s => s.trim()).filter(Boolean) };
  const k = S.u.customRecipes.findIndex(x => x.id === rec.id);
  if (k >= 0) S.u.customRecipes[k] = rec; else S.u.customRecipes.push(rec);
  rebuild(); save(); closeModal(); render(); toast('Рецепт сохранён');
}

/* ---------- импорт / экспорт ---------- */
function download(name, obj) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function importFile(file) {
  let o;
  try { o = JSON.parse(await file.text()); } catch (e) { return toast('Файл не похож на JSON'); }
  if (o && o.backup && o.u) {
    if (!confirm('Восстановить данные из резервной копии? Текущие данные будут заменены.')) return;
    S.u = { ...S.u, ...o.u }; S.pantry = new Set(S.u.pantry); rebuild(); await save(); render(); return toast('Копия восстановлена');
  }
  const prods = (o.products || []).filter(p => p && p.id && p.name).map(p => ({ cat: 'Другое', syn: [], ...p }));
  const known = new Set([...S.base.products.map(p => p.id), ...S.u.customProducts.map(p => p.id), ...prods.map(p => p.id),
    ...Object.entries(S.u.packs).filter(([n]) => n !== (o.name || file.name)).flatMap(([, k]) => k.products.map(p => p.id))]);
  const recs = [];
  let bad = 0;
  for (const r of (o.recipes || [])) {
    if (r && r.id && r.title && Array.isArray(r.ing) && r.ing.length && r.ing.every(i => Array.isArray(i) && known.has(i[0]))) recs.push({ steps: [], ...r }); else bad++;
  }
  if (!recs.length && !prods.length) return toast('В файле нет подходящих рецептов');
  const name = String(o.name || file.name.replace(/\.json$/i, ''));
  S.u.packs[name] = { products: prods, recipes: recs, version: o.version || 1 };
  rebuild(); await save(); render();
  toast(`Загружено рецептов: ${recs.length}${bad ? ', пропущено: ' + bad : ''}`);
}
async function updateBase() {
  const before = S.base.recipes.length, v = S.base.rv;
  try { await loadBase(true); } catch (e) { return toast('Нет сети — обновить не удалось'); }
  rebuild(); render();
  toast(S.base.rv !== v || S.base.recipes.length !== before ? `База обновлена: ${before} → ${S.base.recipes.length}` : 'У вас последняя версия базы');
}

/* ---------- события ---------- */
document.addEventListener('click', async ev => {
  const t = ev.target.closest('[data-act]');
  if (!t) { if (ev.target.id === 'modal') closeModal(); return; }
  const id = t.dataset.id, act = t.dataset.act;
  switch (act) {
    case 'tab': S.tab = t.dataset.tab; render(); window.scrollTo(0, 0); break;
    case 'bview': S.bview = t.dataset.f; render(); window.scrollTo(0, 0); break;
    case 'toggle': S.pantry.has(id) ? S.pantry.delete(id) : S.pantry.add(id); save(); rerender(); break;
    case 'pick': S.pantry.add(id); save(); render(); $('#pq').focus(); toast(pname(id) + ' — добавлено'); break;
    case 'pick-new': { const p = createProduct(t.dataset.name); S.pantry.add(p.id); save(); render(); toast(p.name + ' — добавлено'); break; }
    case 'clear-pantry': if (confirm(t.dataset.zone === 'bar' ? 'Убрать все ингредиенты бара из наличия?' : 'Убрать все продукты из наличия?')) { [...S.pantry].forEach(x => { if (inZone(S.products.get(x) || {}, t.dataset.zone)) S.pantry.delete(x); }); save(); render(); } break;
    case 'open': openRecipe(id); break;
    case 'show-recipes': if (t.dataset.kind === 'cocktail') { S.tab = 'bar'; S.bview = 'list'; } else S.tab = 'recipes'; render(); window.scrollTo(0, 0); break;
    case 'alc': S.alc = t.dataset.f; rerender(); break;
    case 'filter': S.f[t.dataset.kind] = t.dataset.f; rerender(); break;
    case 'close': closeModal(); break;
    case 'shop-add': {
      const r = S.recipes.find(x => x.id === id), a = analyze(r);
      a.miss.forEach(m => { if (!S.u.shop.includes(m)) S.u.shop.push(m); });
      save(); toast('Добавлено в покупки: ' + a.miss.length); break;
    }
    case 'bought': S.pantry.add(id); S.u.shop = S.u.shop.filter(x => x !== id); save(); render(); break;
    case 'unshop': S.u.shop = S.u.shop.filter(x => x !== id); save(); render(); break;
    case 'clear-shop': S.u.shop = []; save(); render(); break;
    case 'new-recipe': openEditor(null); break;
    case 'edit': closeModal(); openEditor(id); break;
    case 'e-del': collectEditor(); S.edit.ing.splice(+t.dataset.n, 1); drawEditor(); break;
    case 'e-add': collectEditor(); S.edit.ing.push([id, '', 0]); drawEditor(); $('#eq').focus(); break;
    case 'e-add-new': { collectEditor(); const p = createProduct(t.dataset.name); S.edit.ing.push([p.id, '', 0]); drawEditor(); $('#eq').focus(); break; }
    case 'e-save': saveEditor(); break;
    case 'e-remove': if (confirm('Удалить этот рецепт?')) { S.u.customRecipes = S.u.customRecipes.filter(r => r.id !== S.edit.id); rebuild(); save(); closeModal(); render(); } break;
    case 'import': $('#file').click(); break;
    case 'update-base': updateBase(); break;
    case 'rm-pack': if (confirm('Удалить пакет «' + id + '»?')) { delete S.u.packs[id]; rebuild(); save(); render(); } break;
    case 'export-mine': download('moi-recepty.json', { name: 'Мои рецепты', version: 1, products: S.u.customProducts, recipes: S.u.customRecipes }); break;
    case 'export-backup': download('pantry-backup.json', { backup: true, u: { ...S.u, pantry: [...S.pantry] } }); break;
    case 'reset': if (confirm('Стереть ВСЕ ваши данные: продукты, рецепты, покупки?')) { S.u = { pantry: [], shop: [], staples: true, customProducts: [], customRecipes: [], packs: {} }; S.pantry = new Set(); rebuild(); await save(); render(); toast('Данные стёрты'); } break;
  }
});
document.addEventListener('input', ev => {
  const t = ev.target;
  if (t.id === 'pq') $('#sugg').innerHTML = suggHTML(t.value, 'pick', zoneOf());
  else if (t.id === 'eq') $('#esugg').innerHTML = suggHTML(t.value, 'e-add');
  else if (t.id === 'rq') { S.q[t.dataset.kind] = t.value; $('#rlist').innerHTML = recipesListHTML(t.dataset.kind); }
});
document.addEventListener('change', ev => {
  const t = ev.target;
  if (t.id === 'staples') { S.u.staples = t.checked; save(); }
  else if (t.id === 'file' && t.files[0]) { importFile(t.files[0]); t.value = ''; }
});
document.addEventListener('toggle', ev => {
  const d = ev.target; if (d.tagName !== 'DETAILS' || !d.dataset.cat) return;
  d.open ? S.open.add(d.dataset.cat) : S.open.delete(d.dataset.cat);
}, true);
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('#modal').hidden) closeModal(); });

/* ---------- запуск ---------- */
(async function init() {
  await DB.open();
  const u = await DB.get('u');
  if (u) S.u = { ...S.u, ...u };
  S.pantry = new Set(S.u.pantry);
  try { await loadBase(); } catch (e) { $('#app').innerHTML = '<div class="empty">Не удалось загрузить базу рецептов. Откройте приложение один раз с интернетом.</div>'; return; }
  rebuild();
  if ([...S.pantry].some(id => inZone(S.products.get(id) || {}, 'food'))) S.tab = 'recipes';
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
})();
