import type { BallQuality, PlayerId, RallyAction, RallyEndReason, RallyEndedEvent } from '../model';

type NameOf = (id: PlayerId) => string;

export const reasonLabels: Record<RallyEndReason, string> = {
  ace: 'as serwisowy',
  service_error: 'błąd zagrywki',
  attack_kill: 'skończony atak',
  block_point: 'punktowy blok',
  attack_error: 'błąd w ataku',
  unforced_error: 'błąd własny',
};

const receptionLabels: Record<BallQuality | 'error', string> = {
  perfect: 'idealne, piłka na głowę rozgrywającego',
  positive: 'dobre',
  negative: 'słabe, piłka daleko od siatki',
  error: 'nieudane',
};

const digLabels: Record<BallQuality, string> = {
  perfect: 'świetna obrona',
  positive: 'obrona',
  negative: 'ratunkowa obrona',
};

/** Jedno zagranie wymiany jako zdanie komentarza. `previous` pozwala rozpoznać kiwkę z drugiej piłki. */
export function describeAction(action: RallyAction, nameOf: NameOf, previous?: RallyAction): string {
  const name = nameOf(action.playerId);
  switch (action.type) {
    case 'serve':
      if (action.result === 'ace') return `Zagrywka: ${name} — as serwisowy!`;
      if (action.result === 'error') return `Zagrywka: ${name} — błąd, piłka w siatce lub w aucie`;
      return `Zagrywka: ${name}`;
    case 'reception':
      return `Przyjęcie: ${name} — ${receptionLabels[action.result]}`;
    case 'set':
      if (action.result === 'error') return `Rozegranie: ${name} — błąd techniczny (podwójne odbicie)`;
      return `Rozegranie: ${name} → ${nameOf(action.targetId)}`;
    case 'attack': {
      const label = previous && previous.type !== 'set' ? `Kiwka z drugiej piłki: ${name}` : `Atak: ${name}`;
      if (action.result === 'kill') return `${label} — skończony!`;
      if (action.result === 'error') return `${label} — w aut`;
      if (action.result === 'blocked') return `${label} — zatrzymany blokiem`;
      return label;
    }
    case 'block':
      if (action.result === 'point') return `Blok: ${name} — punktowy blok!`;
      if (action.result === 'net_fault') return `Blok: ${name} — dotknięcie siatki, błąd`;
      return `Blok: ${name} — dotknięcie bloku, piłka w grze`;
    case 'dig':
      return `Obrona: ${name} — ${digLabels[action.result]}`;
  }
}

/** Krótki opis punktu, np. „Fornal — skończony atak”. */
export const rallyHeadline = (event: RallyEndedEvent, nameOf: NameOf): string =>
  `${nameOf(event.playerId)} — ${reasonLabels[event.reason]}`;
