// ============================================================================
// tools/balance_report.mjs – TrashLords kártyaegyensúly és AI nehézség elemző.
// Használat: node tools/balance_report.mjs [meccsszam]   (alap: 2000)
// ============================================================================
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createGameState,
  validateCards,
  drainEvents,
  PLAYER,
  AI,
  RULES,
} from '../src/state.js';
import * as engine from '../src/engine.js';
import { chooseAction, DIFFICULTIES } from '../src/ai.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const cardsPath = resolve(__dirname, '../data/cards.json');
const rawJson = JSON.parse(readFileSync(cardsPath, 'utf8'));
const { cards, errors } = validateCards(Array.isArray(rawJson) ? rawJson : rawJson.cards);

const gamesArg = Number.parseInt(process.argv[2] ?? '2000', 10);
const N = Number.isFinite(gamesArg) && gamesArg > 0 ? gamesArg : 2000;
const DIFF_GAMES = 400;

if (errors.length) {
  console.log('⚠️  Kártya-validálási figyelmeztetések:');
  for (const e of errors) console.log('  -', e);
} else {
  console.log(`✅ Validáció: ${cards.length} kártya, 0 hiba.`);
}

/** Szabad draft pakli: minden szabályos 0–3 példányú lap egyenlő eséllyel verseng. */
function buildFreeDraftDeck(cardList, rng = Math.random) {
  const counts = new Map(cardList.map((c) => [c.id, 0]));
  const deck = [];
  while (deck.length < RULES.deckSize) {
    const pool = cardList.filter((c) => counts.get(c.id) < RULES.maxCopies);
    const pick = pool[Math.floor(rng() * pool.length)];
    deck.push(pick.id);
    counts.set(pick.id, counts.get(pick.id) + 1);
  }
  return deck;
}

function makeStats(cardList) {
  const map = new Map();
  for (const c of cardList) {
    map.set(c.id, {
      id: c.id,
      name: c.name,
      type: c.type,
      cost: c.cost,
      // Deck power (free-draft: amikor egyik játékosnál TÖBB példány van, mint a másiknál)
      moreGames: 0,
      moreWins: 0,
      copyGames: 0,
      copyWins: 0,
      // Draw / Play stats
      drawnGames: 0,
      drawnWins: 0,
      playedGames: 0,
      playedWins: 0,
      drawnInstances: 0,
      playedInstances: 0,
    });
  }
  return map;
}

