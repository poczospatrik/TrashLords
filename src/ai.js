// ============================================================================
// ai.js – Állítható nehézségű AI ellenfél, láncolható onPlay effektekkel.
// chooseAction() mindig EGY következő lépést ad vissza, így a UI lépésenként
// animálhatja a gép körét:
//   { type: 'play', uid, target } | { type: 'attack', attackerUid, target } | { type: 'end' }
// ============================================================================
import { RULES, opponentOf } from './state.js';
import * as engine from './engine.js';

export const DIFFICULTIES = Object.freeze({
  easy: {
    id: 'easy',
    label: 'Könnyű',
    desc: 'Hibázik néha a célzásban és a cserékben, nem mindig számolja ki a halálos csapást.',
    playNoise: 42,
    randomPlayChance: 0.42,
    skipPlayChance: 0.25,
    randomTargetChance: 0.55,
    lethalChance: 0.1,
    attackNoise: 18,
    minAttackScore: -12,
    skipAttackChance: 0.16,
    minBuffAllies: 1,
    strictSpellGate: false,
  },
  normal: {
    id: 'normal',
    label: 'Normál',
    desc: 'Kiegyensúlyozott ellenfél: értelmesen játszik, de néha pontatlan.',
    playNoise: 28,
    randomPlayChance: 0.15,
    skipPlayChance: 0.08,
    randomTargetChance: 0.35,
    lethalChance: 0.45,
    attackNoise: 13,
    minAttackScore: -5,
    skipAttackChance: 0.06,
    minBuffAllies: 2,
    strictSpellGate: true,
  },
  hard: {
    id: 'hard',
    label: 'Nehéz',
    desc: 'A legerősebb gép: pontosan számol, jó cseréket keres és mindig megtalálja a halálos csapást.',
    playNoise: 0,
    randomPlayChance: 0,
    skipPlayChance: 0,
    randomTargetChance: 0,
    lethalChance: 1,
    attackNoise: 0,
    minAttackScore: 0,
    skipAttackChance: 0,
    minBuffAllies: 2,
    strictSpellGate: true,
  },
});

const unitValue = (u) =>
  u.attack * 2 + u.health + (engine.hasKeyword(u, 'taunt') ? 2 : 0) + (u.shield ? 2 : 0);

export function chooseAction(state, pid, difficulty = 'hard') {
  if (state.winner || state.current !== pid) return null;
  const cfg = DIFFICULTIES[difficulty] ?? DIFFICULTIES.hard;
  return choosePlay(state, pid, cfg) ?? chooseAttack(state, pid, cfg) ?? { type: 'end' };
}

// --- Kijátszás ------------------------------------------------------------------
function choosePlay(state, pid, cfg) {
  const me = state.players[pid];
  const candidates = [];
  for (const card of me.hand) {
    if (!engine.canPlayCard(state, pid, card.uid).ok) continue;
    const ev = evaluatePlay(state, pid, card, cfg);
    if (!ev || ev.score <= 0) continue;
    candidates.push({ ...ev, uid: card.uid });
  }
  if (!candidates.length) return null;

  // Könnyű fokozaton néha kihagy egy extra kijátszást, ha már van jelenléte vagy kevés a manája.
  if (cfg.skipPlayChance > 0 && (me.board.length >= 2 || me.mana <= 2) && state.rng() < cfg.skipPlayChance) {
    return null;
  }

  let pick;
  if (cfg.randomPlayChance > 0 && state.rng() < cfg.randomPlayChance) {
    pick = candidates[Math.floor(state.rng() * candidates.length)];
  } else {
    let bestScore = -Infinity;
    for (const c of candidates) {
      const s = c.score + (cfg.playNoise > 0 ? (state.rng() - 0.5) * cfg.playNoise : 0);
      if (s > bestScore) { bestScore = s; pick = c; }
    }
  }
  return pick ? { type: 'play', uid: pick.uid, target: pick.target ?? null } : null;
}

function evaluatePlay(state, pid, card, cfg) {
  const me = state.players[pid];
  const effects = engine.getEffects(card);
  let target = null;
  let effectScore = 0;
  let drawnSoFar = 0;
  let lastHealEffective = 0;

  for (const fx of effects) {
    switch (fx.type) {
      case 'draw': {
        const n = Math.max(1, fx.amount ?? 1);
        drawnSoFar += n;
        const overflow = Math.max(0, me.hand.length - 1 + drawnSoFar - RULES.maxHand);
        effectScore += n * 6 - overflow * 12 - (me.deck.length < drawnSoFar ? 20 : 0);
        break;
      }
      case 'damageRandomEnemy': {
        effectScore += (fx.amount ?? 1) * 3.5;
        break;
      }
      case 'damageTarget': {
        const pick = pickDamageTarget(state, pid, card, fx.amount ?? 1, cfg);
        if (!pick) return null;
        if (!target) target = pick.target;
        effectScore += pick.score;
        break;
      }
      case 'buffAllies': {
        const allies = me.board.length;
        const per = (fx.attack ?? 0) + (fx.health ?? 0);
        if (card.type === 'spell' && effects.length === 1 && allies < cfg.minBuffAllies) {
          return null;
        }
        effectScore += allies * per * 5;
        break;
      }
      case 'heal': {
        // Csak a ténylegesen visszatölthető életerő ér valamit; alacsony HP-nál sokkal többet.
        const effective = Math.min(fx.amount ?? 1, me.maxHp - me.hp);
        lastHealEffective = effective;
        const urgency = me.hp <= 8 ? 3 : me.hp <= 14 ? 1.5 : 0.7;
        effectScore += effective * 4 * urgency;
        break;
      }
      case 'manaLock': {
        effectScore += manaLockValue(state, pid, fx.amount ?? fx.manaLoss ?? 1);
        break;
      }
    }
  }

  let score;
  if (card.type === 'unit') {
    score = card.cost * 10 + 5 + unitValue(card) + (engine.hasKeyword(card, 'charge') ? 3 : 0) + effectScore;
  } else if (effects.length === 1 && effects[0].type === 'heal') {
    if (cfg.strictSpellGate && lastHealEffective <= 0) return null; // 20 HP-nál nem pazarolja
    score = 4 + card.cost * 4 + effectScore;
  } else {
    if (cfg.strictSpellGate && effectScore < 5) return null; // tartogatja jobb alkalomra
    score = card.cost * 5 + effectScore;
  }

  return { score, target };
}

