// ============================================================================
// main.js – Összeköti a motort, az AI-t és a UI-t.
// ============================================================================
import { createGameState, validateCards, drainEvents, PLAYER, AI } from './state.js';
import * as engine from './engine.js';
import { chooseAction, DIFFICULTIES } from './ai.js';
import * as ui from './ui.js';

const AI_FIRST_THINK_MIN = 1100; // ms – kör eleji gondolkodás az első lépés előtt
const AI_FIRST_THINK_MAX = 1500;
const AI_STEP_THINK_MIN = 600;   // ms – 0.6–1.0s gondolkodási idő lépések között
const AI_STEP_THINK_MAX = 1000;
const AI_MAX_ACTIONS = 40;       // biztonsági korlát egy körre
const DIFF_KEY = 'trashlords.difficulty';

const randomDelay = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

let cardData = null;
let state = null;
let gameId = 0;
let difficulty = loadDifficulty();

function loadDifficulty() {
  try {
    const saved = localStorage.getItem(DIFF_KEY);
    if (saved && DIFFICULTIES[saved]) return saved;
  } catch { /* localStorage nem elérhető */ }
  return 'normal';
}

function saveDifficulty(level) {
  try {
    localStorage.setItem(DIFF_KEY, level);
  } catch { /* localStorage nem elérhető */ }
}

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
  onDifficultyChange(next) {
    if (!DIFFICULTIES[next]) return;
    difficulty = next;
    saveDifficulty(difficulty);
    ui.setDifficulty(difficulty);
    ui.toast(`Nehézség: ${DIFFICULTIES[difficulty].label}`, 'info');
    refresh();
  },
};

async function runAiTurn() {
  const myGame = gameId;
  ui.setLocked(true);
  for (let i = 0; i < AI_MAX_ACTIONS; i++) {
    const delay = i === 0
      ? randomDelay(AI_FIRST_THINK_MIN, AI_FIRST_THINK_MAX)
      : randomDelay(AI_STEP_THINK_MIN, AI_STEP_THINK_MAX);
    await sleep(delay);
    if (myGame !== gameId) return; // közben új játék indult
    if (state.winner || state.current !== AI) break;
    const action = chooseAction(state, AI, difficulty) ?? { type: 'end' };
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
  ui.setDifficulty(difficulty);
  try {
    cardData = await loadCardData();
    await ui.preloadImages(cardData.cards);
    ui.setCatalog(cardData.cards);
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

// Fejlesztői hozzáférés a konzolból: TrashLords.state, TrashLords.engine, TrashLords.difficulty
window.TrashLords = {
  get state() { return state; },
  get difficulty() { return difficulty; },
  engine,
  newGame,
};

boot();
