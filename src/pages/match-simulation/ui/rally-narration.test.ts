import { describe, expect, it } from 'vitest';
import type { RallyAction, RallyEndedEvent } from '../model';
import { describeAction, rallyHeadline } from './rally-narration';

const names: Record<string, string> = { g: 'Grozdanov', l: 'Leon', j: 'Janusz', f: 'Fornal', k: 'Kochanowski', p: 'Popiwczak' };
const nameOf = (id: string) => names[id] ?? id;

const rally: RallyAction[] = [
  { type: 'serve', side: 'A', playerId: 'g', result: 'in' },
  { type: 'reception', side: 'B', playerId: 'l', result: 'positive' },
  { type: 'set', side: 'B', playerId: 'j', targetId: 'f', result: 'ok' },
  { type: 'attack', side: 'B', playerId: 'f', result: 'in_play' },
  { type: 'block', side: 'A', playerId: 'k', result: 'touch' },
  { type: 'dig', side: 'A', playerId: 'p', result: 'negative' },
];

describe('relacja z wymiany', () => {
  it('opisuje kto zagrywał, przyjął, rozegrał, atakował i bronił', () => {
    expect(rally.map((action, i) => describeAction(action, nameOf, rally[i - 1]))).toEqual([
      'Zagrywka: Grozdanov',
      'Przyjęcie: Leon — dobre',
      'Rozegranie: Janusz → Fornal',
      'Atak: Fornal',
      'Blok: Kochanowski — dotknięcie bloku, piłka w grze',
      'Obrona: Popiwczak — ratunkowa obrona',
    ]);
  });

  it('rozpoznaje kiwkę rozgrywającego z drugiej piłki', () => {
    const dump: RallyAction = { type: 'attack', side: 'B', playerId: 'j', result: 'kill' };
    expect(describeAction(dump, nameOf, rally[1])).toBe('Kiwka z drugiej piłki: Janusz — skończony!');
  });

  it('podsumowuje punkt', () => {
    const event = { playerId: 'g', reason: 'ace' } as RallyEndedEvent;
    expect(rallyHeadline(event, nameOf)).toBe('Grozdanov — as serwisowy');
  });
});
