// ============================================================================
// state.js – Játékállapot létrehozása, kártyaadat-validálás, segédfüggvények.
// Nem függ a DOM-tól, Node alatt is futtatható.
// ============================================================================

export const RULES = Object.freeze({
  startingHp: 20,
  deckSize: 20,
  maxCopies: 3,
  startingHand: 4,
  maxHand: 7,
  maxBoard: 5,
  maxMana: 10,
});

export const PLAYER = 'player';
export const AI = 'ai';

export const KEYWORDS = Object.freeze({
  taunt: { label: 'Provokálás', icon: '🚧', desc: 'Amíg ez a karakter lent van, az ellenfél csak őt támadhatja.' },
  charge: { label: 'Roham', icon: '⚡', desc: 'Kijátszás után azonnal támadhat.' },
  shield: { label: 'Pajzs', icon: '🛡️', desc: 'Az első beérkező sebzést teljesen elnyeli, majd eltűnik.' },
});

export const ONPLAY_TYPES = Object.freeze([
  'draw',
  'damageRandomEnemy',
  'damageTarget',
  'buffAllies',
  'heal',
  'manaLock',
]);

/**
 * Normalizálja a kártya onPlay mezőjét validált atomi effekt-tömbbé.
 * Elfogad egyetlen objektumot vagy objektumok tömbjét, és visszafelé
 * kompatibilisen kibontja a régi kombinált típusokat is.
 */
export function normalizeOnPlay(rawOnPlay, where = '', errors = []) {
  if (!rawOnPlay) return [];
  const rawList = Array.isArray(rawOnPlay) ? rawOnPlay : [rawOnPlay];
  const result = [];
  let targetCount = 0;

  for (const fx of rawList) {
    if (!fx || typeof fx !== 'object' || typeof fx.type !== 'string') {
      errors.push(`${where}: érvénytelen onPlay effekt – kihagyva.`);
      continue;
    }
    if (fx.type === 'damageAndManaLock') {
      result.push({ type: 'damageTarget', amount: fx.amount ?? 1, target: fx.target ?? 'enemy' });
      targetCount += 1;
      result.push({ type: 'manaLock', amount: fx.manaLoss ?? fx.amount ?? 1 });
      continue;
    }
    if (fx.type === 'manaLockAndDraw') {
      result.push({ type: 'manaLock', amount: fx.manaLoss ?? 1 });
      const drawAmt = fx.draw ?? 1;
      if (drawAmt > 0) result.push({ type: 'draw', amount: drawAmt });
      continue;
    }
    if (!ONPLAY_TYPES.includes(fx.type)) {
      errors.push(`${where}: ismeretlen onPlay típus "${fx.type}" – kihagyva.`);
      continue;
    }
    if (fx.type === 'manaLock') {
      result.push({ ...fx, amount: fx.amount ?? fx.manaLoss ?? 1 });
      continue;
    }
    if (fx.type === 'damageTarget') {
      targetCount += 1;
    }
    result.push({ ...fx });
  }

  if (targetCount > 1) {
    errors.push(`${where}: több damageTarget effekt van egy kártyán – ugyanazt az egy kiválasztott célpontot fogják használni.`);
  }
  return result;
}

export function opponentOf(pid) {
  return pid === PLAYER ? AI : PLAYER;
}

// --- Magyar névelő segéd ("a" / "az") --------------------------------------
const VOWELS = 'aáeéiíoóöőuúüűAÁEÉIÍOÓÖŐUÚÜŰ';
export function withArticle(word) {
  return (VOWELS.includes(String(word).charAt(0)) ? 'az ' : 'a ') + word;
}

// --- Kártyaadat validálás ---------------------------------------------------
/**
 * Ellenőrzi és normalizálja a cards.json tartalmát.
 * A hibás lapokat kihagyja, a hibákat/figyelmeztetéseket visszaadja.
 */
export function validateCards(rawCards) {
  const errors = [];
  const cards = [];
  const seen = new Set();
  if (!Array.isArray(rawCards)) {
    return { cards, errors: ['A "cards" mezőnek tömbnek kell lennie.'] };
  }
  rawCards.forEach((raw, i) => {
    const where = `#${i} (${raw?.id ?? 'id nélkül'})`;
    if (!raw || typeof raw.id !== 'string' || !raw.id) return errors.push(`${where}: hiányzó "id".`);
    if (seen.has(raw.id)) return errors.push(`${where}: duplikált id.`);
    if (raw.type !== 'unit' && raw.type !== 'spell') return errors.push(`${where}: a "type" csak "unit" vagy "spell" lehet.`);
    if (!Number.isFinite(raw.cost) || raw.cost < 0) return errors.push(`${where}: érvénytelen "cost".`);
    if (raw.type === 'unit') {
      if (!Number.isFinite(raw.attack) || raw.attack < 0) return errors.push(`${where}: érvénytelen "attack".`);
      if (!Number.isFinite(raw.health) || raw.health < 1) return errors.push(`${where}: érvénytelen "health".`);
    }
    const keywords = (Array.isArray(raw.keywords) ? raw.keywords : []).filter((k) => {
      if (KEYWORDS[k]) return true;
      errors.push(`${where}: ismeretlen kulcsszó "${k}" – kihagyva.`);
      return false;
    });
    const onPlay = normalizeOnPlay(raw.onPlay, where, errors);
    seen.add(raw.id);
    cards.push({
      id: raw.id,
      name: String(raw.name ?? raw.id),
      type: raw.type,
      cost: Math.min(10, Math.floor(raw.cost)),
      attack: raw.type === 'unit' ? Math.floor(raw.attack) : 0,
      health: raw.type === 'unit' ? Math.floor(raw.health) : 0,
      keywords,
      onPlay,
      description: String(raw.description ?? ''),
      flavorText: String(raw.flavorText ?? ''),
      image: raw.image === undefined ? `assets/cards/${raw.id}.png` : String(raw.image || ''),
      imageFocus: raw.imageFocus ? String(raw.imageFocus) : '',
    });
  });
  return { cards, errors };
}

