export { BinaryReader, indexOf } from './binary.js'
export { detectContainer, decompressReplay, ReplayFormatError } from './decompress.js'
export type { Container, DecompressResult } from './decompress.js'
export { parseHeaderTree, findNode, walk, nodeEnd, NODES_WITH_CHILDREN, ROOT_TOKEN } from './header.js'
export type { HeaderNode } from './header.js'
export { parseEnvelope, BATCH_FOOTER } from './envelope.js'
export type { Envelope } from './envelope.js'
export { parseProfileKeys, parseBuild, UnknownKeyTypeError } from './metadata.js'
export type { ProfileValue } from './metadata.js'
export { parseCommandLog, payloadSizesFor, LAYOUT_CHANGES, COMMAND_NAMES, TICKS_PER_SECOND, CommandFormatError } from './commands.js'
export type { CommandLog, CommandBatch, GameCommand, Vec3 } from './commands.js'
export * from './fingerprint.js'
export { constancyEvidence, constancyProfile, samePersonChance, withConstancy } from './constancy.js'
export * from './version.js'
export * from './history.js'
export * from './setup.js'
export * from './region.js'
export * from './xmb.js'
export * from './summary.js'
export * from './details.js'
export * from './snapshot.js'
export * from './settings.js'
export * from './trailer.js'
export * from './mapscript.js'
export * from './audit.js'
export * from './storage.js'
export * from './behaviorIndex.js'
export * from './weightProfiles.js'
export { CALIBRATION, applyCalibration, type Calibration } from './calibration.js'
export { SYNC_CATEGORIES } from './envelope.js'

import { decompressReplay, type Container } from './decompress.js'
import { parseEnvelope, type Envelope } from './envelope.js'
import { findNode, nodeEnd, parseHeaderTree, type HeaderNode } from './header.js'
import { parseBuild, parseProfileKeys, type ProfileValue } from './metadata.js'
import { parseCommandLog, TICKS_PER_SECOND, type CommandLog } from './commands.js'
import { EARLY_MINUTES, fingerprintPlayer, type ReplayFingerprint } from './fingerprint.js'
import { summarizeReplay, type MatchSummary } from './summary.js'
import { playerSetup } from './setup.js'
import { parseXmbMap, readGameTables, type GameTables } from './xmb.js'
import { matchSettings, playerExtras, readHeaderExtras, readSyncState, type HeaderExtras, type MatchSettings, type PlayerExtra } from './settings.js'
import { readMapSnapshot, type MapSnapshot } from './snapshot.js'
import { parseSyncTrailer, type SyncTrailer } from './trailer.js'
import { readMapScript, type MapScript } from './mapscript.js'

export interface ReplayPlayer {
  /** Índice do jogador na partida (1..12). É o id usado nos comandos. */
  id: number
  name: string
  /** Id do perfil Relic Link: o mesmo do aomstats.io/profile/{id}. */
  profileId: number | null
  /** Id numérico do deus maior. A tradução para nome vem das tabelas XMB (fase 1). */
  civId: number
  /**
   * Time, base 0. Vem de gameplayerNteamid; quando o lobby grava -1 (times sorteados ou sem trava), usa o time real
   * da linha de geração do mapa (BG/J1/RN).
   */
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
  /** Jogador que gravou o replay (ponto de vista), ou null se não identificado. */
  recorderPlayer?: number | null
  /** Configurações da partida (id único da partida, velocidade, titãs, eras etc.). */
  settings?: MatchSettings
  /** Dados extras de cada jogador (id PlayFab, lista de civs, deus aleatório etc.), na ordem de `players`. */
  playerExtras?: PlayerExtra[]
  /** Nós pequenos do cabeçalho: semente, câmera inicial, gatilhos do mapa. */
  headerExtras?: HeaderExtras
  /** Linha de geração do mapa (BG/J1/RN): script, semente e o time real de cada jogador. */
  mapScript?: MapScript | null
}

