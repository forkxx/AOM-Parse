/**
 * O que o site guarda de um replay lido: os números já calculados, sem os bytes. O objeto Replay completo segura o
 * cabeçalho descompactado e todos os comandos (~32 MB por replay); este fica com poucos KB. É também o que o Web Worker
 * devolve (replayWorker.ts), porque copiar o Replay inteiro entre o Worker e a página custaria caro.
 */
import { fingerprintReplay, readReplay, type HeaderNode, type Replay, type ReplayFingerprint, type ReplayPlayer } from '@aom-parse/parser'
import { replayReportData, type ReplayReportData } from './replayReportData'

export interface ReplayLite {
  map: string
  build: { number: number | null } | null
  seed: number | null
  envelope: { durationSecs: number; commandLogSize: number; ticks: number }
  settings: { gameGuid?: string } | null
  players: ReplayPlayer[]
  commandsError: string | null
  prints: ReplayFingerprint[]
  /** Para os detalhes técnicos da página Analisar. */
  layers: string[]
  compressedSize: number
  decompressedSize: number
  header: HeaderNode
  /** O relatório da partida, quando pedido (página Analisar). */
  report?: ReplayReportData
}

export function liteFromReplay(replay: Replay, withReport: boolean): ReplayLite {
  let prints: ReplayFingerprint[] = []
  try {
    prints = fingerprintReplay(replay)
  } catch {
    prints = []
  }
  return {
    map: replay.map,
    build: replay.build ? { number: replay.build.number } : null,
    seed: replay.seed,
    envelope: { durationSecs: replay.envelope.durationSecs, commandLogSize: replay.envelope.commandLogSize, ticks: replay.envelope.ticks },
    settings: replay.settings?.gameGuid ? { gameGuid: replay.settings.gameGuid } : null,
    players: replay.players.map(({ id, name, profileId, civId, team, color }) => ({ id, name, profileId, civId, team, color })),
    commandsError: replay.commands.error ?? null,
    prints,
    layers: [...replay.layers],
    compressedSize: replay.compressedSize,
    decompressedSize: replay.decompressedSize,
    header: stripHeader(replay.header),
    ...(withReport ? { report: replayReportData(replay, prints) } : {}),
  }
}

/** Só os campos simples da árvore do cabeçalho (sem referências ao buffer). */
function stripHeader(n: HeaderNode): HeaderNode {
  return { token: n.token, path: n.path, offset: n.offset, length: n.length, children: n.children.map(stripHeader) }
}

export async function readLiteInline(bytes: Uint8Array, withReport: boolean): Promise<ReplayLite> {
  return liteFromReplay(await readReplay(bytes, { printsOnly: !withReport }), withReport)
}