// --- Pakli -------------------------------------------------------------------
export function shuffle(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Ellenőriz egy kártya-id listát a paklíszabályok szerint. */
export function validateDeck(ids, cardMap) {
  const errors = [];
  if (!Array.isArray(ids)) return ['A pakli nem tömb.'];
  if (ids.length !== RULES.deckSize) errors.push(`A pakli ${ids.length} lapos, ${RULES.deckSize} kellene.`);
  const counts = {};
  for (const id of ids) {
    if (!cardMap.has(id)) errors.push(`Ismeretlen kártya a pakliban: "${id}".`);
    counts[id] = (counts[id] ?? 0) + 1;
  }
  for (const [id, n] of Object.entries(counts)) {
    if (n > RULES.maxCopies) errors.push(`"${id}" ${n} példányban szerepel (max. ${RULES.maxCopies}).`);
  }
  return errors;
}

/**
 * Véletlen, szabályos pakli: ha elfér, minden lapból 1 példány, a maradék
 * helyet súlyozott véletlennel tölti fel (az olcsóbb lapok valószínűbbek).
 */
export function buildRandomDeck(cards, rng = Math.random) {
  const capacity = cards.length * RULES.maxCopies;
  if (capacity < RULES.deckSize) {
    throw new Error(`Túl kevés kártya (${cards.length}) egy ${RULES.deckSize} lapos paklihoz (max. ${RULES.maxCopies} példány/lap).`);
  }
  const counts = new Map(cards.map((c) => [c.id, 0]));
  const deck = [];
  if (cards.length <= RULES.deckSize) {
    for (const c of cards) { deck.push(c.id); counts.set(c.id, 1); }
  }
  while (deck.length < RULES.deckSize) {
    const pool = cards.filter((c) => counts.get(c.id) < RULES.maxCopies);
    const weights = pool.map((c) => Math.max(1, 7 - c.cost));
    let r = rng() * weights.reduce((a, b) => a + b, 0);
    let pick = pool[pool.length - 1];
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r <= 0) { pick = pool[i]; break; }
    }
    deck.push(pick.id);
    counts.set(pick.id, counts.get(pick.id) + 1);
  }
  return deck;
}

// --- Kártyapéldány -------------------------------------------------------------
export function createCardInstance(state, def, owner) {
  return {
    uid: `c${state.nextUid++}`,
    cardId: def.id,
    owner,
    name: def.name,
    type: def.type,
    cost: def.cost,
    attack: def.attack,
    baseAttack: def.attack,
    health: def.health,
    maxHealth: def.health,
    baseHealth: def.health,
    keywords: [...def.keywords],
    onPlay: Array.isArray(def.onPlay) ? def.onPlay.map((fx) => ({ ...fx })) : (def.onPlay ? [{ ...def.onPlay }] : []),
    description: def.description,
    flavorText: def.flavorText,
    image: def.image,
    imageFocus: def.imageFocus ?? '',
    shield: def.keywords.includes('shield'),
    canAttack: false,
  };
}

// --- Állapot létrehozása -------------------------------------------------------
/**
 * Új játékállapot. A kezdő húzásokat és az első kört az engine.startGame() végzi.
 * @param {{cards: object[], decks?: {player?: string[], ai?: string[]}, rng?: () => number, firstPlayer?: string}} opts
 */
export function createGameState({ cards, decks = null, rng = Math.random, firstPlayer = null }) {
  const cardMap = new Map(cards.map((c) => [c.id, c]));
  const state = {
    players: {},
    current: firstPlayer ?? (rng() < 0.5 ? PLAYER : AI),
    turn: 0,
    started: false,
    winner: null, // 'player' | 'ai' | 'draw'
    log: [],
    events: [],
    nextUid: 1,
    nextLogId: 1,
    rng,
  };

  const names = { [PLAYER]: 'Játékos', [AI]: 'Gép' };
  for (const pid of [PLAYER, AI]) {
    let ids = decks?.[pid];
    if (ids) {
      const errs = validateDeck(ids, cardMap);
      if (errs.length) {
        console.warn(`[pakli:${pid}] Érvénytelen, véletlen pakli készül helyette:`, errs);
        ids = null;
      }
    }
    if (!ids) ids = buildRandomDeck(cards, rng);
    const player = {
      id: pid,
      name: names[pid],
      hp: RULES.startingHp,
      maxHp: RULES.startingHp,
      mana: 0,
      maxMana: 0,
      nextTurnManaPenalty: 0, // a következő saját kör elején ennyivel kevesebb mana töltődik vissza
      deck: [],
      hand: [],
      board: [],
      graveyard: [],
      fatigue: 0,
    };
    player.deck = shuffle(ids.map((id) => createCardInstance(state, cardMap.get(id), pid)), rng);
    state.players[pid] = player;
  }
  return state;
}

// --- Napló és események ----------------------------------------------------------
/** kind: 'player' | 'ai' | 'system' | 'turn' – alapértelmezés: aki éppen lép. */
export function addLog(state, text, kind = state.current) {
  state.log.push({ id: state.nextLogId++, text, kind });
  if (state.log.length > 200) state.log.splice(0, state.log.length - 200);
}

/** Vizuális visszajelzéshez gyűjtött események (a UI üríti ki). */
export function pushEvent(state, event) {
  state.events.push(event);
}

export function drainEvents(state) {
  const ev = state.events;
  state.events = [];
  return ev;
}
