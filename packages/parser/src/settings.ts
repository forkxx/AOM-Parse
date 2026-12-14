import { BinaryReader } from './binary.js'
import { findNode, type HeaderNode } from './header.js'
import type { ProfileValue } from './metadata.js'

/**
 * Configurações da partida e dados extras dos jogadores, lidos das profile keys (BG/MP/ST) e de nós pequenos do
 * cabeçalho. Tudo aqui foi conferido nos 3 replays de teste (build 608707).
 */

export interface MatchSettings {
  /** Id único da partida (o mesmo em gameguid e gamesessionguid). Serve para achar replays duplicados da mesma partida. */
  gameGuid: string | null
  sessionGuid: string | null
  mapFile: string | null
  /** CRC do arquivo do mapa (igual nos 3 replays: todos usam scripts oficiais). */
  mapCrc: number | null
  mapSize: number | null
  mapVisibility: number | null
  mapResources: number | null
  startingAge: number | null
  endingAge: number | null
  startingResources: number | null
  gameSpeed: number | null
  gameType: number | null
  gameMode: number | null
  difficulty: number | null
  teamMode: number | null
  numPlayers: number | null
  restrictPause: boolean | null
  teamLock: boolean | null
  teamShareResources: boolean | null
  teamSharePopulation: boolean | null
  allowTitans: boolean | null
  allowCheats: boolean | null
  militaryAutoQueue: boolean | null
  controllerOnly: boolean | null
  freeForAll: boolean | null
  nomadStart: boolean | null
  regicide: boolean | null
  kingOfTheHill: boolean | null
  suddenDeath: boolean | null
  ludicrous: boolean | null
  restored: boolean | null
  /** Estado de sync gravado nas profile keys (tipo 3, 8 bytes), em hexadecimal. */
  syncState: string | null
}

export interface PlayerExtra {
  id: number
  /** Id de entidade do PlayFab (hexadecimal). Fixo por conta, como o rlinkid. */
  pfEntity: string | null
  /** Seis dígitos: o deus maior marcado na lista de civilizações (ex. "004000"). */
  civList: string | null
  civWasRandom: boolean | null
  civHidden: boolean | null
  /** Retrato de deus personalizado (string de dígitos; vazio na maioria dos jogadores). */
  godPortrait: string | null
  type: number | null
  status: number | null
  handicap: number | null
  aiPersonality: string | null
  ugcCheck: boolean | null
  defeated: number | null
  ready: boolean | null
  downloadPercent: number | null
}

const str = (v: ProfileValue | undefined) => (typeof v === 'string' ? v : null)
const num = (v: ProfileValue | undefined) => (typeof v === 'number' ? v : null)
const bool = (v: ProfileValue | undefined) => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : null)

export function matchSettings(keys: Map<string, ProfileValue>, syncState?: string | null): MatchSettings {
  const k = (name: string) => keys.get(name)
  return {
    gameGuid: str(k('gameguid')) || null,
    sessionGuid: str(k('gamesessionguid')) || null,
    mapFile: str(k('gamefilenameext')) || null,
    mapCrc: num(k('gamefilecrc')),
    mapSize: num(k('gamemapsize')),
    mapVisibility: num(k('gamemapvisibility')),
    mapResources: num(k('gamemapresources')),
    startingAge: num(k('gamestartingage')),
    endingAge: num(k('gameendingage')),
    startingResources: num(k('gamestartingresources')),
    gameSpeed: num(k('gamespeed')),
    gameType: num(k('gametype')),
    gameMode: num(k('gamemodetype')),
    difficulty: num(k('gamedifficulty')),
    teamMode: num(k('gameteammode')),
    numPlayers: num(k('gamenumplayers')),
    restrictPause: bool(k('gamerestrictpause')),
    teamLock: bool(k('gameteamlock')),
    teamShareResources: bool(k('gameteamshareres')),
    teamSharePopulation: bool(k('gameteamsharepop')),
    allowTitans: bool(k('gameallowtitans')),
    allowCheats: bool(k('gameallowcheats')),
    militaryAutoQueue: bool(k('gamemilitaryautoqueue')),
    controllerOnly: bool(k('gamecontrolleronly')),
    freeForAll: bool(k('gamefreeforall')),
    nomadStart: bool(k('gamenomadstart')),
    regicide: bool(k('gameregicide')),
    kingOfTheHill: bool(k('gamekoth')),
    suddenDeath: bool(k('gamesuddendeath')),
    ludicrous: bool(k('gameludicrousmode')),
    restored: bool(k('gamerestored')),
    syncState: syncState ?? null,
  }
}

