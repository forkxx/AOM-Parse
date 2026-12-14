export { BinaryReader, indexOf } from './binary.js'
export { detectContainer, decompressReplay, ReplayFormatError } from './decompress.js'
export type { Container, DecompressResult } from './decompress.js'
export { parseHeaderTree, findNode, walk, nodeEnd, NODES_WITH_CHILDREN, ROOT_TOKEN } from './header.js'
export type { HeaderNode } from './header.js'

import { decompressReplay } from './decompress.js'
import { parseHeaderTree, type HeaderNode } from './header.js'
import type { Container } from './decompress.js'

export interface ReplayOverview {
  layers: Container[]
  compressedSize: number
  decompressedSize: number
  header: HeaderNode
  /** Offset onde o cabeçalho termina e começa o log de comandos (fase 1). */
  headerEnd: number
}

/**
 * Ponto de entrada atual: descompacta o replay e lê a árvore do cabeçalho.
 * Metadados, XMB e comandos chegam na fase 1 (veja docs/roadmap.md).
 */
export async function readReplayOverview(file: Uint8Array): Promise<ReplayOverview> {
  const { layers, data } = await decompressReplay(file)
  const header = parseHeaderTree(data)
  return {
    layers,
    compressedSize: file.length,
    decompressedSize: data.length,
    header,
    headerEnd: header.offset + 6 + header.length,
  }
}
