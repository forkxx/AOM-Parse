import { BinaryReader } from './binary.js'

/**
 * Tabela de sincronia gravada no fim do arquivo, logo depois do último lote de comandos (Envelope.commandLogEnd).
 *
 * O jogo calcula, a cada tick, um checksum por categoria de sincronia (25 categorias) e grava esses checksums no rodapé
 * de cada lote. No fim do arquivo ele grava a lista das "etiquetas de sincronia" que apareceram durante a partida: o
 * texto do ponto de verificação, o arquivo-fonte do jogo, a linha, a categoria e o tipo do valor. É informação de
 * depuração do motor (ex.: "getRand()" em syncmacros.h), não do jogador, mas explica os últimos ~140 KB do arquivo.
 *
 * Layout (build 608707):
 * ```
 * u32 25, 25 × u32      nível de cada categoria (todos 2)
 * u32 N                 número de etiquetas
 * N × { u32 len, texto ASCII com \0 ; u32 len, caminho do arquivo-fonte com \0 ;
 *       u32 (índice << 16 | linha) ; u32 categoria (0..24) ; u32 tipo do valor (0 nenhum, 2 inteiro, 3, 4 real, 7 texto, 8) }
 * u32                   valor final (provavelmente um checksum do arquivo; algoritmo desconhecido)
 * ```
 */

/**
 * Área do jogo de cada categoria de sincronia, deduzida dos arquivos-fonte das etiquetas de cada categoria nos replays de
 * teste (inferido). 12, 15, 23 e 24 não aparecem e o checksum delas nunca muda.
 */
export const SYNC_CATEGORY_NAMES: Readonly<Record<number, string>> = {
  0: 'aleatoriedade (getRand)',
  1: 'jogador e recursos',
  2: 'esquadrões e IA de esquadrão',
  3: 'grupos de unidades',
  4: 'unidades (morte, posturas)',
  5: 'unidades e mundo',
  6: 'mundo, eventos e construções',
  7: 'árvore de tecnologias',
  8: 'comandos',
  9: 'entidades',
  10: 'movimento, caminhos e formações',
  11: 'terreno',
  13: 'gerenciador de sincronia',
  14: 'unidades e entidades (anexos)',
  16: 'visibilidade (dopples, névoa)',
  17: 'projéteis',
  18: 'ações de unidade (coleta, caça, ataque)',
  19: 'IA de unidade',
  20: 'poderes divinos',
  21: 'protounidades',
  22: 'jogador',
}

/** Tipo do valor de cada etiqueta (inferido pelos textos das etiquetas). */
export const SYNC_VALUE_TYPES: Readonly<Record<number, string>> = {
  0: 'sem valor',
  2: 'inteiro',
  3: 'inteiro de 64 bits / tempo',
  4: 'real',
  7: 'texto',
  8: 'semente aleatória',
}

export interface SyncTag {
  /** Texto do ponto de verificação, ex. "BUnit::checkForDeath UnitId=". */
  label: string
  /** Arquivo-fonte do jogo, só o nome (ex. "unit.cpp"). */
  file: string
  line: number
  /** Ordem em que a etiqueta foi registrada (16 bits altos do campo de linha). */
  index: number
  /** Categoria de sincronia (0..24), a mesma posição do checksum no rodapé de cada lote. */
  category: number
  /** Tipo do valor verificado (veja SYNC_VALUE_TYPES). */
  valueType: number
}

export interface SyncTrailer {
  offset: number
  levels: number[]
  tags: SyncTag[]
  /** Último u32 do arquivo. Não é CRC32 do arquivo nem do log; significado desconhecido. */
  finalValue: number | null
  /** Bytes depois da tabela que não foram entendidos (0 nos replays de teste). */
  leftover: number
}

const latin1 = new TextDecoder('latin1')

export function parseSyncTrailer(raw: Uint8Array, offset: number | undefined): SyncTrailer | null {
  if (offset === undefined || offset <= 0 || offset + 8 > raw.length) return null
  const r = new BinaryReader(raw)
  try {
    let o = offset
    const n = r.u32(o)
    if (n === 0 || n > 64) return null
    o += 4
    const levels: number[] = []
    for (let i = 0; i < n; i++, o += 4) levels.push(r.u32(o))
    const count = r.u32(o)
    o += 4
    const str = (): string => {
      const len = r.u32(o)
      if (len === 0 || o + 4 + len > raw.length) throw new Error('string fora do arquivo')
      const s = latin1.decode(raw.subarray(o + 4, o + 4 + len - 1))
      o += 4 + len
      return s
    }
    const tags: SyncTag[] = []
    for (let i = 0; i < count; i++) {
      const label = str()
      const path = str()
      const where = r.u32(o)
      tags.push({
        label,
        file: path.split('\\').pop() ?? path,
        line: where & 0xffff,
        index: where >>> 16,
        category: r.u32(o + 4),
        valueType: r.u32(o + 8),
      })
      o += 12
    }
    const finalValue = o + 4 <= raw.length ? r.u32(o) : null
    return { offset, levels, tags, finalValue, leftover: Math.max(0, raw.length - (o + 4)) }
  } catch {
    return null
  }
}
