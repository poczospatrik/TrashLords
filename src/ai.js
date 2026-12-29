// ============================================================================
// ai.js – Egyszerű, de értelmes AI ellenfél.
// chooseAction() mindig EGY következő lépést ad vissza, így a UI lépésenként
// animálhatja a gép körét:
//   { type: 'play', uid, target } | { type: 'attack', attackerUid, target } | { type: 'end' }
// ============================================================================
import { RULES, opponentOf } from './state.js';
import * as engine from './engine.js';

const unitValue = (u) =>
  u.attack * 2 + u.health + (engine.hasKeyword(u, 'taunt') ? 2 : 0) + (u.shield ? 2 : 0);

export function chooseAction(state, pid) {
  if (state.winner || state.current !== pid) return null;
  return choosePlay(state, pid) ?? chooseAttack(state, pid) ?? { type: 'end' };
}

// --- Kijátszás ------------------------------------------------------------------
function choosePlay(state, pid) {
  const me = state.players[pid];
  let best = null;
  for (const card of me.hand) {
    if (!engine.canPlayCard(state, pid, card.uid).ok) continue;
    const ev = evaluatePlay(state, pid, card);
    if (!ev || ev.score <= 0) continue;
    if (!best || ev.score > best.score) best = { ...ev, uid: card.uid };
  }
  return best ? { type: 'play', uid: best.uid, target: best.target ?? null } : null;
}

function evaluatePlay(state, pid, card) {
  const me = state.players[pid];
  let score = card.cost * 10 + 5;
  let target = null;

  if (card.type === 'unit') {
    score += unitValue(card);
    if (engine.hasKeyword(card, 'charge')) score += 3;
  }

  const fx = card.onPlay;
  if (fx) {
    switch (fx.type) {
      case 'draw': {
        const n = fx.amount ?? 1;
        const overflow = me.hand.length - 1 + n - RULES.maxHand;
        if (overflow > 0) score -= overflow * 15;
        if (me.deck.length < n) score -= 20; // ne fárassza magát
        score += n * 4;
        break;
      }
      case 'damageRandomEnemy':
        score += (fx.amount ?? 1) * 3;
        break;
      case 'damageTarget': {
        const pick = pickDamageTarget(state, pid, card, fx.amount ?? 1);
        if (!pick) return null;
        if (card.type === 'spell' && pick.score < 5) return null; // tartogatja jobb célpontra
        target = pick.target;
        score = card.type === 'spell' ? pick.score : score + pick.score;
        break;
      }
      case 'buffAllies': {
        const allies = me.board.length;
        const per = (fx.attack ?? 0) + (fx.health ?? 0);
        if (card.type === 'spell') {
          if (allies < 2) return null; // tartogatja, amíg érdemes
          score = card.cost * 6 + allies * per * 6;
        } else {
          score += allies * per * 5;
        }
        break;
      }
    }
  }
  return { score, target };
}

function pickDamageTarget(state, pid, card, amount) {
  const opp = state.players[opponentOf(pid)];
  const targets = engine.getPlayTargets(state, pid, card).filter((t) => t.owner === opp.id);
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
function chooseAttack(state, pid) {
  const me = state.players[pid];
  const opp = state.players[opponentOf(pid)];
  const ready = me.board.filter(engine.canUnitAttack).sort((a, b) => b.attack - a.attack);
  if (!ready.length) return null;

  const targets = engine.getAttackTargets(state, pid);
  const oppTaunts = opp.board.filter((u) => engine.hasKeyword(u, 'taunt'));
  const totalAtk = ready.reduce((s, u) => s + u.attack, 0);

  // Halálos csapás: ha nincs provokáló és az összes támadás elég, irány a hős.
  if (!oppTaunts.length && totalAtk >= opp.hp) {
    return { type: 'attack', attackerUid: ready[0].uid, target: engine.heroRef(opp.id) };
  }

  const lowHp = me.hp <= 8;
  let best = null;
  for (const a of ready) {
    for (const t of targets) {
      const s = scoreAttack(a, t, opp, lowHp);
      if (!best || s > best.score) best = { score: s, attackerUid: a.uid, target: t };
    }
  }
  if (best && best.score >= 0) return { type: 'attack', attackerUid: best.attackerUid, target: best.target };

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
