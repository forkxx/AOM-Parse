import { BinaryReader } from './binary.js'

/**
 * Decodificação do log de comandos.
 *
 * Portado do restoration (https://github.com/jerkeeler/restoration, licença MIT, parser/gameCommandParser.go e
 * parser/gameCommands.go, versão de out/2026). A diferença principal é que aqui um comando com tipo desconhecido
 * interrompe a leitura de forma controlada (o resultado traz os comandos lidos até ali e o erro), em vez de
 * falhar a análise inteira.
 */

export const TICKS_PER_SECOND = 20

export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface GameCommand {
  /** Id do tipo (veja COMMAND_NAMES). */
  type: number
  name: string
  /** Índice do jogador na partida (1..12). 0 = natureza/sistema. */
  player: number
  /** Índice do lote (tick). Tempo em segundos = tick / 20. */
  tick: number
  /** Unidades ou construções que receberam o comando. */
  units: number[]
  /** Pontos clicados no mapa (vazio ou (-1,-1,-1) quando o comando não tem posição). */
  vectors: Vec3[]
  /** Bytes de "pré-argumento". O bit 2 do primeiro byte indica Shift (comando enfileirado) em build/task. */
  pre: Uint8Array
  /** Payload específico do tipo, cru. */
  payload: Uint8Array
  /** Conta para eAPM (mesma regra do restoration). */
  eapm: boolean
}

export interface CommandBatch {
  tick: number
  commands: GameCommand[]
  /** Unidades selecionadas gravadas no lote, quando presentes (entryType & 128). */
  selection: number[] | null
}

export interface CommandLog {
  batches: CommandBatch[]
  commands: GameCommand[]
  /** Preenchido quando a leitura parou antes do fim (tipo desconhecido, layout de outro patch etc.). */
  error: string | null
}

export const COMMAND_NAMES: Readonly<Record<number, string>> = {
  0: 'task',
  1: 'research',
  2: 'train',
  3: 'build',
  4: 'setGatherPoint',
  7: 'delete',
  9: 'stop',
  12: 'useProtoPower',
  13: 'marketBuySell',
  14: 'ungarrison',
  16: 'resign',
  18: 'unknown18',
  19: 'tribute',
  23: 'finishUnitTransform',
  25: 'setUnitStance',
  26: 'changeDiplomacy',
  34: 'townBell',
  35: 'autoScoutEvent',
  37: 'changeControlGroup',
  38: 'repair',
  39: 'unknown39',
  41: 'taunt',
  44: 'cheat',
  45: 'cancelQueuedItem',
  48: 'setFormation',
  53: 'startUnitTransform',
  55: 'unknown55',
  66: 'autoqueue',
  67: 'toggleAutoUnitAbility',
  68: 'timeShift',
  69: 'buildWallConnector',
  71: 'seekShelter',
  72: 'prequeueTech',
  73: 'unknown73',
  75: 'prebuyGodPower',
  78: 'unknown78',
}

/** Tamanho fixo do payload de cada tipo (bytes depois dos pré-argumentos). */
const PAYLOAD_SIZE: Readonly<Record<number, number>> = {
  0: 44,
  1: 12,
  2: 18,
  3: 52,
  4: 32,
  7: 9,
  9: 8,
  12: 57,
  13: 20,
  14: 8,
  16: 21,
  18: 12,
  19: 25,
  23: 18,
  25: 14,
  26: 13,
  34: 8,
  35: 12,
  37: 13,
  38: 12,
  39: 12,
  41: 45,
  44: 16,
  45: 20,
  48: 16,
  53: 12,
  55: 20,
  66: 12,
  67: 9,
  68: 32,
  69: 36,
  71: 12,
  72: 16,
  73: 8,
  75: 16,
}

/** Tipos que o restoration exclui do eAPM (automáticos ou que geram um evento por unidade). */
const NOT_EAPM = new Set([4, 16, 35, 37, 53, 69])

export class CommandFormatError extends Error {
  override name = 'CommandFormatError'
}

function payloadSize(r: BinaryReader, type: number, at: number): number {
  if (type === 78) return 16 + r.u32(at + 12) * 4
  const size = PAYLOAD_SIZE[type]
  if (size === undefined) throw new CommandFormatError(`tipo de comando desconhecido: ${type}`)
  return size
}

