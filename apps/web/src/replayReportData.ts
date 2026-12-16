import { fingerprintReplay, summarizeReplay, type MatchSummary, type Replay, type ReplayFingerprint, type ReplayPlayer } from '@aom-parse/parser'
import { HABITS } from './habits'
import { replayStats, type PlayerStats } from './replayStats'

/**
 * Tudo o que o relatório da partida mostra, já calculado e sem o replay: é o que fica salvo no link permanente
 * (#/relatorio/<id>), que continua abrindo depois que o aomstats apagar o replay.
 */
export interface ReplayReportData {
  kind: 'replay'
  v: 1
  map: string
  durationSecs: number
  build: number | null
  commandsError: string | null
  players: ReplayPlayer[]
  summary: MatchSummary | null
  summaryError: string | null
  stats: PlayerStats[]
  /** Hábitos de comando de cada jogador (id do jogador → valores na ordem de HABITS), só deste replay. */
  habits?: Record<number, (number | null)[]>
}

export function replayReportData(replay: Replay, prints: ReplayFingerprint[] = safePrints(replay)): ReplayReportData {
  let summary: MatchSummary | null = null
  let summaryError: string | null = null
  try {
    summary = summarizeReplay(replay)
  } catch (err) {
    summaryError = err instanceof Error ? err.message : String(err)
  }
  return {
    kind: 'replay',
    v: 1,
    map: replay.map,
    durationSecs: replay.envelope.durationSecs,
    build: replay.build?.number ?? null,
    commandsError: replay.commands.error ?? null,
    players: replay.players.map(({ id, name, profileId, civId, team, color }) => ({ id, name, profileId, civId, team, color })),
    summary,
    summaryError,
    stats: replayStats(replay),
    habits: replayHabits(replay, prints),
  }
}

/** Hábitos de comando de cada jogador calculados só com este replay (a mesma impressão digital do Smurf Detector). */
function replayHabits(replay: Replay, prints: ReplayFingerprint[]): Record<number, (number | null)[]> | undefined {
  try {
    const out: Record<number, (number | null)[]> = {}
    for (const f of prints) {
      const p = replay.players.find((x) => (f.profileId != null ? x.profileId === f.profileId : x.name === f.name))
      if (p) out[p.id] = HABITS.map((h) => h.get(f.features))
    }
    return out
  } catch {
    return undefined
  }
}


function safePrints(replay: Replay): ReplayFingerprint[] {
  try {
    return fingerprintReplay(replay)
  } catch {
    return []
  }
}
