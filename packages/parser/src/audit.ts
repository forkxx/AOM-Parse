import { walk } from './header.js'
import { COMMAND_NAMES } from './commands.js'
import type { Replay } from './index.js'

/**
 * Auditoria de cobertura: quanto do arquivo o parser entende. Usada pelo script scripts/replay-audit.mts e pelos testes
 * para acompanhar a evolução entre ciclos de engenharia reversa.
 *
 * Status de cada trecho:
 * - "decodificado": sabemos o que é e o parser lê;
 * - "estrutura": sabemos o formato (tamanho, framing) mas o significado é parcial ou incerto;
 * - "desconhecido": bytes que o parser pula sem entender.
 */

export type CoverageStatus = 'decodificado' | 'estrutura' | 'desconhecido'

export interface CoverageRegion {
  name: string
  bytes: number
  status: CoverageStatus
}

/** Campos do payload de cada tipo de comando: [offset, tamanho, nome, status]. */
export type PayloadField = [number, number, string, CoverageStatus]

const NEG = (_type: number): PayloadField[] => [[0, 8, 'prefixo -1, -1', 'decodificado']]

/**
 * Mapa dos campos do payload por tipo (build 608707). Os 8 bytes iniciais são sempre dois int32 -1. Tipos sem
 * ocorrência nos replays de teste têm os campos do restoration, marcados como "estrutura".
 */
export const PAYLOAD_FIELDS: Readonly<Record<number, PayloadField[]>> = {
  0: [...NEG(0), [8, 4, 'alvo (id de entidade ou -1)', 'decodificado'], [12, 4, '0', 'decodificado'], [16, 12, 'posição do alvo', 'decodificado'], [28, 4, 'alcance (1.0)', 'estrutura'], [32, 12, '3 × -1', 'decodificado']],
  1: [...NEG(1), [8, 4, 'tecnologia', 'decodificado']],
  2: [...NEG(2), [8, 4, 'proto', 'decodificado'], [12, 5, '-1 + 0xff', 'decodificado'], [17, 1, 'quantidade (1)', 'decodificado']],
  3: [...NEG(3), [8, 4, 'proto', 'decodificado'], [12, 12, 'posição', 'decodificado'], [24, 8, '0, 0', 'decodificado'], [32, 4, 'rotação (-1 = padrão)', 'estrutura'], [36, 16, '4 × -1', 'decodificado']],
  4: [...NEG(4), [8, 12, 'ponto', 'decodificado'], [20, 4, '-2 chão / 0 entidade', 'decodificado'], [24, 4, 'entidade alvo', 'decodificado'], [28, 4, '-1', 'decodificado']],
  7: [...NEG(7), [8, 1, 'u8 0', 'estrutura']],
  9: [...NEG(9)],
  12: [...NEG(12), [8, 4, 'origem (-1 em poder divino)', 'estrutura'], [12, 24, 'ponto 1 e ponto 2', 'decodificado'], [36, 8, '0, 0', 'decodificado'], [44, 4, 'float ±1', 'estrutura'], [48, 4, 'alvo', 'decodificado'], [52, 4, 'poder', 'decodificado'], [56, 1, 'u8', 'estrutura']],
  13: [...NEG(13), [8, 4, 'recurso', 'decodificado'], [12, 4, '0', 'decodificado'], [16, 4, 'quantidade (negativa = venda)', 'decodificado']],
  14: [...NEG(14)],
  16: [...NEG(16), [8, 4, 'jogador que desistiu', 'decodificado'], [12, 4, 'jogador (de novo)', 'decodificado'], [16, 4, '2', 'estrutura'], [20, 1, 'u8 0', 'estrutura']],
  18: [...NEG(18), [8, 4, 'construção onde as unidades entram (inferido)', 'decodificado']],
  19: [...NEG(19), [8, 4, 'recurso', 'decodificado'], [12, 4, 'destinatário', 'decodificado'], [16, 8, 'quantidade, taxa', 'decodificado'], [24, 1, 'u8 1', 'estrutura']],
  23: [...NEG(23), [8, 4, 'proto de destino (WallGate)', 'decodificado'], [12, 4, '-1', 'decodificado'], [16, 2, 'u8 1, u8 1', 'estrutura']],
  25: [...NEG(25), [8, 2, 'postura (u8) + u8', 'estrutura'], [10, 4, 'postura (int32)', 'estrutura']],
  26: [...NEG(26), [8, 5, '?', 'estrutura']],
  34: [...NEG(34)],
  35: [[0, 4, '-1', 'decodificado'], [4, 4, 'número do batedor (1, 2, 3...)', 'decodificado'], [8, 4, '-1', 'decodificado']],
  37: [...NEG(37), [8, 1, 'adiciona/remove', 'decodificado'], [9, 1, 'grupo (0..9)', 'decodificado'], [10, 3, '0', 'decodificado']],
  38: [...NEG(38), [8, 4, '12 (incerto)', 'estrutura']],
  39: [...NEG(39), [8, 4, '?', 'estrutura']],
  41: [...NEG(41), [8, 4, 'número da provocação', 'decodificado'], [12, 33, 'resto', 'estrutura']],
  44: [...NEG(44), [8, 4, 'código do cheat (incerto)', 'estrutura'], [12, 4, 'argumento (incerto)', 'estrutura']],
  45: [...NEG(45), [8, 4, 'item da fila', 'decodificado'], [12, 8, '0, 1', 'estrutura']],
  48: [...NEG(48), [8, 4, 'formação', 'decodificado'], [12, 4, '0', 'decodificado']],
  53: [...NEG(53), [8, 4, 'proto de destino', 'decodificado']],
  55: [...NEG(55), [8, 12, 'ponto no mapa (sinalizador, inferido)', 'estrutura']],
  66: [...NEG(66), [8, 4, 'proto', 'decodificado']],
  67: [...NEG(67), [8, 1, 'liga/desliga', 'decodificado']],
  68: [...NEG(68), [8, 8, '0, 0', 'decodificado'], [16, 8, '-1.0, -1.0', 'decodificado'], [24, 8, '0, 0', 'decodificado']],
  69: [...NEG(69), [8, 4, 'proto (WallConnector)', 'decodificado'], [12, 12, 'ponto', 'decodificado'], [24, 12, 'direção', 'decodificado']],
  71: [...NEG(71), [8, 4, '0', 'decodificado']],
  72: [...NEG(72), [8, 4, 'tecnologia', 'decodificado'], [12, 4, '0', 'decodificado']],
  73: [...NEG(73)],
  75: [...NEG(75), [8, 8, 'poder (incerto)', 'estrutura']],
  78: [...NEG(78), [8, 8, '?', 'estrutura']],
}

