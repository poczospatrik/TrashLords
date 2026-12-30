// ============================================================================
// ui.js – DOM renderelés, kattintás/célzás, harcnapló, vizuális visszajelzések.
// A szabályokat NEM módosítja közvetlenül: a műveleteket a main.js-ben
// regisztrált handlerek hajtják végre az engine-en keresztül.
// ============================================================================
import { PLAYER, AI, KEYWORDS, RULES } from './state.js';
import * as engine from './engine.js';
import { DIFFICULTIES } from './ai.js';

const $ = (sel, root = document) => root.querySelector(sel);
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);

const view = {
  state: null,
  handlers: null,
  locked: false,
  selectedAttacker: null, // saját karakter uid-ja
  pendingCard: null,      // célzásra váró kézben lévő lap uid-ja
  cardIndex: new Map(),   // uid -> kártya (hover előnézethez)
  logState: null,
  logLastId: 0,
  toastTimer: null,
  toastActive: false,
  difficulty: 'normal',
  catalog: [],
  galleryFilter: 'all',
  gallerySearch: '',
  gallerySort: 'cost-asc',
};
const imageOk = new Map(); // képútvonal -> betölthető-e

// --- Placeholder grafikák ----------------------------------------------------------
const SILHOUETTE_SVG = `<svg class="ph-svg" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="36" r="17"/><path d="M14 100c0-22 16-38 36-38s36 16 36 38z"/></svg>`;
const SPELL_SVG = `<svg class="ph-svg" viewBox="0 0 100 100" aria-hidden="true"><path d="M50 8l9 27h28l-23 17 9 28-23-17-23 17 9-28-23-17h28z"/></svg>`;

function hashHue(str) {
  let h = 0;
  for (const ch of String(str)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % 360;
}
function initials(name) {
  return String(name).split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}

// --- Inicializálás -------------------------------------------------------------------
export function initUI(handlers) {
  view.handlers = handlers;
  const game = $('#game');
  game.addEventListener('click', onGameClick);
  game.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (clearSelection()) rerender();
  });
  document.addEventListener('mouseover', onHover);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (isGalleryOpen()) { closeGallery(); return; }
      if (isHelpOpen()) { closeHelp(); return; }
      if (clearSelection()) rerender();
    }
  });
  // Kártyagyűjtemény ablak
  for (const btn of document.querySelectorAll('[data-open-gallery]')) btn.addEventListener('click', openGallery);
  $('#gallery-close').addEventListener('click', closeGallery);
  $('#gallery').addEventListener('click', (e) => { if (e.target.id === 'gallery') closeGallery(); });
  for (const btn of document.querySelectorAll('[data-gallery-filter]')) {
    btn.addEventListener('click', () => {
      view.galleryFilter = btn.dataset.galleryFilter;
      for (const b of document.querySelectorAll('[data-gallery-filter]')) {
        b.classList.toggle('active', b === btn);
      }
      renderGallery();
    });
  }
  $('#gallery-search').addEventListener('input', (e) => {
    view.gallerySearch = e.target.value.trim().toLowerCase();
    renderGallery();
  });
  $('#gallery-sort').addEventListener('change', (e) => {
    view.gallerySort = e.target.value;
    renderGallery();
  });
  // Segítség ablak
  for (const btn of document.querySelectorAll('[data-open-help]')) btn.addEventListener('click', openHelp);
  $('#help-close').addEventListener('click', closeHelp);
  $('#help').addEventListener('click', (e) => { if (e.target.id === 'help') closeHelp(); });
  try {
    if (!localStorage.getItem('trashlords.helpSeen')) openHelp();
  } catch { /* localStorage nem elérhető – nem gond */ }
  $('#end-turn-btn').addEventListener('click', () => {
    if (!canAct()) return;
    clearSelection();
    view.handlers.onEndTurn();
  });
  $('#new-game-btn').addEventListener('click', () => view.handlers.onNewGame());
  $('#restart-btn').addEventListener('click', () => {
    if (!view.state || view.state.winner || confirm('Biztosan új játékot kezdesz? Az aktuális meccs elvész.')) {
      view.handlers.onNewGame();
    }
  });
  for (const btn of document.querySelectorAll('.diff-btn[data-difficulty]')) {
    btn.addEventListener('click', () => view.handlers.onDifficultyChange?.(btn.dataset.difficulty));
  }
  showPreview(null);
}

