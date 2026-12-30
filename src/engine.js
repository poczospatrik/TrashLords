// ============================================================================
// engine.js – Tiszta játékszabály-motor (UI-független).
// Minden akció { ok: true } vagy { ok: false, reason } értékkel tér vissza,
// a vizuális visszajelzéshez eseményeket tesz a state.events tömbbe.
// ============================================================================
import { RULES, PLAYER, AI, opponentOf, addLog, pushEvent, withArticle } from './state.js';

const OK = Object.freeze({ ok: true });
const fail = (reason) => ({ ok: false, reason });

// --- Célpont-referenciák -----------------------------------------------------
export const heroRef = (owner) => ({ kind: 'hero', owner });
export const unitRef = (owner, uid) => ({ kind: 'unit', owner, uid });
export function sameRef(a, b) {
  return !!a && !!b && a.kind === b.kind && a.owner === b.owner && (a.kind === 'hero' || a.uid === b.uid);
}

export function resolveRef(state, ref) {
  if (!ref) return null;
  const player = state.players[ref.owner];
  if (!player) return null;
  if (ref.kind === 'hero') return { kind: 'hero', player };
  const unit = player.board.find((u) => u.uid === ref.uid);
  return unit ? { kind: 'unit', unit, player } : null;
}

export function refName(state, ref) {
  const r = resolveRef(state, ref);
  if (!r) return '?';
  return r.kind === 'hero' ? `${r.player.name} (hős)` : r.unit.name;
}

// --- Lekérdezések ---------------------------------------------------------------
export const hasKeyword = (card, kw) => Array.isArray(card?.keywords) && card.keywords.includes(kw);

/**
 * Visszaadja a kártya onPlay effektjeit atomi tömbként.
 * Kezeli az egyes objektumokat és a régi kombinált típusokat is (ha valaki
 * megkerüli a state.validateCards-ot).
 */
export function getEffects(card) {
  const raw = card?.onPlay;
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  const out = [];
  for (const fx of list) {
    if (!fx) continue;
    if (fx.type === 'damageAndManaLock') {
      out.push({ type: 'damageTarget', amount: fx.amount ?? 1, target: fx.target ?? 'enemy' });
      out.push({ type: 'manaLock', amount: fx.manaLoss ?? fx.amount ?? 1 });
    } else if (fx.type === 'manaLockAndDraw') {
      out.push({ type: 'manaLock', amount: fx.manaLoss ?? 1 });
      const drawAmt = fx.draw ?? 1;
      if (drawAmt > 0) out.push({ type: 'draw', amount: drawAmt });
    } else {
      out.push(fx);
    }
  }
  return out;
}

const getTargetedEffect = (card) => getEffects(card).find((fx) => fx.type === 'damageTarget') ?? null;
export const needsTarget = (card) => Boolean(getTargetedEffect(card));
export const canUnitAttack = (unit) => !!unit && unit.canAttack && unit.attack > 0;

export function canPlayCard(state, pid, uid) {
  if (state.winner) return fail('A játék véget ért.');
  if (state.current !== pid) return fail('Nem te következel.');
  const p = state.players[pid];
  const card = p.hand.find((c) => c.uid === uid);
  if (!card) return fail('Ez a lap nincs a kezedben.');
  if (card.cost > p.mana) return fail(`Nincs elég mana (${card.cost} kell, ${p.mana} van).`);
  if (card.type === 'unit' && p.board.length >= RULES.maxBoard) return fail(`Megtelt a pálya (max. ${RULES.maxBoard} karakter).`);
  if (needsTarget(card) && getPlayTargets(state, pid, card).length === 0) return fail('Nincs érvényes célpont.');
  return { ok: true, card };
}

/** Célzott effektek (damageTarget) célpontjai. onPlay.target: "enemy" (alap) | "any". */
export function getPlayTargets(state, pid, card) {
  const targeted = getTargetedEffect(card);
  if (!targeted) return [];
  const scope = targeted.target ?? 'enemy';
  const opp = state.players[opponentOf(pid)];
  const targets = [...opp.board.map((u) => unitRef(opp.id, u.uid)), heroRef(opp.id)];
  if (scope === 'any') {
    const me = state.players[pid];
    targets.push(...me.board.map((u) => unitRef(pid, u.uid)), heroRef(pid));
  }
  return targets;
}