export interface CommandTypeCoverage {
  type: number
  name: string
  count: number
  /** Fração (0..1) dos bytes do payload com significado conhecido. */
  payloadDecoded: number
}

export interface ReplayAudit {
  fileBytes: number
  regions: CoverageRegion[]
  /** Fração dos bytes do arquivo (sem compressão externa) por status. */
  fileCoverage: Record<CoverageStatus, number>
  headerRegions: CoverageRegion[]
  /** Fração dos bytes descompactados do cabeçalho por status. */
  headerCoverage: Record<CoverageStatus, number>
  commandTypes: CommandTypeCoverage[]
  /** Fração dos comandos cujo tipo tem nome e payload com campos mapeados. */
  commandsDecoded: number
  /** Fração dos bytes de payload de comando com significado conhecido. */
  payloadBytesDecoded: number
  /** Leitura do log terminou exatamente em Envelope.commandLogEnd. */
  commandLogComplete: boolean
}

function fieldCoverage(type: number, size: number): number {
  const fields = PAYLOAD_FIELDS[type]
  if (!fields || size === 0) return 0
  let ok = 0
  for (const [, len, , status] of fields) if (status === 'decodificado') ok += len
  return Math.min(1, ok / size)
}

function fractions(regions: CoverageRegion[]): Record<CoverageStatus, number> {
  const total = regions.reduce((n, r) => n + r.bytes, 0) || 1
  const out: Record<CoverageStatus, number> = { decodificado: 0, estrutura: 0, desconhecido: 0 }
  for (const r of regions) out[r.status] += r.bytes / total
  return out
}

/** Nós do cabeçalho e o que sabemos de cada um. Os não listados contam como desconhecidos. */
const HEADER_STATUS: Readonly<Record<string, CoverageStatus>> = {
  'BG/FH': 'decodificado',
  'BG/MP/ST': 'decodificado',
  'BG/GM/GD': 'decodificado',
  'BG/SR': 'decodificado',
  'BG/SM': 'estrutura',
  'BG/SH': 'decodificado',
  'BG/TR': 'estrutura',
  'BG/CM': 'estrutura',
  'BG/J1/Z1': 'estrutura',
  'BG/J1/TN': 'estrutura',
  'BG/J1/PL': 'estrutura',
}

