import { BinaryReader } from './binary.js'
import { findNode, type HeaderNode } from './header.js'
import type { GameTables } from './xmb.js'

/**
 * Leitura do "snapshot" do jogo no tick 0 (nó BG/J1): mapa, entidades iniciais e dados por jogador.
 *
 * Portado em parte do restoration (parser/entities.go e parser/terrain.go, licença MIT) e ampliado com o que foi
 * encontrado na auditoria de dez/2026 (build 608707).
 */

export interface SnapshotEntity {
  /** Id da entidade, o mesmo usado nos comandos (18 bits de índice + geração). */
  id: number
  owner: number
  protoId: number
  proto: string | null
  x: number
  y: number
  z: number
}

export interface SnapshotPlayer {
  id: number
  /** Nome gravado no estado do jogo. O do jogador 0 vem traduzido para o idioma de quem gravou ("Mãe Natureza"). */
  name: string
  /** Chave de texto do nome, quando há (ex. "STR_MOTHER_NATURE"). */
  nameKey: string | null
  civId: number
  /** Poder divino inicial (id na tabela de poderes) e nome, lido de PL/BP/P9. */
  startingGodPowerId: number | null
  startingGodPower: string | null
  /** Posição do centro urbano inicial. */
  start: { x: number; z: number } | null
  /** PL/BP/P2 @20: 1 quando o jogador usa o pacote de texturas HD (bate com gameplayerNassetpack nos 3 replays). */
  assetPack: boolean | null
  /**
   * PL/BP/P2 @24: o id do perfil Relic Link (o mesmo de gameplayerNrlinkid e do aomstats). A auditoria de dez/2026 lia
   * esses 4 bytes como float (Nexus = 2,953); a calibração com 21 replays mostrou que são o u32 do id do perfil
   * (1077740313 lido como float dá 2,9533). É da conta, não do PC: as duas contas do Zapata têm valores diferentes.
   */
  profileId: number | null
}

export interface MapSnapshot {
  /** Tamanho em tiles e tamanho do tile em metros (largura em metros = width * tileSize). */
  width: number
  height: number
  tileSize: number
  /** Grupos de textura do terreno e quantas texturas cada um tem. */
  textureGroups: { name: string; textures: number }[]
  entities: SnapshotEntity[]
  /** Quantidade de cada tipo de entidade da natureza (jogador 0): árvores, minas, caça, relíquias, assentamentos. */
  natureCounts: Record<string, number>
  players: SnapshotPlayer[]
  /** Idioma do jogo de quem gravou, deduzido do nome traduzido da natureza (ex. "pt" para "Mãe Natureza"). */
  recorderLanguage: string | null
}

const NATURE_NAMES: Readonly<Record<string, string>> = {
  'Mother Nature': 'en',
  'Mãe Natureza': 'pt',
  'Madre Naturaleza': 'es',
  'Mère Nature': 'fr',
  'Mutter Natur': 'de',
  'Madre Natura': 'it',
  'Matka Natura': 'pl',
  'Мать-природа': 'ru',
  'Doğa Ana': 'tr',
  '大自然': 'zh',
  '自然': 'zh',
  '母なる自然': 'ja',
  '대자연': 'ko',
}

function parseEntities(r: BinaryReader, z1: HeaderNode, tables?: GameTables): SnapshotEntity[] {
  const out: SnapshotEntity[] = []
  const end = z1.offset + 6 + z1.length
  let pos = z1.offset + 6 + 8
  const tok = (p: number) => r.ascii(p, 2)
  while (pos + 12 <= end) {
    if (tok(pos) !== 'H1' || tok(pos + 6) !== 'EN') {
      pos++
      continue
    }
    const recEnd = pos + 6 + r.u32(pos + 2)
    const en = pos + 12
    const p1 = en + r.u32(pos + 8)
    if (recEnd > end || p1 + 10 > recEnd || tok(p1) !== 'P1') {
      pos++
      continue
    }
    const protoId = r.i32(p1 + 6)
    out.push({
      id: r.i32(en),
      owner: r.u32(en + 8),
      protoId,
      proto: tables && protoId >= 0 ? (tables.protos[protoId] ?? null) : null,
      x: r.f32(en + 32),
      y: r.f32(en + 36),
      z: r.f32(en + 40),
    })
    pos = recEnd
  }
  return out
}

function parseTerrainInfo(r: BinaryReader, tn: HeaderNode) {
  let p = tn.offset + 6 + 21
  const groups = r.u32(p)
  p += 4
  if (groups > 64) return null
  const textureGroups: { name: string; textures: number }[] = []
  for (let i = 0; i < groups; i++) {
    const s = r.recString(p)
    p = s.end
    const n = r.u32(p)
    p += 4
    for (let j = 0; j < n; j++) p = r.recString(p).end
    textureGroups.push({ name: s.value, textures: n })
  }
  return { width: r.u32(p), height: r.u32(p + 4), tileSize: r.f32(p + 8), textureGroups }
}