function playersFrom(keys: Map<string, ProfileValue>, mapScript: MapScript | null): ReplayPlayer[] {
  const players: ReplayPlayer[] = []
  const count = Number(keys.get('gamenumplayers') ?? 12)
  for (let i = 1; i <= 12; i++) {
    const name = keys.get(`gameplayer${i}name`)
    if (typeof name !== 'string' || name === '') continue
    // Lobbies personalizados gravam as vagas vazias ("Player 7", "Jogador 3"...) com id -1. Não são jogadores.
    if (keys.get(`gameplayer${i}id`) === -1 || (Number.isInteger(count) && count > 0 && i > count)) continue
    const rlink = keys.get(`gameplayer${i}rlinkid`)
    const teamKey = Number(keys.get(`gameplayer${i}teamid`) ?? -1)
    const realTeam = mapScript?.players.find((p) => p.id === i)?.team
    players.push({
      id: i,
      name,
      profileId: typeof rlink === 'string' && /^\d+$/.test(rlink) ? Number(rlink) : null,
      civId: Number(keys.get(`gameplayer${i}civ`) ?? -1),
      team: teamKey >= 0 || realTeam === undefined ? teamKey : realTeam,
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
  const { layers, raw, data, headerOffset } = await decompressReplay(file)
  return overviewFrom(file, layers, raw, data, headerOffset)
}

function overviewFrom(file: Uint8Array, layers: Container[], raw: Uint8Array, data: Uint8Array, headerOffset?: number): ReplayOverview {
  const header = parseHeaderTree(data)
  const profileKeys = parseProfileKeys(data, header)
  const seed = profileKeys.get('gamerandomseed')
  const envelope = parseEnvelope(raw, headerOffset)
  let mapScript: MapScript | null = null
  try {
    mapScript = readMapScript(data, header)
  } catch {
    mapScript = null
  }
  const players = playersFrom(profileKeys, mapScript)
  let headerExtras: HeaderExtras | undefined
  try {
    headerExtras = readHeaderExtras(data, header)
  } catch {
    headerExtras = undefined
  }
  const recorder = envelope.recorderPlayer || headerExtras?.recorderPlayer || 0
  return {
    layers,
    compressedSize: file.length,
    decompressedSize: data.length,
    build: parseBuild(data, header),
    envelope,
    map: String(profileKeys.get('gamemapname') ?? ''),
    seed: typeof seed === 'number' ? seed : null,
    players,
    header,
    profileKeys,
    recorderPlayer: players.some((p) => p.id === recorder) ? recorder : null,
    settings: matchSettings(profileKeys, readSyncState(data, header)),
    playerExtras: playerExtras(profileKeys, players.map((p) => p.id)),
    headerExtras,
    mapScript,
  }
}

export interface Replay extends ReplayOverview {
  commands: CommandLog
  /** Tabelas de nomes (unidades, tecnologias, poderes, deuses) lidas dos XMB do cabeçalho. */
  tables: GameTables
  /** Nomes dos arquivos XMB embutidos no cabeçalho (tabelas de dados do jogo). */
  xmbFiles?: string[]
  /** Mapa, entidades iniciais (centros urbanos, minas, caça, relíquias) e dados de jogador do snapshot do tick 0. */
  snapshot?: MapSnapshot | null
  /** Tabela de sincronia do fim do arquivo. */
  trailer?: SyncTrailer | null
}

/** O começo do cabeçalho já tem tudo o que a impressão digital usa (até BG/J1/PL, os jogadores do snapshot)? */
export function hasFingerprintNodes(data: Uint8Array): boolean {
  try {
    const pl = findNode(parseHeaderTree(data), 'BG/J1/PL')
    return !!pl && nodeEnd(pl) <= data.length
  } catch {
    return false
  }
}

/**
 * Lê o replay inteiro: cabeçalho e log de comandos. Com `printsOnly` (Smurf Detector), no navegador, o cabeçalho é
 * descompactado só até onde a impressão digital precisa; `header`, `headerExtras` e `snapshot.entities` ficam incompletos.
 */
export async function readReplay(file: Uint8Array, opts: { printsOnly?: boolean } = {}): Promise<Replay> {
  const { layers, raw, data, headerOffset } = await decompressReplay(file, opts.printsOnly ? hasFingerprintNodes : undefined)
  const overview = overviewFrom(file, layers, raw, data, headerOffset)
  const { envelope } = overview
  // Sem o número de quem gravou no envelope, ele só aparece no fim do cabeçalho.
  if (opts.printsOnly && !envelope.recorderPlayer) return readReplay(file)
  const commands = parseCommandLog(raw, envelope.commandLogOffset, envelope.ticks, overview.build?.number, envelope.version)
  // Envelope 5 não grava o número de lotes: vale o que foi lido.
  if (!envelope.ticks) {
    envelope.ticks = commands.batches.length
    envelope.durationSecs = envelope.ticks / 20
  }
  const tables = readGameTables(data, overview.header)
  let snapshot: MapSnapshot | null = null
  try {
    snapshot = readMapSnapshot(data, overview.header, tables)
  } catch {
    snapshot = null
  }
  return {
    ...overview,
    commands,
    tables,
    xmbFiles: [...parseXmbMap(data, overview.header).keys()],
    snapshot,
    trailer: parseSyncTrailer(raw, overview.envelope.commandLogEnd),
  }
}

/** Impressão digital de cada jogador do replay (para o Smurf Detector). */
/**
 * Só o número do build (versão do jogo) de um replay, sem ler os comandos. Serve para registrar a versão de replays que
 * o parser não conseguiu ler (alarme de patch novo). null se nem o cabeçalho der para ler.
 */
export async function readBuildNumber(bytes: Uint8Array): Promise<number | null> {
  try {
    const d = await decompressReplay(bytes)
    return parseBuild(d.data, parseHeaderTree(d.data))?.number ?? null
  } catch {
    return null
  }
}

export function fingerprintReplay(replay: Replay): ReplayFingerprint[] {
  // Passagens de era (pelo nome da tecnologia, nas tabelas do próprio replay). Sem tabelas, ficam de fora.
  let summary: MatchSummary | null = null
  try {
    summary = summarizeReplay(replay)
  } catch {
    summary = null
  }
  return replay.players
    .map((p): ReplayFingerprint | null => {
      const f = fingerprintPlayer(replay, replay.commands, p.id)
      if (!f) return null
      const ages = summary?.players.find((s) => s.player === p.id)?.ageUps ?? []
      const ageSec = (age: string) => ages.find((a) => a.age === age)?.secs ?? null
      f.features.classicalSec = ageSec('Clássica')
      f.features.heroicSec = ageSec('Heroica')
      f.features.mythicSec = ageSec('Mítica')
      const language = p.id === replay.recorderPlayer ? (replay.snapshot?.recorderLanguage ?? null) : null
      const teamSize = p.team == null || p.team < 0 ? undefined : replay.players.filter((o) => o.team === p.team).length
      // Só os primeiros minutos: a abertura é a parte mais pessoal (auditoria de 20/12/2026). Sem a curva de APM, que não
      // entra na nota, para a linha do banco crescer menos.
      const e = fingerprintPlayer(replay, replay.commands, p.id, { from: 0, to: EARLY_MINUTES * 60 * TICKS_PER_SECOND })
      const early = e ? { minutes: e.minutes, counts: e.counts, features: { ...e.features, apmCurve: [] } } : undefined
      return { ...f, setup: { ...playerSetup(replay.profileKeys, p.id), language }, context: { teamSize }, early }
    })
    .filter((f): f is ReplayFingerprint => f !== null)
}

/**
 * Deuses maiores confirmados nos replays de teste (id do civ → nome), deduzidos dos nomes dos arquivos.
 * A tabela completa virá do XMB "civs" embutido no próprio replay (fase 1).
 */
export const KNOWN_CIVS: Readonly<Record<number, string>> = {
  2: 'Hades',
  3: 'Poseidon',
  4: 'Ra',
  5: 'Isis',
  6: 'Set',
  7: 'Thor',
  8: 'Odin',
  9: 'Loki',
  12: 'Gaia',
  13: 'Freyr',
  14: 'Fuxi',
  15: 'Nuwa',
  16: 'Shennong',
  18: 'Tsukuyomi',
  22: 'Tezcatlipoca',
  23: 'Quetzalcoatl',
}