export function playerExtras(keys: Map<string, ProfileValue>, ids: number[]): PlayerExtra[] {
  return ids.map((id) => {
    const k = (s: string) => keys.get(`gameplayer${id}${s}`)
    return {
      id,
      pfEntity: str(k('pfentity')) || null,
      civList: str(k('civlist')) || null,
      civWasRandom: bool(k('civwasrandom')),
      civHidden: bool(k('civishidden')),
      godPortrait: str(keys.get(`cgameplayer${id}godportrait`)) || null,
      type: num(k('type')),
      status: num(k('status')),
      handicap: num(k('handicap')),
      aiPersonality: str(k('aipersonality')) || null,
      ugcCheck: bool(k('ugccheck')),
      defeated: num(k('defeated')),
      ready: bool(k('ready')),
      downloadPercent: num(k('downloadpercent')),
    }
  })
}

/** Lê o valor cru (8 bytes) da profile key de tipo 3 "gamesyncstate". */
export function readSyncState(data: Uint8Array, root: HeaderNode): string | null {
  try {
    return syncStateOf(data, root)
  } catch {
    return null
  }
}

function syncStateOf(data: Uint8Array, root: HeaderNode): string | null {
  const st = findNode(root, 'BG/MP/ST')
  if (!st) return null
  const r = new BinaryReader(data)
  let pos = st.offset + 10
  const count = r.i32(pos)
  pos += 4
  for (let i = 0; i < count; i++) {
    const name = r.recString(pos)
    const type = r.i32(name.end)
    pos = name.end + 4
    const size = type === 1 || type === 2 ? 4 : type === 3 ? 8 : type === 4 ? 2 : type === 6 ? 1 : type === 10 ? -1 : -2
    if (size === -2) return null
    if (type === 3 && name.value === 'gamesyncstate') {
      return Array.from(data.subarray(pos, pos + 8), (b) => b.toString(16).padStart(2, '0')).join('')
    }
    pos = size === -1 ? r.recString(pos).end : pos + size
  }
  return null
}

export interface HeaderExtras {
  /** BG/SR: u32 0, u32 6 e 6 × u32 de estado dos geradores aleatórios; o último repete gamerandomseed. */
  seed: number | null
  randomState: number[]
  /** BG/SM @4: jogador que gravou (bate com Envelope.recorderPlayer). */
  recorderPlayer: number | null
  /** BG/SH: deus maior de cada jogador, na ordem dos jogadores (repete gameplayerNciv). */
  civs: number[]
  /** BG/TR: textos dos gatilhos do mapa (nomes de regras e código XS), quando o mapa tem gatilhos. */
  triggerStrings: string[]
  /** BG/CM: 50 floats da câmera inicial (posição, direção e parâmetros; significado de cada um incerto). */
  camera: number[]
}

/** Lê os nós pequenos de BG que carregam algo identificável. */
export function readHeaderExtras(data: Uint8Array, root: HeaderNode): HeaderExtras {
  const r = new BinaryReader(data)
  const child = (t: string) => root.children.find((c) => c.token === t)
  const out: HeaderExtras = { seed: null, randomState: [], recorderPlayer: null, civs: [], triggerStrings: [], camera: [] }
  const sr = child('SR')
  if (sr && sr.length >= 8) {
    const n = r.u32(sr.offset + 6 + 4)
    for (let i = 0; i < n && 8 + 4 * i + 4 <= sr.length; i++) out.randomState.push(r.u32(sr.offset + 6 + 8 + 4 * i))
    out.seed = out.randomState.at(-1) ?? null
  }
  const sm = child('SM')
  if (sm && sm.length >= 8) out.recorderPlayer = r.u32(sm.offset + 6 + 4)
  const sh = child('SH')
  if (sh && sh.length >= 9) {
    // u32 número de jogadores, u32 (2 nos testes), u8 0; depois 17 bytes por jogador: u32 civ, u32 id, u32, u32 0, u8 0.
    const n = r.u32(sh.offset + 6)
    for (let i = 0; i < n && 9 + i * 17 + 4 <= sh.length; i++) out.civs.push(r.u32(sh.offset + 6 + 9 + i * 17))
  }
  const tr = child('TR')
  if (tr) {
    const end = tr.offset + 6 + tr.length
    for (let p = tr.offset + 6; p + 6 < end; ) {
      const n = r.u16(p)
      if (n >= 2 && r.u16(p + 2) === 0 && p + 4 + n * 2 <= end) {
        const s = r.recString(p).value
        if (/^[\x20-\x7e -ɏ]+$/.test(s)) {
          out.triggerStrings.push(s.trim())
          p += 4 + n * 2
          continue
        }
      }
      p++
    }
  }
  const cm = child('CM')
  if (cm) for (let p = cm.offset + 6 + 4; p + 4 <= cm.offset + 6 + cm.length; p += 4) out.camera.push(r.f32(p))
  return out
}
