import { chance, pickWeighted } from './rng';
import { courtLineup, opponent, type CourtPlayer } from './rules';
import type {
  BallQuality,
  PlayerId,
  RallyAction,
  RallyContext,
  RallyEndReason,
  RallyOutcome,
  RallyResolver,
  RandomSource,
  TeamSide,
} from './types';

type AttackResult = Extract<RallyAction, { type: 'attack' }>['result'];

/**
 * Parametry rozkładu bazowego. Wartości są zbliżone do średnich z ligi męskiej (ok. 62% skutecznego wyjścia
 * spod zagrywki), ale nie zależą od zawodników — do czasu modelu statystyk z SIM-19.
 */
export interface BaselineRallyParams {
  aceRate: number;
  serviceErrorRate: number;
  /** Przy asie: szansa, że przyjmujący dotknął piłki (nieudane przyjęcie), a nie została czysto. */
  aceTouchedRate: number;
  /** Jakość przyjęcia zagrywki, która nie była asem ani błędem. */
  reception: Readonly<Record<BallQuality, number>>;
  /** Jakość obrony po ataku, który nie skończył akcji. */
  dig: Readonly<Record<BallQuality, number>>;
  /** Wynik ataku w zależności od jakości piłki, z której drużyna budowała akcję. */
  attack: Readonly<Record<BallQuality, Readonly<Record<AttackResult, number>>>>;
  /** Piłka w grze po ataku: szansa, że wcześniej dotknął jej blok. */
  blockTouchRate: number;
  /** Szansa dotknięcia siatki przez blokującego (punkt dla atakujących). */
  netFaultRate: number;
  /** Szansa błędu rozegrania (podwójne odbicie, piłka niesiona). */
  setErrorRate: number;
  /** Kiwka rozgrywającego z drugiej piłki, gdy jest w pierwszej linii i dostał dobrą piłkę. */
  setterDumpRate: number;
  /** Bezpiecznik długości wymiany: po tylu atakach piłka nie może już zostać obroniona. */
  maxAttacks: number;
}

export const baselineRallyParams: BaselineRallyParams = {
  aceRate: 0.06,
  serviceErrorRate: 0.15,
  aceTouchedRate: 0.6,
  reception: { perfect: 0.35, positive: 0.4, negative: 0.25 },
  dig: { perfect: 0.15, positive: 0.45, negative: 0.4 },
  attack: {
    perfect: { kill: 0.52, error: 0.08, blocked: 0.07, in_play: 0.33 },
    positive: { kill: 0.45, error: 0.09, blocked: 0.1, in_play: 0.36 },
    negative: { kill: 0.36, error: 0.11, blocked: 0.12, in_play: 0.41 },
  },
  blockTouchRate: 0.35,
  netFaultRate: 0.015,
  setErrorRate: 0.008,
  setterDumpRate: 0.04,
  maxAttacks: 12,
};

/** Wagi wyboru atakującego: [pierwsza linia, druga linia] dla każdej pozycji i jakości piłki. */
const attackerWeights: Record<BallQuality, Record<CourtPlayer['role'], readonly [number, number]>> = {
  perfect: { OH: [1.2, 0.5], OPP: [1.3, 1.0], MB: [1.4, 0], S: [0, 0], L: [0, 0] },
  positive: { OH: [1.4, 0.4], OPP: [1.4, 1.0], MB: [0.8, 0], S: [0, 0], L: [0, 0] },
  negative: { OH: [1.6, 0.3], OPP: [1.6, 1.2], MB: [0.1, 0], S: [0, 0], L: [0, 0] },
};

const receiverWeight = (p: CourtPlayer) => (p.role === 'L' ? 3 : p.role === 'OH' ? 2.5 : 0);
const blockerWeight = (p: CourtPlayer) => (p.role === 'MB' ? 2 : p.role === 'S' ? 0.7 : 1);
const diggerWeight = (p: CourtPlayer) =>
  p.role === 'L' ? 3 : !p.frontRow ? (p.role === 'S' ? 0.8 : 1.5) : p.role === 'MB' ? 0.3 : 0.5;

const weighted = <T extends string>(rng: RandomSource, record: Readonly<Record<T, number>>): T =>
  pickWeighted(rng, Object.entries(record) as [T, number][]);

/** Losuje zawodnika z wagami; gdy wszystkie wagi są zerowe, wybiera równo spośród `players`. */
function pickPlayer(rng: RandomSource, players: readonly CourtPlayer[], weight: (player: CourtPlayer) => number): PlayerId {
  const entries = players.map(player => [player.playerId, weight(player)] as const).filter(([, w]) => w > 0);
  return pickWeighted(rng, entries.length > 0 ? entries : players.map(player => [player.playerId, 1] as const));
}

/**
 * Bazowy resolver: rozgrywa wymianę zagranie po zagraniu (zagrywka → przyjęcie → rozegranie → atak →
 * blok / obrona → kontratak…). Zawodników wybiera według pozycji i strefy, ale bez ich statystyk.
 */