/** Előtölti a kártyaképeket; a hiányzók placeholdert kapnak (nincs törött kép). */
export function preloadImages(cards) {
  const srcs = [...new Set(cards.map((c) => c.image).filter(Boolean))];
  return Promise.all(srcs.map((src) => new Promise((resolve) => {
    const img = new Image();
    const done = (ok) => { imageOk.set(src, ok); resolve(); };
    const timer = setTimeout(() => done(false), 4000);
    img.onload = () => { clearTimeout(timer); done(true); };
    img.onerror = () => { clearTimeout(timer); done(false); };
    img.src = src;
  })));
}

export function setLocked(locked) {
  view.locked = locked;
  document.body.classList.toggle('ui-locked', locked);
}

export function setDifficulty(level) {
  if (!DIFFICULTIES[level]) return;
  view.difficulty = level;
  for (const btn of document.querySelectorAll('.diff-btn[data-difficulty]')) {
    const k = btn.dataset.difficulty;
    const active = k === level;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    if (DIFFICULTIES[k]?.desc) btn.title = DIFFICULTIES[k].desc;
  }
}

// --- Kártyagyűjtemény ablak ----------------------------------------------------------
export function setCatalog(cards) {
  view.catalog = (cards ?? []).map((c) => ({
    ...c,
    uid: `cat_${c.id}`,
    cardId: c.id,
    baseAttack: c.attack,
    maxHealth: c.health,
    baseHealth: c.health,
    shield: Array.isArray(c.keywords) && c.keywords.includes('shield'),
  }));
  if (isGalleryOpen()) renderGallery();
}

const isGalleryOpen = () => !$('#gallery').classList.contains('hidden');
export function openGallery() {
  renderGallery();
  $('#gallery').classList.remove('hidden');
  $('#gallery-close').focus();
}
export function closeGallery() {
  $('#gallery').classList.add('hidden');
}

function renderGallery() {
  const grid = $('#gallery-grid');
  const countEl = $('#gallery-count');
  const q = view.gallerySearch;

  let list = view.catalog.filter((c) => {
    if (view.galleryFilter !== 'all' && c.type !== view.galleryFilter) return false;
    if (!q) return true;
    const kwText = c.keywords.map((k) => `${k} ${KEYWORDS[k]?.label ?? ''}`).join(' ');
    const hay = `${c.name} ${c.description} ${c.flavorText} ${kwText}`.toLowerCase();
    return hay.includes(q);
  });

  if (view.gallerySort === 'cost-desc') {
    list.sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name, 'hu'));
  } else if (view.gallerySort === 'name-asc') {
    list.sort((a, b) => a.name.localeCompare(b.name, 'hu'));
  } else {
    list.sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, 'hu'));
  }

  const units = view.catalog.filter((c) => c.type === 'unit').length;
  const spells = view.catalog.filter((c) => c.type === 'spell').length;
  countEl.textContent = list.length === view.catalog.length
    ? `${view.catalog.length} kártya (${units} karakter · ${spells} varázslat)`
    : `${list.length} / ${view.catalog.length} kártya`;

  if (!list.length) {
    grid.innerHTML = '<p class="gallery-empty">Nincs a szűrésnek megfelelő kártya.</p>';
    return;
  }

  grid.innerHTML = list.map((c) => `
    <div class="gallery-item">
      ${cardHTML(c, { zone: 'gallery' })}
      ${c.flavorText ? `<p class="gallery-flavor">„${esc(c.flavorText)}”</p>` : ''}
    </div>
  `).join('');
}

// --- Segítség (szabályok) ablak --------------------------------------------------------
const isHelpOpen = () => !$('#help').classList.contains('hidden');
export function openHelp() {
  $('#help').classList.remove('hidden');
  $('#help-close').focus();
}
export function closeHelp() {
  $('#help').classList.add('hidden');
  try { localStorage.setItem('trashlords.helpSeen', '1'); } catch { /* nem gond */ }
}

export function resetSelection() {
  clearSelection();
}

export function showLoading(text, isError = false) {
  const el = $('#loading');
  el.classList.toggle('hidden', text == null);
  if (text != null) {
    $('#loading-title').textContent = isError ? 'Hiba történt' : 'Betöltés…';
    $('#loading-text').innerHTML = text;
  }
}

