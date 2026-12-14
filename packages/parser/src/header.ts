import { BinaryReader } from './binary.js'

/** Nós que contêm filhos. Os demais são folhas (fonte: restoration). */
export const NODES_WITH_CHILDREN = new Set(['BG', 'J1', 'PL', 'BP', 'MP', 'GM', 'GD'])

export const ROOT_TOKEN = 'BG'

/** Distância máxima varrida à procura do próximo token (igual ao restoration). */
const MAX_SCAN = 50

export interface HeaderNode {
  token: string
  /** Caminho a partir da raiz, por exemplo "BG/GM/GD". */
  path: string
  offset: number
  /** Tamanho do conteúdo (sem os 6 bytes de token + tamanho). */
  length: number
  children: HeaderNode[]
}

export function nodeEnd(node: HeaderNode): number {
  return node.offset + 6 + node.length
}

function isTokenChar(c: number): boolean {
  return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39)
}

function isToken(a: number, b: number): boolean {
  // "kL" aparece logo após BG/GM/GD e não é um nó válido (significado ainda desconhecido).
  if (a === 0x6b && b === 0x4c) return false
  return isTokenChar(a) && isTokenChar(b)
}

function findToken(r: BinaryReader, from: number, upper: number): number {
  const limit = Math.min(upper, r.length - 1, from + MAX_SCAN + 1)
  for (let p = from; p < limit; p++) {
    if (isToken(r.u8(p), r.u8(p + 1))) return p
  }
  return -1
}

function readNode(r: BinaryReader, offset: number, parentPath: string): HeaderNode {
  const token = r.ascii(offset, 2)
  return {
    token,
    path: parentPath ? `${parentPath}/${token}` : token,
    offset,
    length: r.u32(offset + 2),
    children: [],
  }
}

function parseChildren(r: BinaryReader, parent: HeaderNode): void {
  const end = nodeEnd(parent)
  let pos = parent.offset + 6
  while (pos < end) {
    const at = findToken(r, pos, end)
    if (at === -1 || at + 6 > r.length) break
    const child = readNode(r, at, parent.path)
    if (nodeEnd(child) > end || child.path === 'BG/GM/GD/uI') {
      pos = at + 1
    } else {
      parent.children.push(child)
      pos = nodeEnd(child)
    }
  }
  for (const child of parent.children) {
    if (NODES_WITH_CHILDREN.has(child.token)) parseChildren(r, child)
  }
}

/** Lê a árvore de nós do cabeçalho a partir dos dados já descompactados. */
export function parseHeaderTree(data: Uint8Array): HeaderNode {
  const r = new BinaryReader(data)
  const root = readNode(r, 0, '')
  if (root.token !== ROOT_TOKEN) {
    throw new Error(`Esperado nó raiz "${ROOT_TOKEN}", encontrado "${root.token}"`)
  }
  parseChildren(r, root)
  return root
}

export function findNode(root: HeaderNode, path: string): HeaderNode | undefined {
  if (root.path === path) return root
  for (const child of root.children) {
    if (path === child.path || path.startsWith(child.path + '/')) {
      const found = findNode(child, path)
      if (found) return found
    }
  }
  return undefined
}

export function walk(root: HeaderNode, visit: (node: HeaderNode, depth: number) => void, depth = 0): void {
  visit(root, depth)
  for (const child of root.children) walk(child, visit, depth + 1)
}
