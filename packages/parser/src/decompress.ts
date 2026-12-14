import { unzlibSync } from 'fflate'
import { BinaryReader, indexOf } from './binary.js'

export type Container = 'gzip' | 'l33t' | 'unknown'

const GZIP_MAGIC = [0x1f, 0x8b]
const L33T_MAGIC = [0x6c, 0x33, 0x33, 0x74] // "l33t"

export class ReplayFormatError extends Error {
  override name = 'ReplayFormatError'
}

export function detectContainer(bytes: Uint8Array): Container {
  if (bytes[0] === GZIP_MAGIC[0] && bytes[1] === GZIP_MAGIC[1]) return 'gzip'
  if (indexOf(bytes, L33T_MAGIC) !== -1) return 'l33t'
  return 'unknown'
}

async function inflate(bytes: Uint8Array, format: 'gzip' | 'deflate'): Promise<Uint8Array> {
  const stream = new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream(format))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export interface DecompressResult {
  /** Camadas encontradas, de fora para dentro. */
  layers: Container[]
  /** uint32 logo após "l33t": o tamanho descompactado (confirmado nos replays de teste). */
  l33tDeclaredSize: number
  /** Bytes do arquivo depois do gzip opcional (contêm o envelope RG e o log de comandos). */
  raw: Uint8Array
  /** Offset do marcador "l33t" em `raw`. */
  l33tOffset: number
  /** Dados descompactados do bloco l33t: a árvore do cabeçalho (nó BG). */
  data: Uint8Array
}

/**
 * Remove as camadas de compressão de um replay: gzip opcional (.mythrec.gz) e o bloco l33t,
 * que é "l33t" + uint32 (tamanho descompactado) + stream zlib.
 */
export async function decompressReplay(input: Uint8Array): Promise<DecompressResult> {
  const layers: Container[] = []
  let bytes = input

  if (detectContainer(bytes) === 'gzip') {
    layers.push('gzip')
    bytes = await inflate(bytes, 'gzip')
  }

  const l33tAt = indexOf(bytes, L33T_MAGIC)
  if (l33tAt === -1) {
    throw new ReplayFormatError('Marcador "l33t" não encontrado: o arquivo não parece ser um .mythrec')
  }
  layers.push('l33t')
  const l33tDeclaredSize = new BinaryReader(bytes).u32(l33tAt + 4)
  // O stream zlib não vai até o fim do arquivo: depois dele vem o log de comandos, sem compressão.
  // DecompressionStream rejeita bytes depois do fim do stream, então usamos o fflate, que para no fim do stream.
  const data = unzlibSync(bytes.subarray(l33tAt + 8))

  return { layers, raw: bytes, l33tOffset: l33tAt, l33tDeclaredSize, data }
}
