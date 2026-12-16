import { BinaryReader, indexOf } from './binary.js'

/** Marcador do rodapé que fecha cada lote de comandos. */
export const BATCH_FOOTER = [0x19, 0x00, 0x00, 0x00]

/** Número de categorias de sincronia (checksums por tick). Igual em todos os replays do build 608707. */
export const SYNC_CATEGORIES = 25

export interface Envelope {
  /**
   * Primeiro uint32 do arquivo: versão do envelope. 7 desde o build 564659 (agosto/2025, segundo o restoration), 6 nos builds 523280 a
   * 559086 (2025: rodapé dos lotes diferente, veja parseCommandLog) e 5 nos builds até 512899 (2024: o arquivo inteiro é
   * um bloco l33t, veja parseLegacyEnvelope).
   */
  version: number
  /** Deve ser "RG". */
  tag: string
  /**
   * Número de lotes de comandos (ticks). Duração aproximada = ticks / 20 segundos. A versão 5 não grava (fica 0 aqui);
   * readReplay preenche com o número de lotes lidos.
   */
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
export function parseEnvelope(raw: Uint8Array, headerOffset?: number): Envelope {
  const r = new BinaryReader(raw)
  if (headerOffset !== undefined) return parseLegacyEnvelope(r, raw, headerOffset)
  const ticks = r.u32(23)
  const sv = indexOf(raw, [0x73, 0x76]) // "sv"
  let commandLogOffset = -1
  let compressedBlockSize: number | undefined
  if (sv !== -1 && sv + 10 <= raw.length) {
    const ref = r.u32(sv + 2)
    compressedBlockSize = r.u32(sv + 6)
    // O 1º lote começa 19 bytes antes do 1º "25 categorias de sincronia". Na versão 6 o rodapé desse lote também
    // tem os 8 bytes extras (veja `legacyFooters` em parseCommandLog), mas eles ficam depois do byte 1 e a conta é a mesma.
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
  env.syncLevels = syncList(r, 46)
  env.initialChecksums = syncList(r, 154)
  return env
}

function syncList(r: BinaryReader, at: number): number[] | undefined {
  const n = r.u32(at)
  if (n !== SYNC_CATEGORIES) return undefined
  return Array.from({ length: n }, (_, i) => r.u32(at + 4 + i * 4))
}

/**
 * Envelope versão 5 (builds até 512899, 2024), dentro do bloco l33t que é o arquivo inteiro. É o envelope atual sem
 * "RG" + u32 21 (6 bytes a menos) e sem "sv"/l33t: o nó BG vem logo depois, em 257. O número de lotes e o fim do log
 * ficam 0, então o log vai até o fim dos dados.
 *
 * ```
 * @0   u32 5
 * @4   8 bytes 0, u32 1, u8 0
 * @17  u32 0 (lotes)  @21 u32 0 (fim do log)
 * @25  u32 23, u8 1
 * @30  u8             jogador que gravou o replay
 * @31  8 bytes 0, u8 1
 * @40  u32 25 + 25 × u32   nível de cada categoria de sincronia
 * @144 u32 0
 * @148 u32 25 + 25 × u32   checksums do estado inicial
 * @252 u8 0, u32 1
 * @257 nó BG (cabeçalho), depois o log de comandos
 * ```
 */
function parseLegacyEnvelope(r: BinaryReader, raw: Uint8Array, headerOffset: number): Envelope {
  const headerEnd = headerOffset + 6 + r.u32(headerOffset + 2)
  const footer = indexOf(raw, BATCH_FOOTER, headerEnd)
  const commandLogOffset = footer === -1 ? -1 : footer - 19
  return {
    version: r.u32(0),
    tag: '',
    ticks: 0,
    durationSecs: 0,
    commandLogOffset,
    commandLogSize: commandLogOffset === -1 ? 0 : raw.length - commandLogOffset,
    recorderPlayer: r.u8(30),
    commandLogEnd: raw.length,
    syncLevels: syncList(r, 40),
    initialChecksums: syncList(r, 148),
  }
}