export function toast(msg, type = 'warn') {
  const el = $('#hint');
  el.textContent = msg;
  el.className = `hint ${type}`;
  view.toastActive = true;
  clearTimeout(view.toastTimer);
  view.toastTimer = setTimeout(() => {
    view.toastActive = false;
    if (view.state) renderHint(view.state);
  }, 2400);
}

// --- Állapot-segédek ----------------------------------------------------------------
function canAct() {
  const s = view.state;
  return !!s && !view.locked && !s.winner && s.current === PLAYER;
}

function clearSelection() {
  const had = !!(view.selectedAttacker || view.pendingCard);
  view.selectedAttacker = null;
  view.pendingCard = null;
  return had;
}

function currentTargets(state) {
  if (view.pendingCard) {
    const card = state.players[PLAYER].hand.find((c) => c.uid === view.pendingCard);
    return card ? engine.getPlayTargets(state, PLAYER, card) : [];
  }
  if (view.selectedAttacker) return engine.getAttackTargets(state, PLAYER);
  return [];
}

const isTarget = (targets, ref) => targets.some((t) => engine.sameRef(t, ref));
const rerender = () => view.state && render(view.state, []);

// --- Renderelés ----------------------------------------------------------------------
export function render(state, events = []) {
  view.state = state;
  const me = state.players[PLAYER];

  // Elavult kijelölések törlése
  if (view.selectedAttacker && !(state.current === PLAYER && engine.canUnitAttack(me.board.find((u) => u.uid === view.selectedAttacker)))) view.selectedAttacker = null;
  if (view.pendingCard && !me.hand.some((c) => c.uid === view.pendingCard)) view.pendingCard = null;
  if (state.winner || state.current !== PLAYER) clearSelection();

  const ghosts = captureGhosts(events);
  const targets = currentTargets(state);
  view.cardIndex.clear();

  renderHero(state, AI, targets);
  renderHero(state, PLAYER, targets);
  renderEnemyHand(state);
  renderBoard(state, AI, targets);
  renderBoard(state, PLAYER, targets);
  renderHand(state);
  renderMidBar(state);
  renderLog(state);
  renderGameOver(state);

  document.body.classList.toggle('targeting', !!(view.pendingCard || view.selectedAttacker));
  playEffects(events, ghosts);
}

function renderHero(state, pid, targets) {
  const p = state.players[pid];
  const el = $(`#hero-${pid}`);
  const ref = engine.heroRef(pid);
  el.classList.toggle('active-turn', state.current === pid && !state.winner);
  el.classList.toggle('target-valid', isTarget(targets, ref));
  el.classList.toggle('low-hp', p.hp <= 5);

  let crystals = '';
  for (let i = 0; i < RULES.maxMana; i++) {
    const cls = i < p.mana ? 'full' : i < p.maxMana ? 'spent' : 'locked';
    crystals += `<span class="crystal ${cls}"></span>`;
  }
  const penalty = p.nextTurnManaPenalty ?? 0;
  const penaltyBadge = penalty > 0
    ? `<span class="mana-penalty" title="Mana-lassítás: a következő saját körében ${penalty} manával kevesebbet kap.">⏳ -${penalty} mana</span>`
    : '';
  const diffLabel = DIFFICULTIES[view.difficulty]?.label ?? '';
  const heroTitle = pid === PLAYER ? 'Te' : `A Gép <span class="ai-diff-tag">${esc(diffLabel)}</span>`;
  el.innerHTML = `
    <div class="hero-portrait">${pid === PLAYER ? '🧑‍🎤' : '🤖'}</div>
    <div class="hero-info">
      <div class="hero-name">${heroTitle}</div>
      <div class="hero-hp" title="Életerő">❤️ <b>${Math.max(0, p.hp)}</b><small>/${p.maxHp}</small></div>
    </div>
    <div class="hero-meta">
      <div class="mana" title="Mana: elérhető / maximum">${penaltyBadge}<span class="mana-pill"><span class="mana-drop">💧</span><b class="mana-cur">${p.mana}</b><span class="mana-max">/${p.maxMana}</span></span></div>
      <div class="crystals">${crystals}</div>
      <div class="deck-info" title="Pakli / kéz">🂠 ${p.deck.length} · ✋ ${p.hand.length}/${RULES.maxHand}</div>
    </div>`;
}