/** Támadási célpontok: ha van provokáló ellenséges karakter, csak azok. */
export function getAttackTargets(state, pid) {
  const opp = state.players[opponentOf(pid)];
  const taunts = opp.board.filter((u) => hasKeyword(u, 'taunt'));
  if (taunts.length) return taunts.map((u) => unitRef(opp.id, u.uid));
  return [...opp.board.map((u) => unitRef(opp.id, u.uid)), heroRef(opp.id)];
}

// --- Játék indítása és körök ------------------------------------------------------
export function startGame(state) {
  if (state.started) return OK;
  state.started = true;
  for (const pid of [PLAYER, AI]) {
    for (let i = 0; i < RULES.startingHand; i++) drawCard(state, pid, { silent: true });
  }
  addLog(state, `Új játék! Mindkét fél ${RULES.startingHand} lapot húzott. ${state.players[state.current].name} kezd.`, 'system');
  beginTurn(state);
  return OK;
}

function beginTurn(state) {
  const p = state.players[state.current];
  state.turn += 1;
  p.maxMana = Math.min(RULES.maxMana, p.maxMana + 1);
  const penalty = Math.max(0, p.nextTurnManaPenalty ?? 0);
  p.mana = Math.max(0, p.maxMana - penalty);
  p.nextTurnManaPenalty = 0;
  for (const u of p.board) u.canAttack = true;
  addLog(state, `— ${Math.ceil(state.turn / 2)}. kör: ${p.name} következik (${p.mana}/${p.maxMana} mana) —`, 'turn');
  pushEvent(state, { type: 'turn', owner: p.id });
  if (penalty > 0) {
    addLog(state, `⏳ Mana-lassítás: ${p.name} ebben a körben ${penalty} manával kevesebbet kapott.`, p.id);
    pushEvent(state, { type: 'manaPenaltyApplied', owner: p.id, amount: penalty });
  }
  drawCard(state, p.id);
  cleanup(state);
}

export function endTurn(state, pid) {
  if (state.winner) return fail('A játék véget ért.');
  if (state.current !== pid) return fail('Nem te következel.');
  addLog(state, `${state.players[pid].name} befejezte a körét.`);
  state.current = opponentOf(pid);
  beginTurn(state);
  return OK;
}

// --- Húzás -------------------------------------------------------------------------
export function drawCard(state, pid, { silent = false } = {}) {
  const p = state.players[pid];
  if (p.deck.length === 0) {
    p.fatigue += 1;
    addLog(state, `🥀 ${p.name} paklija üres! Fáradtság: ${p.fatigue} sebzés.`, pid);
    dealDamage(state, heroRef(pid), p.fatigue);
    return null;
  }
  const card = p.deck.pop();
  if (p.hand.length >= RULES.maxHand) {
    p.graveyard.push(card);
    addLog(state, `🔥 ${p.name} keze tele van – ${withArticle(card.name)} elégett.`, pid);
    pushEvent(state, { type: 'burn', owner: pid, card: { ...card } });
    return null;
  }
  p.hand.push(card);
  pushEvent(state, { type: 'draw', owner: pid, uid: card.uid });
  if (!silent) {
    addLog(state, pid === PLAYER ? `🃏 ${p.name} húzott: ${card.name}.` : `🃏 ${p.name} húzott egy lapot.`, pid);
  }
  return card;
}

function drawCards(state, pid, n) {
  for (let i = 0; i < n && !state.winner; i++) drawCard(state, pid);
}

// --- Kijátszás -------------------------------------------------------------------
export function playCard(state, pid, uid, target = null) {
  const check = canPlayCard(state, pid, uid);
  if (!check.ok) return check;
  const card = check.card;
  if (needsTarget(card)) {
    const targets = getPlayTargets(state, pid, card);
    if (!targets.some((t) => sameRef(t, target))) return fail('Válassz érvényes célpontot.');
  }
  const p = state.players[pid];
  p.mana -= card.cost;
  p.hand.splice(p.hand.indexOf(card), 1);

  if (card.type === 'unit') {
    card.canAttack = hasKeyword(card, 'charge');
    p.board.push(card);
    addLog(state, `▶ ${p.name} kijátszotta: ${card.name} (${card.attack}/${card.health}, ${card.cost} mana)${card.canAttack ? ' – Roham!' : ''}`);
  } else {
    p.graveyard.push(card);
    addLog(state, `✨ ${p.name} varázsolt: ${card.name} (${card.cost} mana)`);
  }
  pushEvent(state, { type: 'play', owner: pid, uid: card.uid, cardType: card.type, card: { ...card } });

  resolveOnPlay(state, pid, card, target);
  cleanup(state);
  return OK;
}

