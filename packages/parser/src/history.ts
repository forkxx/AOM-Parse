/**
 * Indícios que vêm do histórico de partidas (aomstats.io), não do replay: horários em que a conta joga, partidas
 * que se sobrepõem no tempo e sinais típicos de smurf (muitas derrotas curtas para derrubar o rating).
 */

export interface HistoryMatch {
  matchId: number
  /** Início, em segundos Unix. */
  start: number
  /** Duração em segundos (null se desconhecida). */
  duration: number | null
  win: boolean | null
  /** Ids dos perfis na partida. */
  players: number[]
}

/** Partidas de até 6 minutos: o limite usado na análise de "rating droppers" da comunidade de AoE2. */
export const SHORT_GAME_SECS = 6 * 60

export interface AccountSignals {
  matches: number
  /** Fração das partidas que são curtas e perdidas (desistência cedo). */
  shortLossFrac: number | null
  /** Taxa de vitória nas partidas longas. */
  longWinRate: number | null
  /** Distribuição das partidas por hora do dia (24 posições, fuso do navegador). */
  hours: number[]
}

export function accountSignals(matches: HistoryMatch[], hourOf: (unix: number) => number = (t) => new Date(t * 1000).getHours()): AccountSignals {
  const hours = new Array(24).fill(0)
  for (const m of matches) hours[hourOf(m.start)]++
  const withDur = matches.filter((m) => m.duration !== null && m.win !== null)
  const short = withDur.filter((m) => m.duration! <= SHORT_GAME_SECS)
  const long = withDur.filter((m) => m.duration! > SHORT_GAME_SECS)
  return {
    matches: matches.length,
    shortLossFrac: withDur.length ? short.filter((m) => m.win === false).length / withDur.length : null,
    longWinRate: long.length ? long.filter((m) => m.win).length / long.length : null,
    hours,
  }
}

export interface PairHistory {
  /** Partidas das duas contas que aconteceram ao mesmo tempo (a mesma pessoa não joga duas partidas de uma vez). */
  overlapping: [HistoryMatch, HistoryMatch][]
  /** Partidas em que as duas contas estavam juntas (contra ou no mesmo time). */
  together: HistoryMatch[]
  /** Cosseno entre as distribuições por hora do dia; null com menos de 5 partidas em alguma das contas. */
  hourSimilarity: number | null
}

const end = (m: HistoryMatch) => m.start + (m.duration ?? 0)

export function comparePairHistory(
  a: { profileId: number; matches: HistoryMatch[]; signals: AccountSignals },
  b: { profileId: number; matches: HistoryMatch[]; signals: AccountSignals },
): PairHistory {
  const together = a.matches.filter((m) => m.players.includes(b.profileId))
  const togetherIds = new Set(together.map((m) => m.matchId))
  const overlapping: [HistoryMatch, HistoryMatch][] = []
  for (const x of a.matches) {
    if (x.duration === null || togetherIds.has(x.matchId)) continue
    for (const y of b.matches) {
      if (y.duration === null || x.matchId === y.matchId) continue
      if (x.start < end(y) && y.start < end(x)) overlapping.push([x, y])
    }
  }
  let hourSimilarity: number | null = null
  if (a.signals.matches >= 5 && b.signals.matches >= 5) {
    let dot = 0
    let na = 0
    let nb = 0
    for (let h = 0; h < 24; h++) {
      dot += a.signals.hours[h]! * b.signals.hours[h]!
      na += a.signals.hours[h]! ** 2
      nb += b.signals.hours[h]! ** 2
    }
    hourSimilarity = na && nb ? dot / Math.sqrt(na * nb) : null
  }
  return { overlapping, together, hourSimilarity }
}