function renderEnemyHand(state) {
  const n = state.players[AI].hand.length;
  $('#hand-ai').innerHTML = Array.from({ length: n }, () => '<div class="card-back"></div>').join('');
}

function renderBoard(state, pid, targets) {
  const p = state.players[pid];
  const myTurn = state.current === PLAYER && !state.winner;
  let html = '';
  for (const u of p.board) {
    view.cardIndex.set(u.uid, u);
    const cls = [];
    if (pid === PLAYER && myTurn && engine.canUnitAttack(u)) cls.push('ready');
    if (u.uid === view.selectedAttacker) cls.push('selected');
    if (isTarget(targets, engine.unitRef(pid, u.uid))) cls.push('target-valid');
    if (engine.hasKeyword(u, 'taunt')) cls.push('taunt');
    if (!u.canAttack && pid === PLAYER) cls.push('exhausted');
    html += cardHTML(u, { zone: 'board', owner: pid, classes: cls.join(' ') });
  }
  for (let i = p.board.length; i < RULES.maxBoard; i++) html += '<div class="slot"></div>';
  $(`#board-${pid}`).innerHTML = html;
}

function renderHand(state) {
  const hand = state.players[PLAYER].hand;
  const el = $('#hand-player');
  el.style.setProperty('--hand-count', String(Math.max(1, hand.length)));
  el.innerHTML = hand.map((c) => {
    view.cardIndex.set(c.uid, c);
    const cls = [];
    if (state.current === PLAYER && !state.winner) {
      cls.push(engine.canPlayCard(state, PLAYER, c.uid).ok ? 'playable' : 'unplayable');
    }
    if (c.uid === view.pendingCard) cls.push('selected');
    return cardHTML(c, { zone: 'hand', owner: PLAYER, classes: cls.join(' ') });
  }).join('');
}

function renderMidBar(state) {
  const ind = $('#turn-indicator');
  const btn = $('#end-turn-btn');
  const round = Math.ceil(state.turn / 2);
  if (state.winner) {
    ind.textContent = 'Vége a játéknak';
    ind.className = 'turn-indicator';
  } else if (state.current === PLAYER) {
    ind.innerHTML = `<b>A te köröd</b> · ${round}. kör`;
    ind.className = 'turn-indicator mine';
  } else {
    ind.innerHTML = `<b>A Gép köre</b> · ${round}. kör <span class="dots"><i></i><i></i><i></i></span>`;
    ind.className = 'turn-indicator theirs';
  }
  const mine = canAct();
  btn.disabled = !mine;
  const me = state.players[PLAYER];
  const anyMove = me.hand.some((c) => engine.canPlayCard(state, PLAYER, c.uid).ok) || me.board.some(engine.canUnitAttack);
  btn.classList.toggle('suggest', mine && !anyMove);
  renderHint(state);
}

function renderHint(state) {
  if (view.toastActive) return;
  const el = $('#hint');
  el.className = 'hint';
  if (state.winner) el.textContent = '';
  else if (state.current !== PLAYER) el.textContent = 'A Gép gondolkodik…';
  else if (view.pendingCard) el.textContent = 'Válassz célpontot! (Jobb klikk / Esc: mégse)';
  else if (view.selectedAttacker) el.textContent = 'Válaszd ki, kit támadsz! (Jobb klikk / Esc: mégse)';
  else el.textContent = 'Kattints egy lapra a kijátszáshoz, vagy egy zöld keretes karakterre a támadáshoz.';
}

function renderLog(state) {
  const ul = $('#log');
  if (view.logState !== state) {
    ul.innerHTML = '';
    view.logState = state;
    view.logLastId = 0;
  }
  const fresh = state.log.filter((e) => e.id > view.logLastId);
  if (!fresh.length) return;
  for (const entry of fresh) {
    const li = document.createElement('li');
    li.className = `log-${entry.kind}`;
    li.textContent = entry.text;
    ul.prepend(li);
  }
  view.logLastId = fresh[fresh.length - 1].id;
  while (ul.children.length > 150) ul.lastChild.remove();
}