function resolveOnPlay(state, pid, card, target) {
  const effects = getEffects(card);
  if (!effects.length) return;
  const p = state.players[pid];
  const opp = state.players[opponentOf(pid)];

  for (const fx of effects) {
    if (state.winner || state.players[PLAYER].hp <= 0 || state.players[AI].hp <= 0) break;

    switch (fx.type) {
      case 'draw': {
        const n = Math.max(1, fx.amount ?? 1);
        addLog(state, `📜 ${card.name}: ${n} lap húzása.`);
        drawCards(state, pid, n);
        break;
      }
      case 'damageRandomEnemy': {
        const amount = fx.amount ?? 1;
        // Csak az élő karaktereket célozzuk (láncban egy korábbi effekt már nullázhatott HP-t).
        const pool = [...opp.board.filter((u) => u.health > 0).map((u) => unitRef(opp.id, u.uid)), heroRef(opp.id)];
        const pick = pool[Math.floor(state.rng() * pool.length)];
        addLog(state, `🎲 ${card.name} → ${amount} sebzés véletlenszerűen: ${refName(state, pick)}`);
        pushEvent(state, { type: 'effect', source: card.uid, target: pick });
        dealDamage(state, pick, amount);
        break;
      }
      case 'damageTarget': {
        const amount = fx.amount ?? 1;
        addLog(state, `🎯 ${card.name} → ${amount} sebzés: ${refName(state, target)}`);
        pushEvent(state, { type: 'effect', source: card.uid, target });
        dealDamage(state, target, amount);
        break;
      }
      case 'buffAllies': {
        const a = fx.attack ?? 0;
        const h = fx.health ?? 0;
        const allies = p.board.filter((u) => u.uid !== card.uid && u.health > 0);
        const parts = [];
        if (a) parts.push(`+${a} támadás`);
        if (h) parts.push(`+${h} életerő`);
        if (!allies.length) {
          addLog(state, `📣 ${card.name}: nincs kit erősíteni.`);
          break;
        }
        for (const u of allies) {
          u.attack += a;
          u.health += h;
          u.maxHealth += h;
          pushEvent(state, { type: 'buff', ref: unitRef(pid, u.uid), attack: a, health: h });
        }
        addLog(state, `📣 ${card.name} → ${parts.join(', ')} ${allies.length} szövetségesnek.`);
        break;
      }
      case 'heal': {
        // target: "allyHero" (alap) – a kijátszó hőse gyógyul, legfeljebb a maximumig.
        const amount = Math.max(0, fx.amount ?? 1);
        healHero(state, pid, amount, card.name);
        break;
      }
      case 'manaLock': {
        applyManaLock(state, opp.id, fx.amount ?? fx.manaLoss ?? 1, card.name);
        break;
      }
      default:
        console.warn('Ismeretlen onPlay effekt:', fx);
    }
  }
}

/** Hős gyógyítása, legfeljebb a maximális életerőig. Visszaadja a ténylegesen gyógyított mennyiséget. */
export function healHero(state, pid, amount, sourceName) {
  const p = state.players[pid];
  const healed = Math.max(0, Math.min(amount, p.maxHp - p.hp));
  if (healed <= 0) {
    addLog(state, `💚 ${sourceName}: ${p.name} hőse már teljes életerőn van.`);
    return 0;
  }
  p.hp += healed;
  addLog(state, `💚 ${sourceName}: ${p.name} hőse +${healed} HP (${p.hp}/${p.maxHp})`);
  pushEvent(state, { type: 'heal', ref: heroRef(pid), amount: healed });
  return healed;
}