function simulateGame({ decks = null, diffPlayer = 'hard', diffAi = 'hard', firstPlayer = null, stats = null }) {
  const s = createGameState({ cards, decks, firstPlayer });
  const deckCounts = { [PLAYER]: new Map(), [AI]: new Map() };
  for (const pid of [PLAYER, AI]) {
    for (const c of s.players[pid].deck) {
      deckCounts[pid].set(c.cardId, (deckCounts[pid].get(c.cardId) ?? 0) + 1);
    }
  }

  const drawnSet = { [PLAYER]: new Set(), [AI]: new Set() };
  const playedSet = { [PLAYER]: new Set(), [AI]: new Set() };
  const drawnUids = { [PLAYER]: new Set(), [AI]: new Set() };
  const playedUids = { [PLAYER]: new Set(), [AI]: new Set() };

  engine.startGame(s);
  // Kezdő húzások rögzítése
  for (const ev of drainEvents(s)) {
    if (ev.type === 'draw') {
      const card = s.players[ev.owner].hand.find((c) => c.uid === ev.uid);
      if (card) {
        drawnSet[ev.owner].add(card.cardId);
        drawnUids[ev.owner].add(ev.uid);
      }
    }
  }

  let guard = 0;
  while (!s.winner && guard++ < 5000) {
    const pid = s.current;
    const diff = pid === PLAYER ? diffPlayer : diffAi;
    const action = chooseAction(s, pid, diff) ?? { type: 'end' };
    let r;
    if (action.type === 'play') r = engine.playCard(s, pid, action.uid, action.target);
    else if (action.type === 'attack') r = engine.attack(s, pid, action.attackerUid, action.target);
    else r = engine.endTurn(s, pid);

    if (!r.ok) {
      throw new Error(`Szabálytalan AI lépés (${diff}): ${JSON.stringify(action)} – ${r.reason}`);
    }

    for (const ev of drainEvents(s)) {
      if (ev.type === 'draw') {
        const card = s.players[ev.owner].hand.find((c) => c.uid === ev.uid)
          ?? s.players[ev.owner].board.find((c) => c.uid === ev.uid)
          ?? s.players[ev.owner].graveyard.find((c) => c.uid === ev.uid);
        if (card) {
          drawnSet[ev.owner].add(card.cardId);
          drawnUids[ev.owner].add(ev.uid);
        }
      } else if (ev.type === 'play') {
        playedSet[ev.owner].add(ev.card.cardId);
        playedUids[ev.owner].add(ev.uid);
      }
    }
  }

  if (!s.winner) throw new Error('Végtelen ciklus: nem született győztes.');

  if (stats) {
    for (const c of cards) {
      const st = stats.get(c.id);
      const pCount = deckCounts[PLAYER].get(c.id) ?? 0;
      const aCount = deckCounts[AI].get(c.id) ?? 0;

      if (pCount !== aCount) {
        const holder = pCount > aCount ? PLAYER : AI;
        st.moreGames += 1;
        if (s.winner === holder) st.moreWins += 1;
      }

      for (const pid of [PLAYER, AI]) {
        const won = s.winner === pid ? 1 : 0;
        const cnt = deckCounts[pid].get(c.id) ?? 0;
        if (cnt > 0) {
          st.copyGames += cnt;
          st.copyWins += won * cnt;
        }
        if (drawnSet[pid].has(c.id)) {
          st.drawnGames += 1;
          st.drawnWins += won;
        }
        if (playedSet[pid].has(c.id)) {
          st.playedGames += 1;
          st.playedWins += won;
        }
      }
    }
    for (const pid of [PLAYER, AI]) {
      for (const uid of drawnUids[pid]) {
        const card = s.players[pid].hand.find((x) => x.uid === uid)
          ?? s.players[pid].board.find((x) => x.uid === uid)
          ?? s.players[pid].graveyard.find((x) => x.uid === uid);
        if (card) stats.get(card.cardId).drawnInstances += 1;
      }
      for (const uid of playedUids[pid]) {
        const card = s.players[pid].board.find((x) => x.uid === uid)
          ?? s.players[pid].graveyard.find((x) => x.uid === uid);
        if (card) stats.get(card.cardId).playedInstances += 1;
      }
    }
  }

  return { winner: s.winner, turns: s.turn };
}

const pct = (w, g) => (g > 0 ? ((w / g) * 100).toFixed(1) + '%' : '  —  ');
const pad = (s, n) => String(s).padEnd(n);
const rpad = (s, n) => String(s).padStart(n);

function verdict(wr) {
  if (wr == null) return '—';
  if (wr >= 54) return '⚠️  ERŐS / OP-jelölt';
  if (wr <= 46) return '🔻 GYENGE';
  return '✅ OK';
}

// --- 1. szakasz: Szabad draft (elfogulatlan pakli-erősség) ----------------------
console.log(`\n=== 1. SZABAD DRAFT EGYENSÚLY (${N} meccs, Nehéz vs Nehéz) ===`);
const freeStats = makeStats(cards);
const freeWins = { [PLAYER]: 0, [AI]: 0, draw: 0 };
let freeTurns = 0;

for (let i = 0; i < N; i++) {
  const decks = {
    [PLAYER]: buildFreeDraftDeck(cards),
    [AI]: buildFreeDraftDeck(cards),
  };
  const res = simulateGame({ decks, diffPlayer: 'hard', diffAi: 'hard', stats: freeStats });
  freeWins[res.winner] += 1;
  freeTurns += res.turns;
}
console.log(`Eredmény: Játékos ${freeWins[PLAYER]} – Gép ${freeWins[AI]} – Döntetlen ${freeWins.draw} | Átlag kör: ${(freeTurns / N / 2).toFixed(1)} forduló`);

const ranked = [...freeStats.values()].map((st) => {
  const deckWr = st.moreGames > 0 ? (st.moreWins / st.moreGames) * 100 : null;
  const drawnWr = st.drawnGames > 0 ? (st.drawnWins / st.drawnGames) * 100 : null;
  const playedWr = st.playedGames > 0 ? (st.playedWins / st.playedGames) * 100 : null;
  const playRate = st.drawnInstances > 0 ? (st.playedInstances / st.drawnInstances) * 100 : null;
  return { ...st, deckWr, drawnWr, playedWr, playRate };
}).sort((a, b) => (b.deckWr ?? 50) - (a.deckWr ?? 50));

