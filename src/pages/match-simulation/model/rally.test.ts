import { describe, expect, it } from 'vitest';
import { simulateMatch } from './engine';
import { exampleMatchInput } from './examples';
import { createSeededRng } from './rng';
import { courtLineup, opponent, rotate } from './rules';
import type { MatchEvent, PlayerRole, Rotation, TeamSide } from './types';

type RallyEnded = Extract<MatchEvent, { type: 'rally_ended' }>;

const teams = exampleMatchInput.teams;
const roleOf = (side: TeamSide, id: string): PlayerRole => teams[side].players.find(player => player.id === id)!.role;

/** Wymiany z kilkudziesięciu meczów wraz z rotacjami obowiązującymi w chwili wymiany. */
function rallies(): { event: RallyEnded; rotations: Record<TeamSide, Rotation> }[] {
  const collected: { event: RallyEnded; rotations: Record<TeamSide, Rotation> }[] = [];
  for (let seed = 0; seed < 40; seed++) {
    let rotations = { A: teams.A.rotation, B: teams.B.rotation };
    for (const event of simulateMatch(exampleMatchInput, createSeededRng(`rally-${seed}`)).events) {
      if (event.type === 'set_started') rotations = { A: teams.A.rotation, B: teams.B.rotation };
      if (event.type === 'rally_ended') collected.push({ event, rotations });
      if (event.type === 'rotated') rotations = { ...rotations, [event.side]: rotate(rotations[event.side]) };
    }
  }
  return collected;
}

describe('przebieg wymiany', () => {
  const all = rallies();

  it('zaczyna się zagrywką zawodnika ze strefy 1', () => {
    for (const { event } of all) {
      expect(event.actions[0]).toMatchObject({ type: 'serve', side: event.serving, playerId: event.serverId });
    }
  });

  it('ostatnie zagranie zgadza się z przyczyną, zwycięzcą i autorem punktu', () => {
    for (const { event } of all) {
      const last = event.actions.at(-1)!;
      const serve = event.actions[0];
      switch (event.reason) {
        case 'ace':
          expect(serve).toMatchObject({ result: 'ace', playerId: event.playerId });
          expect(event.winner).toBe(event.serving);
          break;
        case 'service_error':
          expect(event.actions).toEqual([{ ...serve, result: 'error' }]);
          expect(event.winner).toBe(opponent(event.serving));
          break;
        case 'attack_kill':
          expect(last).toMatchObject({ type: 'attack', result: 'kill', side: event.winner, playerId: event.playerId });
          break;
        case 'attack_error':
          expect(last).toMatchObject({ type: 'attack', result: 'error', side: opponent(event.winner), playerId: event.playerId });
          break;
        case 'block_point':
          expect(event.actions.at(-2)).toMatchObject({ type: 'attack', result: 'blocked' });
          expect(last).toMatchObject({ type: 'block', result: 'point', side: event.winner, playerId: event.playerId });
          break;
        case 'unforced_error':
          expect(last).toMatchObject({ side: opponent(event.winner), playerId: event.playerId });
          expect(last.type === 'set' || (last.type === 'block' && last.result === 'net_fault')).toBe(true);
          break;
      }
    }
  });

  it('drużyny odbijają na zmianę: przyjęcie lub obrona, rozegranie, atak', () => {
    for (const { event } of all) {
      const [serve, ...rest] = event.actions;
      let side = opponent(serve.side);
      for (const action of rest) {
        if (action.type === 'block') expect(action.side).toBe(side);
        else if (action.type === 'dig') {
          expect(action.side).toBe(side);
        } else {
          if (action.type === 'reception') expect(action.side).toBe(opponent(event.serving));
          expect(action.side).toBe(side);
        }
        // Po ataku piłka przechodzi na drugą stronę (blok i obrona należą do broniących).
        if (action.type === 'attack') side = opponent(side);
      }
    }
  });

  it('zawodnicy grają zgodnie z pozycją i strefą', () => {
    for (const { event, rotations } of all) {
      const onCourt = {
        A: courtLineup(teams.A, rotations.A, event.serving === 'A'),
        B: courtLineup(teams.B, rotations.B, event.serving === 'B'),
      };
      for (const action of event.actions) {
        const player = onCourt[action.side].find(p => p.playerId === action.playerId);
        expect(player, `${action.playerId} musi być na boisku`).toBeDefined();
        if (action.type === 'block') expect(player!.frontRow).toBe(true);
        if (action.type === 'attack' || action.type === 'block' || action.type === 'serve') {
          expect(roleOf(action.side, action.playerId)).not.toBe('L');
        }
        if (action.type === 'attack' && !player!.frontRow) expect(['OH', 'OPP']).toContain(player!.role);
        if (action.type === 'set') expect(action.targetId).not.toBe(action.playerId);
      }
    }
  });

  it('libero przyjmuje i broni, a rozgrywający zwykle rozgrywa', () => {
    const touches = all.flatMap(({ event }) => event.actions);
    const liberoReceptions = touches.filter(a => a.type === 'reception' && roleOf(a.side, a.playerId) === 'L').length;
    const receptions = touches.filter(a => a.type === 'reception').length;
    expect(liberoReceptions / receptions).toBeGreaterThan(0.3);
    const sets = touches.filter(a => a.type === 'set');
    const bySetter = sets.filter(a => roleOf(a.side, a.playerId) === 'S').length;
    expect(bySetter / sets.length).toBeGreaterThan(0.8);
  });
});

describe('courtLineup', () => {
  it('libero wchodzi za środkowego z drugiej linii, ale nie za zagrywającego', () => {
    // Strefa 6: a-mb-2 (druga linia) → libero; a-mb-1 w strefie 3 zostaje.
    const receiving = courtLineup(teams.A, teams.A.rotation, false);
    expect(receiving.find(p => p.slot === 6)).toMatchObject({ playerId: 'a-libero', role: 'L' });
    expect(receiving.find(p => p.slot === 3)).toMatchObject({ playerId: 'a-mb-1', role: 'MB' });

    const mbServes: Rotation = { ...teams.A.rotation, 1: 'a-mb-2', 6: 'a-setter' };
    expect(courtLineup(teams.A, mbServes, true).find(p => p.slot === 1)?.playerId).toBe('a-mb-2');
    expect(courtLineup(teams.A, mbServes, false).find(p => p.slot === 1)?.playerId).toBe('a-libero');
  });
});