function renderGameOver(state) {
  const el = $('#gameover');
  if (!state.winner) { el.classList.add('hidden'); return; }
  const titles = { [PLAYER]: '🏆 Győzelem!', [AI]: '💀 Vereség', draw: '🤝 Döntetlen' };
  const texts = {
    [PLAYER]: 'Lenyomtad a Gépet. A lakótelep a tiéd!',
    [AI]: 'A Gép ezúttal jobb volt. Visszavágó?',
    draw: 'Mindkét hős egyszerre esett el.',
  };
  const diffLabel = DIFFICULTIES[view.difficulty]?.label ?? '';
  $('#gameover-title').textContent = titles[state.winner];
  $('#gameover-text').textContent = `${texts[state.winner]} (${diffLabel} · ${Math.ceil(state.turn / 2)}. körben)`;
  el.classList.remove('hidden');
  el.dataset.result = state.winner;
}

// --- Kártya HTML --------------------------------------------------------------------
function artHTML(card) {
  const hue = hashHue(card.cardId);
  if (card.image && imageOk.get(card.image)) {
    // Átlátszó hátterű figura színes "háttérfal" előtt; a fókusz kártyánként állítható.
    const focus = card.imageFocus ? `--focus:${esc(card.imageFocus)};` : '';
    return `<div class="card-art has-img" style="--hue:${hue};${focus}"><img src="${esc(card.image)}" alt="${esc(card.name)}" draggable="false"></div>`;
  }
  return `<div class="card-art placeholder" style="--hue:${hue}">
      ${card.type === 'unit' ? SILHOUETTE_SVG : SPELL_SVG}
      <span class="ph-initials">${esc(initials(card.name))}</span>
    </div>`;
}

function cardHTML(card, { zone, owner = '', classes = '' }) {
  const isUnit = card.type === 'unit';
  const kws = card.keywords
    .filter((k) => KEYWORDS[k] && (k !== 'shield' || card.shield))
    .map((k) => `<span class="kw kw-${k}" title="${esc(KEYWORDS[k].label + ': ' + KEYWORDS[k].desc)}">${KEYWORDS[k].icon}<span class="kw-label"> ${KEYWORDS[k].label}</span></span>`)
    .join('');
  const atkCls = card.attack > card.baseAttack ? 'buffed' : card.attack < card.baseAttack ? 'debuffed' : '';
  const hpCls = card.health < card.maxHealth ? 'damaged' : card.health > card.baseHealth ? 'buffed' : '';
  const stats = isUnit
    ? `<div class="card-stats"><span class="stat atk ${atkCls}" title="Támadás">${card.attack}</span><span class="stat hp ${hpCls}" title="Életerő">${card.health}</span></div>`
    : `<div class="card-typeline">Varázslat</div>`;
  return `<div class="card ${card.type} zone-${zone} ${card.shield ? 'has-shield' : ''} ${classes}" data-zone="${zone}" data-uid="${card.uid}" data-owner="${owner}">
    <div class="card-cost" title="Mana költség">${card.cost}</div>
    ${artHTML(card)}
    <div class="card-name">${esc(card.name)}</div>
    ${kws ? `<div class="card-keywords">${kws}</div>` : ''}
    <div class="card-text">${esc(card.description)}</div>
    ${stats}
  </div>`;
}

// --- Előnézet (hover) ------------------------------------------------------------------
function onHover(e) {
  const el = e.target.closest?.('.card[data-uid]');
  if (!el || el.dataset.zone === 'preview' || el.dataset.zone === 'showcase' || el.dataset.zone === 'gallery') return;
  const card = view.cardIndex.get(el.dataset.uid);
  if (card) showPreview(card);
}

function showPreview(card) {
  const el = $('#preview');
  if (!card) {
    el.innerHTML = '<p class="preview-empty">Vidd az egeret egy kártya fölé a részletekhez.</p>';
    return;
  }
  const kwList = card.keywords.filter((k) => KEYWORDS[k])
    .map((k) => `<li><b>${KEYWORDS[k].icon} ${KEYWORDS[k].label}:</b> ${esc(KEYWORDS[k].desc)}</li>`).join('');
  el.innerHTML = `
    <div class="preview-card">${cardHTML(card, { zone: 'preview' })}</div>
    <div class="preview-info">
      <div class="preview-title">${esc(card.name)} <span>${card.type === 'unit' ? `Karakter · ${card.attack}/${card.health}` : 'Varázslat'} · ${card.cost} mana</span></div>
      ${card.description ? `<p class="preview-desc">${esc(card.description)}</p>` : ''}
      ${card.flavorText ? `<p class="flavor">„${esc(card.flavorText)}”</p>` : ''}
      ${kwList ? `<ul class="kw-list">${kwList}</ul>` : ''}
    </div>`;
}