const PES = [0x50, 0x45, 0x53, 0x00]

function parsePlayers(r: BinaryReader, pl: HeaderNode, tables?: GameTables): Omit<SnapshotPlayer, 'start'>[] {
  const out: Omit<SnapshotPlayer, 'start'>[] = []
  for (const bp of pl.children) {
    if (bp.token !== 'BP') continue
    const child = (t: string) => bp.children.find((c) => c.token === t)
    const p1 = child('P1')
    const p2 = child('P2')
    const p9 = child('P9')
    if (!p1) continue
    // P1: u32 índice, u8 0, string nome, [string chave de texto, u8, string nome], ...
    const id = r.u32(p1.offset + 6)
    const nameStr = r.recString(p1.offset + 11)
    let nameKey: string | null = null
    const next = r.recString(nameStr.end)
    if (/^STR_[A-Z0-9_]+$/.test(next.value)) nameKey = next.value
    else if (r.u16(nameStr.end) === 0) {
      const k = r.recString(nameStr.end + 4)
      if (/^STR_[A-Z0-9_]+$/.test(k.value)) nameKey = k.value
    }
    if (!nameKey) {
      // Natureza: nome, nome de novo, chave STR_ (cada um uma string).
      const a = r.recString(nameStr.end)
      const b = a.end + 4 <= p1.offset + 6 + p1.length ? r.recString(a.end) : null
      if (b && /^STR_[A-Z0-9_]+$/.test(b.value)) nameKey = b.value
    }
    let startingGodPowerId: number | null = null
    if (p9) {
      const body = r.bytes.subarray(p9.offset + 6, p9.offset + 6 + p9.length)
      for (let i = 0; i + 14 <= body.length; i++) {
        if (PES.every((b, k) => body[i + k] === b)) {
          startingGodPowerId = r.i32(p9.offset + 6 + i + 10)
          break
        }
      }
    }
    const power = startingGodPowerId !== null ? tables?.powers[startingGodPowerId] : undefined
    out.push({
      id,
      name: nameStr.value,
      nameKey,
      civId: p2 ? r.u32(p2.offset + 10) : -1,
      startingGodPowerId: power ? startingGodPowerId : null,
      startingGodPower: power?.name ?? null,
      assetPack: p2 && p2.length >= 28 && id > 0 ? r.u32(p2.offset + 6 + 20) === 1 : null,
      profileId: p2 && p2.length >= 28 && id > 0 ? r.u32(p2.offset + 6 + 24) : null,
    })
  }
  return out
}

/** Lê mapa, entidades iniciais e jogadores do snapshot BG/J1. Retorna null se o nó não existir. */
export function readMapSnapshot(data: Uint8Array, root: HeaderNode, tables?: GameTables): MapSnapshot | null {
  const r = new BinaryReader(data)
  const z1 = findNode(root, 'BG/J1/Z1')
  const tn = findNode(root, 'BG/J1/TN')
  const pl = findNode(root, 'BG/J1/PL')
  if (!z1 && !tn && !pl) return null
  let entities: SnapshotEntity[] = []
  let terrain: ReturnType<typeof parseTerrainInfo> = null
  let players: Omit<SnapshotPlayer, 'start'>[] = []
  try {
    if (z1) entities = parseEntities(r, z1, tables)
  } catch {
    entities = []
  }
  try {
    if (tn) terrain = parseTerrainInfo(r, tn)
  } catch {
    terrain = null
  }
  try {
    if (pl) players = parsePlayers(r, pl, tables)
  } catch {
    players = []
  }
  const natureCounts: Record<string, number> = {}
  for (const e of entities) if (e.owner === 0 && e.proto) natureCounts[e.proto] = (natureCounts[e.proto] ?? 0) + 1
  const startOf = (id: number) => {
    const tc = entities.find((e) => e.owner === id && e.proto === 'TownCenter')
    return tc ? { x: tc.x, z: tc.z } : null
  }
  const nature = players.find((p) => p.id === 0)
  return {
    width: terrain?.width ?? 0,
    height: terrain?.height ?? 0,
    tileSize: terrain?.tileSize ?? 0,
    textureGroups: terrain?.textureGroups ?? [],
    entities,
    natureCounts,
    players: players.map((p) => ({ ...p, start: p.id === 0 ? null : startOf(p.id) })),
    recorderLanguage: nature ? (NATURE_NAMES[nature.name] ?? null) : null,
  }
}
