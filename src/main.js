// ============================================================================
// main.js – Összeköti a motort, az AI-t és a UI-t.
// ============================================================================
import { createGameState, validateCards, drainEvents, PLAYER, AI } from './state.js';
import * as engine from './engine.js';
import { chooseAction } from './ai.js';
import * as ui from './ui.js';

const AI_START_DELAY = 900;  // ms – mielőtt a Gép lépni kezd
const AI_STEP_DELAY = 950;   // ms – a Gép lépései között
const AI_MAX_ACTIONS = 40;   // biztonsági korlát egy körre

let cardData = null;
let state = null;
let gameId = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function refresh() {
  ui.render(state, drainEvents(state));
}

async function loadCardData() {
  const res = await fetch('data/cards.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`A data/cards.json nem tölthető be (HTTP ${res.status}).`);
  const json = await res.json();
  const raw = Array.isArray(json) ? json : json.cards;
  const { cards, errors } = validateCards(raw);
  errors.forEach((e) => console.warn('[cards.json]', e));
  if (!cards.length) throw new Error('A cards.json nem tartalmaz érvényes kártyát.');
  return { cards, decks: Array.isArray(json) ? null : json.decks ?? null };
}

function newGame() {
  gameId += 1;
  ui.setLocked(false);
  ui.resetSelection();
  state = createGameState({ cards: cardData.cards, decks: cardData.decks });
  engine.startGame(state);
  refresh();
  if (state.current === AI) runAiTurn();
}

function handleResult(result) {
  if (!result.ok) ui.toast(result.reason);
  refresh();
}

const handlers = {
  onPlay(uid, target) {
    handleResult(engine.playCard(state, PLAYER, uid, target));
  },
  onAttack(attackerUid, target) {
    handleResult(engine.attack(state, PLAYER, attackerUid, target));
  },
  onEndTurn() {
    const r = engine.endTurn(state, PLAYER);
    handleResult(r);
    if (r.ok && !state.winner && state.current === AI) runAiTurn();
  },
  onNewGame() {
    newGame();
  },
};

async function runAiTurn() {
  const myGame = gameId;
  ui.setLocked(true);
  await sleep(AI_START_DELAY);
  for (let i = 0; i < AI_MAX_ACTIONS; i++) {
    if (myGame !== gameId) return; // közben új játék indult
    if (state.winner || state.current !== AI) break;
    const action = chooseAction(state, AI) ?? { type: 'end' };
    let result;
    if (action.type === 'play') result = engine.playCard(state, AI, action.uid, action.target);
    else if (action.type === 'attack') result = engine.attack(state, AI, action.attackerUid, action.target);
    else result = engine.endTurn(state, AI);

    if (!result.ok) {
      console.warn('AI hibás lépés, kör vége:', action, result.reason);
      engine.endTurn(state, AI);
    }
    refresh();
    if (action.type === 'end' || !result.ok) break;
    await sleep(AI_STEP_DELAY);
  }
  if (myGame !== gameId) return;
  if (!state.winner && state.current === AI) { // biztonsági háló
    engine.endTurn(state, AI);
  }
  ui.setLocked(false);
  refresh();
}

async function boot() {
  ui.initUI(handlers);
  try {
    cardData = await loadCardData();
    await ui.preloadImages(cardData.cards);
    ui.showLoading(null);
    newGame();
  } catch (err) {
    console.error(err);
    ui.showLoading(
      `${err.message}<br><br>A játékot egy egyszerű helyi szerverről kell megnyitni, pl.:<br>` +
      `<code>python -m http.server 8000</code> → <code>http://localhost:8000</code>`,
      true,
    );
  }
}

// Fejlesztői hozzáférés a konzolból: TrashLords.state, TrashLords.engine
window.TrashLords = { get state() { return state; }, engine, newGame };

boot();