console.log(
  `\n${pad('Kártya', 26)} ${pad('Típus', 7)} ${rpad('Mana', 4)} ${rpad('Deck WR%', 9)} ${rpad('Minta', 6)} ${rpad('Húzva WR', 9)} ${rpad('Játszva WR', 11)} ${rpad('Kijátsz%', 9)}  Ítélet`
);
console.log('-'.repeat(108));
for (const r of ranked) {
  console.log(
    `${pad(r.name, 26)} ${pad(r.type === 'unit' ? 'unit' : 'spell', 7)} ${rpad(r.cost, 4)} ` +
    `${rpad(pct(r.moreWins, r.moreGames), 9)} ${rpad(r.moreGames, 6)} ` +
    `${rpad(pct(r.drawnWins, r.drawnGames), 9)} ${rpad(pct(r.playedWins, r.playedGames), 11)} ` +
    `${rpad(pct(r.playedInstances, r.drawnInstances), 9)}  ${verdict(r.deckWr)}`
  );
}

// --- 2. szakasz: Standard pakli-szimuláció --------------------------------------
console.log(`\n=== 2. STANDARD PAKLI (${N} meccs, Nehéz vs Nehéz) ===`);
const stdStats = makeStats(cards);
const stdWins = { [PLAYER]: 0, [AI]: 0, draw: 0 };
let stdTurns = 0;

for (let i = 0; i < N; i++) {
  const res = simulateGame({ decks: null, diffPlayer: 'hard', diffAi: 'hard', stats: stdStats });
  stdWins[res.winner] += 1;
  stdTurns += res.turns;
}
console.log(`Eredmény: Játékos ${stdWins[PLAYER]} – Gép ${stdWins[AI]} – Döntetlen ${stdWins.draw} | Átlag kör: ${(stdTurns / N / 2).toFixed(1)} forduló`);

const stdRanked = [...stdStats.values()]
  .sort((a, b) => (b.drawnGames ? b.drawnWins / b.drawnGames : 0) - (a.drawnGames ? a.drawnWins / a.drawnGames : 0));

console.log(
  `\n${pad('Kártya', 26)} ${rpad('Mana', 4)} ${rpad('Húzva WR', 9)} ${rpad('Játszva WR', 11)} ${rpad('Kijátsz%', 9)}`
);
console.log('-'.repeat(65));
for (const r of stdRanked) {
  console.log(
    `${pad(r.name, 26)} ${rpad(r.cost, 4)} ${rpad(pct(r.drawnWins, r.drawnGames), 9)} ` +
    `${rpad(pct(r.playedWins, r.playedGames), 11)} ${rpad(pct(r.playedInstances, r.drawnInstances), 9)}`
  );
}

// --- 3. szakasz: AI nehézségi szintek összehasonlítása --------------------------
console.log(`\n=== 3. AI NEHÉZSÉGI SZINTEK (${DIFF_GAMES} meccs / pár) ===`);
const matchups = [
  ['hard', 'normal'],
  ['normal', 'easy'],
  ['hard', 'easy'],
];
for (const [a, b] of matchups) {
  let aWins = 0;
  let bWins = 0;
  let draws = 0;
  for (let i = 0; i < DIFF_GAMES; i++) {
    const first = i % 2 === 0 ? PLAYER : AI;
    const res = simulateGame({ diffPlayer: a, diffAi: b, firstPlayer: first });
    if (res.winner === PLAYER) aWins += 1;
    else if (res.winner === AI) bWins += 1;
    else draws += 1;
  }
  console.log(
    `  ${pad(`${DIFFICULTIES[a].label} vs ${DIFFICULTIES[b].label}`, 20)}: ` +
    `${DIFFICULTIES[a].label} ${pct(aWins, DIFF_GAMES)} (${aWins}) – ${DIFFICULTIES[b].label} ${pct(bWins, DIFF_GAMES)} (${bWins})` +
    (draws ? ` – Döntetlen ${draws}` : '')
  );
}

// Összegzés
const opCards = ranked.filter((r) => r.deckWr != null && r.deckWr >= 54);
const weakCards = ranked.filter((r) => r.deckWr != null && r.deckWr <= 46);
console.log('\n=== ÖSSZEGZÉS ===');
console.log(`Túl erősnek tűnő (Deck WR >= 54%): ${opCards.length ? opCards.map((c) => `${c.name} (${c.deckWr.toFixed(1)}%)`).join(', ') : 'nincs'}`);
console.log(`Gyengének tűnő (Deck WR <= 46%):   ${weakCards.length ? weakCards.map((c) => `${c.name} (${c.deckWr.toFixed(1)}%)`).join(', ') : 'nincs'}`);