/** Mana-lassítás: a célpont játékos következő saját körében ennyivel kevesebb manát kap. */
export function applyManaLock(state, targetPid, amount, sourceName) {
  if (!(amount > 0)) return;
  const t = state.players[targetPid];
  t.nextTurnManaPenalty = (t.nextTurnManaPenalty ?? 0) + amount;
  addLog(state, `⏳ ${sourceName}: ${t.name} következő körében -${amount} mana (összesen -${t.nextTurnManaPenalty}).`);
  pushEvent(state, { type: 'manaLock', ref: heroRef(targetPid), amount });
}

// --- Támadás ----------------------------------------------------------------------
export function attack(state, pid, attackerUid, target) {
  if (state.winner) return fail('A játék véget ért.');
  if (state.current !== pid) return fail('Nem te következel.');
  const attacker = state.players[pid].board.find((u) => u.uid === attackerUid);
  if (!attacker) return fail('Nincs ilyen karakter a pályán.');
  if (!canUnitAttack(attacker)) {
    return fail(attacker.attack <= 0 ? 'Ennek a karakternek nincs támadóereje.' : 'Ez a karakter most nem támadhat.');
  }
  const targets = getAttackTargets(state, pid);
  if (!targets.some((t) => sameRef(t, target))) {
    const oppHasTaunt = state.players[opponentOf(pid)].board.some((u) => hasKeyword(u, 'taunt'));
    return fail(oppHasTaunt ? 'Előbb a provokáló karaktert kell megtámadnod!' : 'Érvénytelen célpont.');
  }

  attacker.canAttack = false;
  addLog(state, `⚔️ ${attacker.name} támad → ${refName(state, target)}`);
  pushEvent(state, { type: 'attack', attacker: unitRef(pid, attackerUid), target });

  const resolved = resolveRef(state, target);
  if (resolved.kind === 'unit') {
    // Egyidejű sebzés: mindkét értéket előre rögzítjük.
    const toDefender = attacker.attack;
    const toAttacker = resolved.unit.attack;
    dealDamage(state, target, toDefender);
    dealDamage(state, unitRef(pid, attackerUid), toAttacker);
  } else {
    dealDamage(state, target, attacker.attack);
  }
  cleanup(state);
  return OK;
}

// --- Sebzés, halál, győzelem ---------------------------------------------------------
export function dealDamage(state, ref, amount) {
  if (!(amount > 0)) return 0;
  const r = resolveRef(state, ref);
  if (!r) return 0;
  if (r.kind === 'unit') {
    const u = r.unit;
    if (u.shield) {
      u.shield = false;
      addLog(state, `🛡️ ${u.name} pajzsa elnyelte a(z) ${amount} sebzést.`);
      pushEvent(state, { type: 'shield', ref });
      return 0;
    }
    u.health -= amount;
    addLog(state, `💥 ${u.name}: -${amount} (${Math.max(0, u.health)} HP maradt)`);
    pushEvent(state, { type: 'damage', ref, amount });
    return amount;
  }
  r.player.hp -= amount;
  addLog(state, `💥 ${r.player.name} hőse: -${amount} (${Math.max(0, r.player.hp)} HP)`);
  pushEvent(state, { type: 'damage', ref, amount });
  return amount;
}

function cleanup(state) {
  for (const pid of [PLAYER, AI]) {
    const p = state.players[pid];
    const dead = p.board.filter((u) => u.health <= 0);
    for (const u of dead) {
      pushEvent(state, { type: 'death', ref: unitRef(pid, u.uid), card: { ...u } });
      addLog(state, `💀 ${u.name} elpusztult.`);
      p.graveyard.push(u);
    }
    if (dead.length) p.board = p.board.filter((u) => u.health > 0);
  }
  checkWinner(state);
}

export function checkWinner(state) {
  if (state.winner) return state.winner;
  const pDead = state.players[PLAYER].hp <= 0;
  const aDead = state.players[AI].hp <= 0;
  if (!pDead && !aDead) return null;
  state.winner = pDead && aDead ? 'draw' : pDead ? AI : PLAYER;
  const text = { draw: '🤝 Döntetlen! Mindkét hős elesett.', [PLAYER]: '🏆 Győzelem! A Gép hőse elesett.', [AI]: '☠️ Vereség! A hősöd elesett.' };
  addLog(state, text[state.winner], 'system');
  pushEvent(state, { type: 'gameOver', winner: state.winner });
  return state.winner;
}
