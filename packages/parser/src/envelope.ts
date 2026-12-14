import { BinaryReader, indexOf } from './binary.js'

/** Marcador do rodapé que fecha cada lote de comandos. */
export const BATCH_FOOTER = [0x19, 0x00, 0x00, 0x00]

/** Número de categorias de sincronia (checksums por tick). Igual em todos os replays do build 608707. */
export const SYNC_CATEGORIES = 25

export interface Envelope {
  /** Primeiro uint32 do arquivo (7 em todos os replays testados; provavelmente versão do envelope). */
  version: number
  /** Deve ser "RG". */
  tag: string
  /** Número de lotes de comandos (ticks). Duração aproximada = ticks / 20 segundos. */
  ticks: number
  durationSecs: number
  /** Offset do primeiro lote de comandos no arquivo (sem compressão), ou -1 se não encontrado. */
  commandLogOffset: number
  /** Tamanho do log de comandos em bytes, até o fim do arquivo. */
  commandLogSize: number
  /** u32 @6: 21 em todos os replays testados (versão do formato de gravação, incerto). */
  formatVersion?: number
  /**
   * Jogador que gravou o replay (o "ponto de vista"), u8 @36. Confirmado: bate com o dono do arquivo nos 3 replays de
   * teste e com o nó BG/SM do cabeçalho. 0 = desconhecido.
   */
  recorderPlayer?: number
  /** u32 @27: offset onde termina o último lote de comandos e começa a tabela de sincronia do fim do arquivo. */
  commandLogEnd?: number
  /** Tamanho do bloco l33t (marcador + tamanho + stream zlib), lido depois do token "sv". */
  compressedBlockSize?: number
  /** Nível de cada categoria de sincronia no início da gravação (25 valores, todos 2 nos replays de teste). */
  syncLevels?: number[]
  /** Checksums de sincronia do estado inicial (tick 0), um por categoria. */
  initialChecksums?: number[]
}

/**
 * Lê o envelope "RG" que envolve o bloco l33t. Estrutura confirmada nos replays do build 608707:
 *
 * ```
 * @0   u32 7           versão do envelope
 * @4   "RG"
 * @6   u32 21          versão do formato (incerto)
 * @10  8 bytes 0
 * @18  u32 1, u8 0
 * @23  u32            número de lotes (ticks)
 * @27  u32            fim do log de comandos (= início da tabela de sincronia)
 * @31  u32 24, u8 1
 * @36  u8             jogador que gravou o replay
 * @37  8 bytes 0, u8 1
 * @46  u32 25 + 25 × u32   nível de cada categoria de sincronia
 * @150 u32 0          sem etiquetas de sincronia aqui (a tabela completa fica no fim do arquivo)
 * @154 u32 25 + 25 × u32   checksums do estado inicial
 * @258 u8 0, u32 1
 * @263 "sv" + u32 (tamanho do bloco + 4) + u32 (tamanho do bloco l33t)
 * @273 "l33t" + u32 + zlib
 * ```
 *
 * Depois do stream zlib vêm 37 bytes (u32 31 + 33 zeros) e então o primeiro lote de comandos.
 */
export function parseEnvelope(raw: Uint8Array): Envelope {
  const r = new BinaryReader(raw)
  const ticks = r.u32(23)
  const sv = indexOf(raw, [0x73, 0x76]) // "sv"
  let commandLogOffset = -1
  let compressedBlockSize: number | undefined
  if (sv !== -1 && sv + 10 <= raw.length) {
    const ref = r.u32(sv + 2)
    compressedBlockSize = r.u32(sv + 6)
    const footer = indexOf(raw, BATCH_FOOTER, ref)
    if (footer !== -1) commandLogOffset = footer - 19
  }
  const env: Envelope = {
    version: r.u32(0),
    tag: r.ascii(4, 2),
    ticks,
    durationSecs: ticks / 20,
    commandLogOffset,
    commandLogSize: commandLogOffset === -1 ? 0 : raw.length - commandLogOffset,
  }
  if (raw.length < 263) return env
  env.formatVersion = r.u32(6)
  env.recorderPlayer = r.u8(36)
  const end = r.u32(27)
  if (end > 0 && end <= raw.length) env.commandLogEnd = end
  if (compressedBlockSize !== undefined) env.compressedBlockSize = compressedBlockSize
  const list = (at: number): number[] | undefined => {
    const n = r.u32(at)
    if (n !== SYNC_CATEGORIES) return undefined
    return Array.from({ length: n }, (_, i) => r.u32(at + 4 + i * 4))
  }
  env.syncLevels = list(46)
  env.initialChecksums = list(154)
  return env
}