export function createBaselineRallyResolver(params: BaselineRallyParams = baselineRallyParams): RallyResolver {
  return (context: RallyContext, rng: RandomSource): RallyOutcome => {
    const { serving, rotations, teams } = context;
    const receiving = opponent(serving);
    const court: Record<TeamSide, CourtPlayer[]> = {
      A: courtLineup(teams.A, rotations.A, serving === 'A'),
      B: courtLineup(teams.B, rotations.B, serving === 'B'),
    };
    const actions: RallyAction[] = [];
    const end = (winner: TeamSide, reason: RallyEndReason, playerId: PlayerId): RallyOutcome => ({
      winner,
      reason,
      playerId,
      actions,
    });

    // Zagrywka i przyjęcie.
    const serverId = rotations[serving][1];
    const serveRoll = rng.next();
    if (serveRoll < params.aceRate) {
      actions.push({ type: 'serve', side: serving, playerId: serverId, result: 'ace' });
      if (chance(rng, params.aceTouchedRate)) {
        const receiverId = pickPlayer(rng, court[receiving], receiverWeight);
        actions.push({ type: 'reception', side: receiving, playerId: receiverId, result: 'error' });
      }
      return end(serving, 'ace', serverId);
    }
    if (serveRoll < params.aceRate + params.serviceErrorRate) {
      actions.push({ type: 'serve', side: serving, playerId: serverId, result: 'error' });
      return end(receiving, 'service_error', serverId);
    }
    actions.push({ type: 'serve', side: serving, playerId: serverId, result: 'in' });
    let firstTouch = pickPlayer(rng, court[receiving], receiverWeight);
    let quality = weighted(rng, params.reception);
    actions.push({ type: 'reception', side: receiving, playerId: firstTouch, result: quality });

    // Kolejne ataki: drużyna `attacking` buduje akcję z piłki o jakości `quality`, którą zagrał `firstTouch`.
    let attacking = receiving;
    for (let attackNo = 1; ; attackNo++) {
      const defending = opponent(attacking);
      const own = court[attacking];
      // Rozgrywa rozgrywający, a gdy to on bronił — libero, atakujący albo ktokolwiek inny.
      const setter =
        [own.find(p => p.role === 'S'), own.find(p => p.role === 'L'), own.find(p => p.role === 'OPP')].find(
          p => p !== undefined && p.playerId !== firstTouch,
        ) ?? own.find(p => p.playerId !== firstTouch)!;

      let attackerId: PlayerId;
      if (setter.role === 'S' && setter.frontRow && quality !== 'negative' && chance(rng, params.setterDumpRate)) {
        attackerId = setter.playerId; // kiwka z drugiej piłki — bez rozegrania
      } else {
        const hitters = own.filter(p => p.playerId !== setter.playerId && p.role !== 'L');
        attackerId = pickPlayer(rng, hitters, p => attackerWeights[quality][p.role][p.frontRow ? 0 : 1]);
        const setResult = chance(rng, params.setErrorRate) ? 'error' : 'ok';
        actions.push({ type: 'set', side: attacking, playerId: setter.playerId, targetId: attackerId, result: setResult });
        if (setResult === 'error') return end(defending, 'unforced_error', setter.playerId);
      }

      const blockers = court[defending].filter(p => p.frontRow);
      if (chance(rng, params.netFaultRate)) {
        const faulty = pickPlayer(rng, blockers, blockerWeight);
        actions.push({ type: 'attack', side: attacking, playerId: attackerId, result: 'in_play' });
        actions.push({ type: 'block', side: defending, playerId: faulty, result: 'net_fault' });
        return end(attacking, 'unforced_error', faulty);
      }

      const odds = params.attack[quality];
      const result = weighted(rng, attackNo >= params.maxAttacks ? { ...odds, in_play: 0 } : odds);
      actions.push({ type: 'attack', side: attacking, playerId: attackerId, result });
      if (result === 'kill') return end(attacking, 'attack_kill', attackerId);
      if (result === 'error') return end(defending, 'attack_error', attackerId);
      if (result === 'blocked') {
        const stuff = pickPlayer(rng, blockers, blockerWeight);
        actions.push({ type: 'block', side: defending, playerId: stuff, result: 'point' });
        return end(defending, 'block_point', stuff);
      }

      // Piłka w grze: ewentualnie dotknięcie bloku, obrona i kontratak przeciwnika.
      if (chance(rng, params.blockTouchRate)) {
        actions.push({ type: 'block', side: defending, playerId: pickPlayer(rng, blockers, blockerWeight), result: 'touch' });
      }
      firstTouch = pickPlayer(rng, court[defending], diggerWeight);
      quality = weighted(rng, params.dig);
      actions.push({ type: 'dig', side: defending, playerId: firstTouch, result: quality });
      attacking = defending;
    }
  };
}

export const baselineRallyResolver: RallyResolver = createBaselineRallyResolver();
