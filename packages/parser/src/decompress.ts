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

type NodeZlib = { inflateSync(buf: Uint8Array): Uint8Array }
type NodeProcess = { versions?: { node?: string }; getBuiltinModule?: (id: string) => unknown }

/** O zlib do Node (em C), sem import estático para o pacote continuar rodando no navegador. null fora do Node. */
function nodeZlib(): NodeZlib | null {
  const proc = (globalThis as { process?: NodeProcess }).process
  try {
    return (proc?.getBuiltinModule?.('zlib') as NodeZlib | undefined) ?? null
  } catch {
    return null
  }
}

/**
 * fflate com a saída já do tamanho declarado: sem isso ele começa com um buffer pequeno e vai copiando para maiores
 * (11% da leitura no perfil de CPU). Se o tamanho declarado estiver errado, cai no fflate comum.
 */
function unzlibSized(stream: Uint8Array, declared: number): Uint8Array {
  if (declared > 0 && declared < 512 * 1024 * 1024) {
    try {
      const out = unzlibSync(stream, { out: new Uint8Array(declared) })
      if (out.length === declared) return out
    } catch {
      // tamanho declarado menor que o real: abaixo, sem tamanho.
    }
  }
  return unzlibSync(stream)
}

/** Tamanho inicial da leitura parcial: tabelas do jogo (~13 MB), terreno e jogadores ficam quase sempre dentro disto. */
const PARTIAL_START = 24 * 1024 * 1024
const PARTIAL_STEP = 4 * 1024 * 1024

/**
 * Descompacta só até `enough` aceitar o que já saiu (navegador). O cabeçalho tem de 32 a 74 MB e a impressão digital usa
 * o começo dele. null se o navegador não tiver o descompressor nativo ou o stream falhar.
 */
export async function inflateUntil(stream: Uint8Array, declared: number, enough: (data: Uint8Array) => boolean): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null
  const reader = new Blob([stream.slice()]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  try {
    let out = new Uint8Array(Math.min(declared, PARTIAL_START))
    let size = 0
    let next = PARTIAL_STEP
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return size === declared ? out.subarray(0, size) : null
      if (size + value.length > declared) return null
      if (size + value.length > out.length) {
        const bigger = new Uint8Array(Math.min(declared, Math.max(out.length + 2 * PARTIAL_STEP, size + value.length)))
        bigger.set(out.subarray(0, size))
        out = bigger
      }
      out.set(value, size)
      size += value.length
      if (size >= next) {
        if (enough(out.subarray(0, size))) return out.subarray(0, size)
        next = size + PARTIAL_STEP
      }
    }
  } catch {
    return null
  } finally {
    void reader.cancel().catch(() => {})
  }
}

/** Stream zlib cortado no tamanho exato, pelo descompressor nativo. null se falhar ou o tamanho não bater. */
async function inflateExact(stream: Uint8Array, expected: number): Promise<Uint8Array | null> {
  // No Node (coletor) o zlib em C é 2,9x mais rápido que o fflate (8 replays de dez/2026: 1.161 ms → 400 ms). Os web
  // streams do Node são escritos em JavaScript e ficam mais lentos que o fflate, por isso não são usados lá.
  const node = (globalThis as { process?: NodeProcess }).process?.versions?.node
  if (node) {
    const zlib = nodeZlib()
    if (!zlib) return null
    try {
      const out = zlib.inflateSync(stream)
      const bytes = new Uint8Array(out.buffer, out.byteOffset, out.byteLength)
      return bytes.length === expected ? bytes : null
    } catch {
      return null
    }
  }
  if (typeof DecompressionStream === 'undefined') return null
  try {
    const out = await inflate(stream, 'deflate')
    return out.length === expected ? out : null
  } catch {
    return null
  }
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
  /**
   * Offset do nó BG em `raw`, quando o cabeçalho está dentro de `raw` (formato antigo, veja LEGACY_HEADER_OFFSET).
   * Ausente no formato atual, em que o cabeçalho fica só no bloco l33t.
   */
  headerOffset?: number
}

/**
 * Formato antigo (builds até 512899, 2024): o arquivo inteiro é um bloco l33t, sem o envelope "RG" por fora. Dentro dele
 * vêm o envelope (versão 5, 257 bytes), o cabeçalho (nó BG) e o log de comandos, nessa ordem. Confirmado nos replays das
 * partidas 5778306 (build 490745), 8767171 (505309), 11316372 e 13119748 (512899).
 */
export const LEGACY_HEADER_OFFSET = 257

/**
 * Remove as camadas de compressão de um replay: gzip opcional (.mythrec.gz) e o bloco l33t,
 * que é "l33t" + uint32 (tamanho descompactado) + stream zlib. Com `enough`, `data` pode vir só com o começo do cabeçalho.
 */
export async function decompressReplay(input: Uint8Array, enough?: (data: Uint8Array) => boolean): Promise<DecompressResult> {
  const layers: Container[] = []
  let bytes = input

  if (detectContainer(bytes) === 'gzip') {
    layers.push('gzip')
    bytes = await inflate(bytes, 'gzip')
  }

  const l33tAt = indexOf(bytes, L33T_MAGIC)
  if (l33tAt === -1) {
    // A World's Edge às vezes entrega um arquivo de poucos bytes no lugar do replay (envio do jogo que falhou).
    if (bytes.length < 1024) throw new ReplayFormatError(`Arquivo vazio ou corrompido na fonte (${bytes.length} bytes): não há replay para ler`)
    throw new ReplayFormatError('Marcador "l33t" não encontrado: o arquivo não parece ser um .mythrec')
  }
  layers.push('l33t')
  if (l33tAt === 0) {
    const inner = unzlibSized(bytes.subarray(8), new BinaryReader(bytes).u32(4))
    if (inner[LEGACY_HEADER_OFFSET] === 0x42 && inner[LEGACY_HEADER_OFFSET + 1] === 0x47) {
      return {
        layers,
        raw: inner,
        l33tOffset: 0,
        l33tDeclaredSize: new BinaryReader(bytes).u32(4),
        data: inner.subarray(LEGACY_HEADER_OFFSET),
        headerOffset: LEGACY_HEADER_OFFSET,
      }
    }
  }
  const reader = new BinaryReader(bytes)
  const l33tDeclaredSize = reader.u32(l33tAt + 4)
  // O stream zlib não vai até o fim do arquivo: depois dele vem o log de comandos, sem compressão. O uint32 logo antes
  // de "l33t" é o tamanho do bloco ("l33t" + tamanho + stream), confirmado nos replays de dez/2026: cortando ali, o
  // DecompressionStream nativo (2x mais rápido que o fflate) aceita o stream. Se não bater, o fflate para sozinho no fim.
  const block = l33tAt >= 4 ? reader.u32(l33tAt - 4) : 0
  const exact = block > 8 && l33tAt + block <= bytes.length ? bytes.subarray(l33tAt + 8, l33tAt + block) : null
  const data =
    (exact && enough && (await inflateUntil(exact, l33tDeclaredSize, enough))) ||
    ((exact && (await inflateExact(exact, l33tDeclaredSize))) ?? unzlibSized(bytes.subarray(l33tAt + 8), l33tDeclaredSize))

  return { layers, raw: bytes, l33tOffset: l33tAt, l33tDeclaredSize, data }
}