export function auditReplay(replay: Replay): ReplayAudit {
  const env = replay.envelope
  const rawSize = env.commandLogOffset >= 0 ? env.commandLogOffset + env.commandLogSize : replay.compressedSize
  const block = env.compressedBlockSize ?? 0
  const logStart = env.commandLogOffset
  const logEnd = env.commandLogEnd ?? rawSize
  const trailerBytes = Math.max(0, rawSize - logEnd)

  // Envelope (273 bytes antes de "l33t"): 36 bytes sem significado conhecido (constantes).
  const regions: CoverageRegion[] = [
    { name: 'envelope RG: campos conhecidos', bytes: 273 - 36, status: 'decodificado' },
    { name: 'envelope RG: constantes sem significado', bytes: 36, status: 'desconhecido' },
    { name: 'bloco l33t (zlib do cabeçalho)', bytes: block, status: 'decodificado' },
    { name: 'separador entre zlib e log (u32 31 + zeros)', bytes: Math.max(0, logStart - 273 - block), status: 'estrutura' },
  ]

  let framing = 0
  let checksumBytes = 0
  let cmdHeader = 0
  let payloadOk = 0
  let payloadOther = 0
  const byType = new Map<number, { count: number; size: number }>()
  for (const b of replay.commands.batches) {
    const size = (b.end ?? 0) - (b.offset ?? 0)
    let inBatch = 0
    for (const c of b.commands) {
      const total = c.payload.length
      const ok = Math.round(fieldCoverage(c.type, total) * total)
      payloadOk += ok
      payloadOther += total - ok
      const headerSize = c.payload.byteOffset - (c.offset ?? c.payload.byteOffset)
      cmdHeader += Math.max(0, headerSize)
      inBatch += Math.max(0, headerSize) + total
      const t = byType.get(c.type) ?? { count: 0, size: total }
      t.count++
      byType.set(c.type, t)
    }
    const syncBytes = 4 + 4 * (replay.commands.syncCategories ?? 0)
    checksumBytes += syncBytes
    framing += Math.max(0, size - inBatch - syncBytes)
  }
  regions.push(
    { name: 'log: estrutura dos lotes, tick, seleção, ajuste de tempo', bytes: framing, status: 'decodificado' },
    { name: 'log: checksums de sincronia por tick', bytes: checksumBytes, status: 'decodificado' },
    { name: 'log: cabeçalho dos comandos', bytes: cmdHeader, status: 'decodificado' },
    { name: 'log: payload com significado', bytes: payloadOk, status: 'decodificado' },
    { name: 'log: payload sem significado claro', bytes: payloadOther, status: 'estrutura' },
  )
  const parsedLog = framing + checksumBytes + cmdHeader + payloadOk + payloadOther
  if (logStart >= 0 && logEnd - logStart > parsedLog) {
    regions.push({ name: 'log: não lido (erro de leitura)', bytes: logEnd - logStart - parsedLog, status: 'desconhecido' })
  }
  if (trailerBytes > 0) {
    const ok = replay.trailer ? trailerBytes - 4 - replay.trailer.leftover : 0
    regions.push({ name: 'tabela de sincronia do fim do arquivo', bytes: ok, status: 'decodificado' })
    regions.push({ name: 'último u32 do arquivo e sobras', bytes: trailerBytes - ok, status: 'desconhecido' })
  }

  // Cabeçalho descompactado: soma por nó de primeiro nível (e de J1), pelo status conhecido.
  const headerRegions: CoverageRegion[] = []
  walk(replay.header, (n, depth) => {
    const isLeafLevel = (depth === 1 && n.token !== 'J1' && n.token !== 'MP' && n.token !== 'GM') || (depth === 2 && (n.path.startsWith('BG/J1/') || n.path === 'BG/MP/ST' || n.path === 'BG/GM/GD'))
    if (!isLeafLevel) return
    headerRegions.push({ name: n.path, bytes: n.length + 6, status: HEADER_STATUS[n.path] ?? 'desconhecido' })
  })
  const grouped = new Map<string, CoverageRegion>()
  for (const r of headerRegions) {
    const key = r.status === 'desconhecido' && r.bytes < 4096 ? `nós pequenos sem significado em ${r.name.split('/').slice(0, -1).join('/')}` : r.name
    const g = grouped.get(key) ?? { name: key, bytes: 0, status: r.status }
    g.bytes += r.bytes
    grouped.set(key, g)
  }
  const headerList = [...grouped.values()].sort((a, b) => b.bytes - a.bytes)

  const commandTypes = [...byType].map(([type, v]) => ({
    type,
    name: COMMAND_NAMES[type] ?? `unknown${type}`,
    count: v.count,
    payloadDecoded: fieldCoverage(type, v.size),
  }))
  commandTypes.sort((a, b) => b.count - a.count)
  const totalCmds = replay.commands.commands.length || 1
  const decodedCmds = commandTypes.filter((t) => t.payloadDecoded >= 0.75).reduce((n, t) => n + t.count, 0)

  return {
    fileBytes: rawSize,
    regions,
    fileCoverage: fractions(regions),
    headerRegions: headerList,
    headerCoverage: fractions(headerList),
    commandTypes,
    commandsDecoded: decodedCmds / totalCmds,
    payloadBytesDecoded: payloadOk / Math.max(1, payloadOk + payloadOther),
    commandLogComplete: replay.commands.error === null && (env.commandLogEnd === undefined || replay.commands.end === env.commandLogEnd),
  }
}
