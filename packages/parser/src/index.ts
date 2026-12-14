export { BinaryReader, indexOf } from './binary.js'
export { detectContainer, decompressReplay, ReplayFormatError } from './decompress.js'
export type { Container, DecompressResult } from './decompress.js'
export { parseHeaderTree, findNode, walk, nodeEnd, NODES_WITH_CHILDREN, ROOT_TOKEN } from './header.js'
export type { HeaderNode } from './header.js'
export { parseEnvelope, BATCH_FOOTER } from './envelope.js'
export type { Envelope } from './envelope.js'
export { parseProfileKeys, parseBuild, UnknownKeyTypeError } from './metadata.js'
export type { ProfileValue } from './metadata.js'
export { parseCommandLog, COMMAND_NAMES, TICKS_PER_SECOND, CommandFormatError } from './commands.js'
export type { CommandLog, CommandBatch, GameCommand, Vec3 } from './commands.js'
export * from './fingerprint.js'
export * from './history.js'
export * from './setup.js'
export * from './xmb.js'
export * from './summary.js'

import { decompressReplay, type Container } from './decompress.js'
import { parseEnvelope, type Envelope } from './envelope.js'
import { parseHeaderTree, type HeaderNode } from './header.js'
import { parseBuild, parseProfileKeys, type ProfileValue } from './metadata.js'
import { parseCommandLog, type CommandLog } from './commands.js'
import { fingerprintPlayer, type ReplayFingerprint } from './fingerprint.js'
import { playerSetup } from './setup.js'
import { readGameTables, type GameTables } from './xmb.js'

export interface ReplayPlayer {
  /** Índice do jogador na partida (1..12). É o id usado nos comandos. */
  id: number
  name: string
  /** Id do perfil Relic Link: o mesmo do aomstats.io/profile/{id}. */
  profileId: number | null
  /** Id numérico do deus maior. A tradução para nome vem das tabelas XMB (fase 1). */
  civId: number
  team: number
  color: number
}

export interface ReplayOverview {
  layers: Container[]
  compressedSize: number
  decompressedSize: number
  build: ReturnType<typeof parseBuild>
  envelope: Envelope
  map: string
  seed: number | null
  players: ReplayPlayer[]
  header: HeaderNode
  /** Todas as profile keys de BG/MP/ST, cruas. */
  profileKeys: Map<string, ProfileValue>
}

function playersFrom(keys: Map<string, ProfileValue>): ReplayPlayer[] {
  const players: ReplayPlayer[] = []
  for (let i = 1; i <= 12; i++) {
    const name = keys.get(`gameplayer${i}name`)
    if (typeof name !== 'string' || name === '') continue
    const rlink = keys.get(`gameplayer${i}rlinkid`)
    players.push({
      id: i,
      name,
      profileId: typeof rlink === 'string' && /^\d+$/.test(rlink) ? Number(rlink) : null,
      civId: Number(keys.get(`gameplayer${i}civ`) ?? -1),
      team: Number(keys.get(`gameplayer${i}teamid`) ?? -1),
      color: Number(keys.get(`gameplayer${i}color`) ?? -1),
    })
  }
  return players
}

/**
 * Só o cabeçalho: descompacta o replay, lê o envelope, a árvore do cabeçalho e os metadados
 * (build, mapa, jogadores). Para os comandos, use readReplay.
 */
export async function readReplayOverview(file: Uint8Array): Promise<ReplayOverview> {
  const { layers, raw, data } = await decompressReplay(file)
  return overviewFrom(file, layers, raw, data)
}

function overviewFrom(file: Uint8Array, layers: Container[], raw: Uint8Array, data: Uint8Array): ReplayOverview {
  const header = parseHeaderTree(data)
  const profileKeys = parseProfileKeys(data, header)
  const seed = profileKeys.get('gamerandomseed')
  return {
    layers,
    compressedSize: file.length,
    decompressedSize: data.length,
    build: parseBuild(data, header),
    envelope: parseEnvelope(raw),
    map: String(profileKeys.get('gamemapname') ?? ''),
    seed: typeof seed === 'number' ? seed : null,
    players: playersFrom(profileKeys),
    header,
    profileKeys,
  }
}

export interface Replay extends ReplayOverview {
  commands: CommandLog
  /** Tabelas de nomes (unidades, tecnologias, poderes, deuses) lidas dos XMB do cabeçalho. */
  tables: GameTables
}

/** Lê o replay inteiro: cabeçalho e log de comandos. */
export async function readReplay(file: Uint8Array): Promise<Replay> {
  const { layers, raw, data } = await decompressReplay(file)
  const overview = overviewFrom(file, layers, raw, data)
  return {
    ...overview,
    commands: parseCommandLog(raw, overview.envelope.commandLogOffset, overview.envelope.ticks),
    tables: readGameTables(data, overview.header),
  }
}

/** Impressão digital de cada jogador do replay (para o Smurf Detector). */
export function fingerprintReplay(replay: Replay): ReplayFingerprint[] {
  return replay.players
    .map((p): ReplayFingerprint | null => {
      const f = fingerprintPlayer(replay, replay.commands, p.id)
      return f && { ...f, setup: playerSetup(replay.profileKeys, p.id) }
    })
    .filter((f): f is ReplayFingerprint => f !== null)
}

/**
 * Deuses maiores confirmados nos replays de teste (id do civ → nome), deduzidos dos nomes dos arquivos.
 * A tabela completa virá do XMB "civs" embutido no próprio replay (fase 1).
 */
export const KNOWN_CIVS: Readonly<Record<number, string>> = {
  6: 'Set',
  8: 'Odin',
  14: 'Fuxi',
  18: 'Tsukuyomi',
  23: 'Quetzalcoatl',
}
