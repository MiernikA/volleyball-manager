import type { MatchEvent, MatchInput, MatchResult, Rotation, Score, TeamSide } from './types';

export type RallyEndedEvent = Extract<MatchEvent, { type: 'rally_ended' }>;

/** Jedna klatka odtwarzania meczu punkt po punkcie. */
export interface RallyFrame {
  event: RallyEndedEvent;
  /** Ustawienie obu drużyn w trakcie tej wymiany. */
  rotations: Readonly<Record<TeamSide, Rotation>>;
  /** Wygrane sety po tej wymianie. */
  setsWon: Score;
  /** Czy ta wymiana zakończyła seta. */
  endsSet: boolean;
}

/** Rozkłada wynik meczu na kolejne wymiany wraz z ustawieniem drużyn i stanem setów. */
export function rallyFrames(result: MatchResult, input: MatchInput): RallyFrame[] {
  const start = { A: input.teams.A.rotation, B: input.teams.B.rotation };
  const frames: RallyFrame[] = [];
  let rotations: Record<TeamSide, Rotation> = start;
  let setsWon: Score = { A: 0, B: 0 };
  for (const event of result.events) {
    if (event.type === 'set_started') rotations = start;
    if (event.type === 'rotated') rotations = { ...rotations, [event.side]: event.rotation };
    if (event.type === 'rally_ended') frames.push({ event, rotations, setsWon, endsSet: false });
    if (event.type === 'set_ended') {
      setsWon = { ...setsWon, [event.winner]: setsWon[event.winner] + 1 };
      frames[frames.length - 1] = { ...frames[frames.length - 1], setsWon, endsSet: true };
    }
  }
  return frames;
}