/**
 * Mennyit ér az ellenfél lassítása: csak annyi mana számít, amennyit az ellenfél
 * a következő körében ténylegesen elveszít (a meglévő büntetés és a 0-s alsó határ miatt).
 * Középjátékban (4+ mana) többet ér, mert ott tervez nagyobb lapokat.
 */
function manaLockValue(state, pid, manaLoss) {
  const opp = state.players[opponentOf(pid)];
  const nextMax = Math.min(RULES.maxMana, opp.maxMana + 1);
  const available = Math.max(0, nextMax - (opp.nextTurnManaPenalty ?? 0));
  const real = Math.min(manaLoss, available);
  return real * (nextMax >= 4 ? 8 : 5);
}

function pickDamageTarget(state, pid, card, amount, cfg) {
  const opp = state.players[opponentOf(pid)];
  const targets = engine.getPlayTargets(state, pid, card).filter((t) => t.owner === opp.id);
  if (!targets.length) return null;

  if (cfg.randomTargetChance > 0 && state.rng() < cfg.randomTargetChance) {
    const pick = targets[Math.floor(state.rng() * targets.length)];
    return { target: pick, score: 12 };
  }

  let best = null;
  for (const t of targets) {
    let s;
    if (t.kind === 'hero') {
      s = opp.hp <= amount ? 1000 : opp.hp <= 10 ? amount * 4 : 2;
    } else {
      const u = opp.board.find((x) => x.uid === t.uid);
      if (u.shield) s = 6;
      else if (u.health <= amount) s = 20 + unitValue(u) * 3;
      else s = engine.hasKeyword(u, 'taunt') ? 8 : 3;
    }
    if (!best || s > best.score) best = { target: t, score: s };
  }
  return best;
}

// --- Támadás --------------------------------------------------------------------
function chooseAttack(state, pid, cfg) {
  const me = state.players[pid];
  const opp = state.players[opponentOf(pid)];
  const ready = me.board.filter(engine.canUnitAttack).sort((a, b) => b.attack - a.attack);
  if (!ready.length) return null;

  const targets = engine.getAttackTargets(state, pid);
  const oppTaunts = opp.board.filter((u) => engine.hasKeyword(u, 'taunt'));
  const totalAtk = ready.reduce((s, u) => s + u.attack, 0);

  // Halálos csapás: nehézségtől függő eséllyel ismeri fel.
  if (!oppTaunts.length && totalAtk >= opp.hp && cfg.lethalChance > 0 && state.rng() < cfg.lethalChance) {
    return { type: 'attack', attackerUid: ready[0].uid, target: engine.heroRef(opp.id) };
  }

  // Könnyű fokozaton néha elfelejt támadni, ha nincs azonnali veszély.
  if (cfg.skipAttackChance > 0 && me.hp > 10 && state.rng() < cfg.skipAttackChance) {
    return null;
  }

  const lowHp = me.hp <= 8;
  let best = null;
  for (const a of ready) {
    for (const t of targets) {
      const base = scoreAttack(a, t, opp, lowHp);
      const s = base + (cfg.attackNoise > 0 ? (state.rng() - 0.5) * cfg.attackNoise : 0);
      if (!best || s > best.score) best = { score: s, base, attackerUid: a.uid, target: t };
    }
  }
  if (best && best.base >= cfg.minAttackScore) {
    return { type: 'attack', attackerUid: best.attackerUid, target: best.target };
  }

  // Minden opció rossz. Provokálónál akkor is nekimegy, ha összefogva áttörhetik.
  if (oppTaunts.length) {
    const breakable = oppTaunts.find((t) => totalAtk >= t.health && (!t.shield || ready.length >= 2));
    if (breakable) {
      const weakest = [...ready].sort((x, y) => unitValue(x) - unitValue(y))[0];
      return { type: 'attack', attackerUid: weakest.uid, target: engine.unitRef(opp.id, breakable.uid) };
    }
  }
  return null;
}

function scoreAttack(a, t, opp, lowHp) {
  if (t.kind === 'hero') return a.attack * (opp.hp <= 10 ? 2 : 1.2) + 1;
  const u = opp.board.find((x) => x.uid === t.uid);
  const kills = !u.shield && a.attack >= u.health;
  const dies = !a.shield && u.attack > 0 && u.attack >= a.health;
  const vt = unitValue(u);
  const va = unitValue(a);
  let s;
  if (kills && !dies) s = 8 + vt * 1.5;          // tiszta nyereség
  else if (kills && dies) s = (vt - va) * 1.5 + 2; // csere – ha megéri
  else if (!kills && !dies) s = u.shield ? 3 : 0.5; // pajzs leverése / karcolás
  else s = -10;                                    // értelmetlen öngyilkosság
  if (lowHp) s += u.attack * 1.5;                  // védekező mód
  return s;
}
