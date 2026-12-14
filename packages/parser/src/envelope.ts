import { BinaryReader, indexOf } from './binary.js'

/** Marcador do rodapé que fecha cada lote de comandos. */
export const BATCH_FOOTER = [0x19, 0x00, 0x00, 0x00]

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
}

/**
 * Lê o envelope "RG" que envolve o bloco l33t. Estrutura observada (restoration + replays de dez/2026):
 * - u32 @0: 7; "RG" @4
 * - u32 @23: número de lotes de comandos
 * - token "sv" seguido de u32: referência ao fim do bloco compactado; o primeiro lote começa 19 bytes antes
 *   do primeiro rodapé 0x19000000 depois dessa posição.
 */
export function parseEnvelope(raw: Uint8Array): Envelope {
  const r = new BinaryReader(raw)
  const ticks = r.u32(23)
  const sv = indexOf(raw, [0x73, 0x76]) // "sv"
  let commandLogOffset = -1
  if (sv !== -1) {
    const ref = r.u32(sv + 2)
    const footer = indexOf(raw, BATCH_FOOTER, ref)
    if (footer !== -1) commandLogOffset = footer - 19
  }
  return {
    version: r.u32(0),
    tag: r.ascii(4, 2),
    ticks,
    durationSecs: ticks / 20,
    commandLogOffset,
    commandLogSize: commandLogOffset === -1 ? 0 : raw.length - commandLogOffset,
  }
}
