import { BinaryReader } from './binary.js'
import type { HeaderNode } from './header.js'

/**
 * Leitura dos arquivos XMB embutidos no cabeçalho (BG/GM/GD/gd e BG/GM/GD/mU).
 *
 * Portado do restoration (https://github.com/jerkeeler/restoration, licença MIT, parser/xmb.go). Os XMB trazem as
 * tabelas do jogo que traduzem os ids dos comandos em nomes: "proto" (unidades e construções), "techtree"
 * (tecnologias e avanços de era), "powers" (poderes divinos e habilidades) e "civs" (deuses maiores).
 */

export interface XmbNode {
  element: string
  value: string
  attributes: Record<string, string>
  children: XmbNode[]
}

const DATA_OFFSET = 6

/** Onde começa cada XMB, por nome. Não lê o conteúdo (é grande); use parseXmb sob demanda. */
export function parseXmbMap(data: Uint8Array, root: HeaderNode): Map<string, number> {
  const r = new BinaryReader(data)
  const map = new Map<string, number>()
  const gd = root.children.find((c) => c.token === 'GM')?.children.find((c) => c.token === 'GD')
  if (!gd) return map
  for (const child of gd.children) {
    if (child.token === 'gd') {
      let offset = child.offset + DATA_OFFSET + 1
      const numFiles = r.u32(offset)
      offset += 4
      for (let i = 0; i < numFiles; i++) {
        let name: string
        if (numFiles > 1) {
          const first = r.recString(offset)
          const second = r.recString(first.end)
          name = second.value
          offset = second.end
        } else {
          name = r.recString(offset + 20).value
        }
        map.set(name, offset)
      }
    } else if (child.token === 'mU') {
      // Build 601511+: o catálogo de unidades saiu do "proto" em gd e foi para mU, depois de 14 bytes de preâmbulo.
      map.set('proto', child.offset + DATA_OFFSET + 14)
    }
  }
  return map
}

export function parseXmb(data: Uint8Array, offset: number): XmbNode {
  const r = new BinaryReader(data)
  if (r.ascii(offset, 2) !== 'X1') throw new Error(`XMB sem "X1" em ${offset}`)
  offset += 6
  if (r.ascii(offset, 2) !== 'XR') throw new Error(`XMB sem "XR" em ${offset}`)
  offset += 2
  offset += 4 // sempre 4
  const version = r.u32(offset)
  if (version !== 8) throw new Error(`Versão de XMB inesperada: ${version}`)
  offset += 4
  const elements: string[] = []
  const numElements = r.u32(offset)
  offset += 4
  for (let i = 0; i < numElements; i++) {
    const s = r.recString(offset)
    elements.push(s.value)
    offset = s.end
  }
  const attributes: string[] = []
  const numAttributes = r.u32(offset)
  offset += 4
  for (let i = 0; i < numAttributes; i++) {
    const s = r.recString(offset)
    attributes.push(s.value)
    offset = s.end
  }
  return readNode(r, offset, elements, attributes).node
}

function readNode(r: BinaryReader, offset: number, elements: string[], attributes: string[]): { node: XmbNode; end: number } {
  if (r.ascii(offset, 2) !== 'XN') throw new Error(`Nó XMB sem "XN" em ${offset}`)
  offset += 6
  const value = r.recString(offset)
  offset = value.end
  const element = elements[r.u32(offset)] ?? '?'
  offset += 8
  const numAttributes = r.u32(offset)
  offset += 4
  const attrs: Record<string, string> = {}
  for (let i = 0; i < numAttributes; i++) {
    const name = attributes[r.u32(offset)] ?? '?'
    const v = r.recString(offset + 4)
    attrs[name] = v.value
    offset = v.end
  }
  const numChildren = r.u32(offset)
  offset += 4
  const children: XmbNode[] = []
  for (let i = 0; i < numChildren; i++) {
    const child = readNode(r, offset, elements, attributes)
    children.push(child.node)
    offset = child.end
  }
  return { node: { element, value: value.value, attributes: attrs, children }, end: offset }
}

/** Tabelas de nomes do replay. Cada uma é a lista de filhos da raiz do XMB; o id do comando é o índice. */
export interface GameTables {
  protos: string[]
  techs: string[]
  powers: { name: string; godPower: boolean }[]
  /** Índice do civ (gameplayerNciv) → nome do deus maior. 0 = natureza. */
  gods: string[]
}

/**
 * Tabelas já lidas, pela assinatura dos XMB (tamanho + amostra dos bytes). Elas são iguais em todos os replays do
 * mesmo build, e lê-las era ~20% do tempo de leitura de um replay.
 */
const tablesCache = new Map<string, GameTables>()
const TABLE_NAMES = ['civs', 'proto', 'techtree', 'powers'] as const

function tablesKey(data: Uint8Array, map: Map<string, number>): string {
  const parts: string[] = []
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  for (const name of TABLE_NAMES) {
    const at = map.get(name)
    if (at === undefined || at + 6 > data.length) {
      parts.push('-')
      continue
    }
    const size = view.getUint32(at + 2, true)
    const end = Math.min(data.length, at + 6 + size)
    // FNV-1a numa amostra (1 byte a cada 61, mais os 4 KB finais): barato e muda com qualquer patch dos dados.
    let h = 0x811c9dc5
    for (let i = at; i < end; i += 61) h = Math.imul(h ^ data[i]!, 0x01000193)
    for (let i = Math.max(at, end - 4096); i < end; i++) h = Math.imul(h ^ data[i]!, 0x01000193)
    parts.push(`${size}:${(h >>> 0).toString(36)}`)
  }
  return parts.join('|')
}

export function readGameTables(data: Uint8Array, root: HeaderNode): GameTables {
  const map = parseXmbMap(data, root)
  const key = tablesKey(data, map)
  const cached = tablesCache.get(key)
  if (cached) return cached
  const tables = readGameTablesUncached(data, map)
  if (tablesCache.size >= 4) tablesCache.delete(tablesCache.keys().next().value!)
  tablesCache.set(key, tables)
  return tables
}

function readGameTablesUncached(data: Uint8Array, map: Map<string, number>): GameTables {
  const load = (name: string): XmbNode | null => {
    const at = map.get(name)
    if (at === undefined) return null
    try {
      return parseXmb(data, at)
    } catch {
      return null
    }
  }
  const names = (n: XmbNode | null) => n?.children.map((c) => c.attributes.name ?? '') ?? []
  const civs = load('civs')
  const gods = ['Nature']
  for (const civ of civs?.children ?? []) {
    if (civ.element !== 'civ') continue
    for (const e of civ.children) if (e.element === 'name') gods.push(e.value)
  }
  return {
    protos: names(load('proto')),
    techs: names(load('techtree')),
    powers: (load('powers')?.children ?? []).map((c) => ({ name: c.attributes.name ?? '', godPower: 'godpower' in c.attributes })),
    gods,
  }
}