function readCommand(r: BinaryReader, start: number, tick: number): { cmd: GameCommand; end: number } {
  const type = r.u8(start + 1)
  let o = start + 10 + (type === 14 ? 20 : 8)
  if (r.u32(o) !== 3) throw new CommandFormatError(`esperava 3 no comando tipo ${type} (offset ${o})`)
  o += 4
  let player: number
  if (type === 19) {
    player = r.u8(start + 7)
    o += 4
  } else {
    if (r.u16(o) !== 1) throw new CommandFormatError(`esperava 1 no comando tipo ${type} (offset ${o})`)
    o += 4
    player = r.u16(o)
    if (player > 12) throw new CommandFormatError(`id de jogador inválido: ${player}`)
    o += 4
  }
  o += 4
  const numUnits = r.u16(o)
  o += 4
  const units: number[] = []
  for (let i = 0; i < numUnits; i++, o += 4) units.push(r.u32(o))
  const numVectors = r.u16(o)
  o += 4
  const vectors: Vec3[] = []
  for (let i = 0; i < numVectors; i++, o += 12) vectors.push({ x: r.f32(o), y: r.f32(o + 4), z: r.f32(o + 8) })
  const numPre = 13 + r.u16(o)
  o += 4
  const pre = r.bytes.subarray(o, o + numPre)
  o += numPre
  const size = payloadSize(r, type, o)
  const payload = r.bytes.subarray(o, o + size)
  return {
    cmd: {
      type,
      name: COMMAND_NAMES[type] ?? `unknown${type}`,
      player,
      tick,
      units,
      vectors,
      pre,
      payload,
      eapm: !NOT_EAPM.has(type),
    },
    end: o + size,
  }
}

function footerEnd(r: BinaryReader, offset: number): number {
  let o = offset
  const extra = r.u8(o)
  o += 1 + extra
  const unk = r.u8(o)
  o += 1
  if (unk === 0) o += 8
  else if (unk !== 1) throw new CommandFormatError(`byte inesperado no rodapé do lote (offset ${o - 1}): ${unk}`)
  const quarter = r.u16(o)
  o += 4
  return o + 4 * quarter
}

function readBatch(r: BinaryReader, offset: number, expected: number): { batch: CommandBatch; end: number } {
  let o = offset
  const entryType = r.u32(o)
  o += 5
  if ((entryType & 225) !== entryType) throw new CommandFormatError(`entryType inválido ${entryType} (offset ${offset})`)
  if ((entryType & 96) === 96) throw new CommandFormatError(`entryType inválido ${entryType} (offset ${offset})`)
  o += entryType & 1 ? 1 : 4

  const commands: GameCommand[] = []
  if (entryType & 96) {
    let n: number
    if (entryType & 32) {
      n = r.u8(o)
      o += 1
    } else {
      n = r.u32(o)
      o += 4
    }
    for (let i = 0; i < n; i++) {
      const { cmd, end } = readCommand(r, o, expected)
      commands.push(cmd)
      o = end
    }
  }

  let selection: number[] | null = null
  if (entryType & 128) {
    const n = r.u8(o)
    o += 1
    selection = []
    for (let i = 0; i < n; i++, o += 4) selection.push(r.u32(o))
  }

  o = footerEnd(r, o)
  const tick = r.u32(o)
  o += 4
  if (tick !== expected) throw new CommandFormatError(`índice de lote fora de ordem: ${tick}, esperava ${expected}`)
  if (r.u8(o) !== 0) throw new CommandFormatError(`byte final do lote diferente de 0 (offset ${o})`)
  o += 1
  for (const c of commands) c.tick = tick
  return { batch: { tick, commands, selection }, end: o }
}

/**
 * Lê o log de comandos. `raw` são os bytes depois do gzip opcional; `start` é o offset do primeiro lote
 * (Envelope.commandLogOffset); `ticks` é o número de lotes declarado no envelope.
 */
export function parseCommandLog(raw: Uint8Array, start: number, ticks: number): CommandLog {
  const r = new BinaryReader(raw)
  const batches: CommandBatch[] = []
  const commands: GameCommand[] = []
  let error: string | null = null
  if (start < 0) return { batches, commands, error: 'início do log de comandos não encontrado' }
  let o = start
  try {
    for (let i = 1; i <= ticks; i++) {
      const { batch, end } = readBatch(r, o, i)
      batches.push(batch)
      for (const c of batch.commands) commands.push(c)
      o = end
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
  }
  return { batches, commands, error }
}