// --- Kattintás és célzás -----------------------------------------------------------------
function onGameClick(e) {
  const s = view.state;
  if (!s || !canAct()) return;
  const el = e.target.closest('[data-zone]');
  if (!el) {
    if (clearSelection()) rerender();
    return;
  }
  const { zone, owner, uid } = el.dataset;
  const ref = zone === 'hero' ? engine.heroRef(owner) : zone === 'board' ? engine.unitRef(owner, uid) : null;
  const targets = currentTargets(s);

  // 1) Célzó varázslat / effekt folyamatban
  if (view.pendingCard) {
    const cardUid = view.pendingCard;
    if (ref && isTarget(targets, ref)) {
      clearSelection();
      view.handlers.onPlay(cardUid, ref);
      return;
    }
    clearSelection();
    if (zone === 'hand' && uid === cardUid) { rerender(); return; }
    if (zone !== 'hand') { toast('Érvénytelen célpont – kijátszás megszakítva.'); rerender(); return; }
  }

  // 2) Kiválasztott támadó
  if (view.selectedAttacker) {
    const attackerUid = view.selectedAttacker;
    if (ref && isTarget(targets, ref)) {
      clearSelection();
      view.handlers.onAttack(attackerUid, ref);
      return;
    }
    if (ref && owner === AI) {
      const taunt = s.players[AI].board.some((u) => engine.hasKeyword(u, 'taunt'));
      toast(taunt ? 'Előbb a provokáló 🚧 karaktert kell megtámadnod!' : 'Ezt nem támadhatod.');
      shake(el);
      return;
    }
    clearSelection();
    if (zone === 'board' && uid === attackerUid) { rerender(); return; }
  }

  // 3) Új művelet indítása
  if (zone === 'hand') {
    const check = engine.canPlayCard(s, PLAYER, uid);
    if (!check.ok) { toast(check.reason); shake(el); rerender(); return; }
    if (engine.needsTarget(check.card)) {
      view.pendingCard = uid;
      rerender();
      return;
    }
    view.handlers.onPlay(uid, null);
    return;
  }
  if (zone === 'board' && owner === PLAYER) {
    const unit = s.players[PLAYER].board.find((u) => u.uid === uid);
    if (engine.canUnitAttack(unit)) {
      view.selectedAttacker = uid;
      rerender();
      return;
    }
    toast(unit.attack <= 0 ? 'Ennek a karakternek nincs támadóereje.' : 'Ez a karakter ebben a körben már nem támadhat (zzz).');
    shake(el);
  }
  rerender();
}

// --- Vizuális effektek ------------------------------------------------------------------
function findRefEl(ref) {
  if (!ref) return null;
  if (ref.kind === 'hero') return $(`#hero-${ref.owner}`);
  return $(`.card[data-zone="board"][data-uid="${ref.uid}"]`);
}

function flash(el, cls, ms = 650) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth; // animáció újraindítása
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), ms);
}
let screenFxTimer = null;
function flashScreen(cls, ms = 750) {
  const el = $('#screen-fx');
  if (!el) return;
  el.classList.remove('fx-damage', 'fx-heal');
  void el.offsetWidth;
  el.classList.add(cls);
  clearTimeout(screenFxTimer);
  screenFxTimer = setTimeout(() => el.classList.remove('fx-damage', 'fx-heal'), ms);
}

const shake = (el) => flash(el, 'shake', 400);

const floaterCount = new WeakMap();
function floater(el, text, cls) {
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const n = floaterCount.get(el) ?? 0;
  floaterCount.set(el, n + 1);
  const f = document.createElement('div');
  f.className = `floater ${cls}`;
  f.textContent = text;
  f.style.left = `${rect.left + rect.width / 2}px`;
  f.style.top = `${rect.top + rect.height / 2 - n * 22}px`;
  document.body.appendChild(f);
  setTimeout(() => { f.remove(); floaterCount.set(el, Math.max(0, (floaterCount.get(el) ?? 1) - 1)); }, 1100);
}

/** A halott karakterek elemeit még az újrarajzolás előtt lemásoljuk "szellemnek". */
function captureGhosts(events) {
  const ghosts = new Map();
  for (const ev of events) {
    if (ev.type !== 'death') continue;
    const el = findRefEl(ev.ref);
    if (el) ghosts.set(ev.ref.uid, { clone: el.cloneNode(true), rect: el.getBoundingClientRect() });
  }
  return ghosts;
}

function playEffects(events, ghosts) {
  for (const { clone, rect } of ghosts.values()) {
    clone.classList.remove('ready', 'selected', 'target-valid');
    clone.classList.add('ghost');
    Object.assign(clone.style, {
      position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`,
      width: `${rect.width}px`, height: `${rect.height}px`, margin: '0',
    });
    document.body.appendChild(clone);
    setTimeout(() => clone.remove(), 1000);
  }
  const elFor = (ref) => findRefEl(ref) ?? (ref?.kind === 'unit' ? ghosts.get(ref.uid)?.clone : null);

  for (const ev of events) {
    switch (ev.type) {
      case 'damage': {
        const el = elFor(ev.ref);
        flash(el, 'hit', 750);
        floater(el, `-${ev.amount}`, 'dmg');
        if (ev.ref?.kind === 'hero' && ev.ref.owner === PLAYER) flashScreen('fx-damage', 720);
        break;
      }
      case 'shield': {
        const el = elFor(ev.ref);
        flash(el, 'shield-pop');
        floater(el, 'Pajzs!', 'shield');
        break;
      }
      case 'buff': {
        const el = elFor(ev.ref);
        flash(el, 'buffed-flash');
        floater(el, `+${ev.attack}/+${ev.health}`, 'buff');
        break;
      }
      case 'heal': {
        const el = elFor(ev.ref);
        flash(el, 'heal-flash', 780);
        floater(el, `+${ev.amount} HP`, 'heal');
        if (ev.ref?.kind === 'hero' && ev.ref.owner === PLAYER) flashScreen('fx-heal', 780);
        break;
      }
      case 'manaLock': {
        const el = elFor(ev.ref);
        flash(el, 'mana-lock-flash');
        floater(el, `⏳ -${ev.amount} mana`, 'mana');
        break;
      }
      case 'manaPenaltyApplied':
        floater(elFor(engine.heroRef(ev.owner)), `-${ev.amount} mana`, 'mana');
        if (ev.owner === PLAYER) toast(`Mana-lassítás: ebben a körben ${ev.amount} manával kevesebbet kaptál.`);
        break;
      case 'attack':
        flash(elFor(ev.attacker), ev.attacker.owner === PLAYER ? 'lunge-up' : 'lunge-down', 450);
        flash(elFor(ev.target), 'targeted', 450);
        break;
      case 'effect':
        flash(elFor(ev.target), 'targeted', 450);
        break;
      case 'play':
        if (ev.cardType === 'unit') flash(findRefEl(engine.unitRef(ev.owner, ev.uid)), 'just-played', 600);
        if (ev.owner === AI || ev.cardType === 'spell') showcase(ev.card, ev.owner);
        break;
      case 'burn':
        if (ev.owner === PLAYER) toast(`Tele a kezed – ${ev.card.name} elégett!`);
        break;
      case 'turn':
        banner(ev.owner === PLAYER ? 'A te köröd!' : 'A Gép köre', ev.owner);
        break;
    }
  }
}

function banner(text, owner) {
  const el = $('#banner');
  el.textContent = text;
  el.className = `banner ${owner}`;
  flash(el, 'show', 1300);
}

function showcase(card, owner) {
  const el = $('#showcase');
  view.showcaseCard = card;
  el.innerHTML = `<div class="showcase-label">${owner === PLAYER ? 'Kijátszottad' : 'A Gép kijátszotta'}:</div>${cardHTML(card, { zone: 'showcase' })}`;
  clearTimeout(view.showcaseTimer);
  el.classList.add('show');
  view.showcaseTimer = setTimeout(() => el.classList.remove('show'), owner === AI ? 1500 : 1000);
}
