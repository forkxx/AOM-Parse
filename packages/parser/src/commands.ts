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
  /**
   * u32 depois do id do jogador no cabeçalho do comando: 0 = a lista `units` traz unidades/construções; 3 = comando do
   * jogador (poder divino, muralha, mercado, desistência, provocação), e aí `units` traz o id do próprio jogador ou os
   * destinatários. Confirmado nos 3 replays de teste.
   */
  sourceKind?: number
  /** Shift: comando enfileirado (bit 2 do primeiro byte de `pre`). Só tem sentido em task/build/repair. */
  queued?: boolean
  /**
   * Último byte de `pre`. Em task (0) só fica acima de 0 quando a mesma seleção repete a ordem em até ~1 s; parece contar
   * cliques repetidos (inferido).
   */
  repeat?: number
  /** Ungarrison (14): os 3 int32 extras do cabeçalho. O do meio é o proto da unidade a desguarnecer (-1 = todas). */
  headerArgs?: number[]
  /** Offset do comando no arquivo. */
  offset?: number
}

export interface CommandBatch {
  tick: number
  commands: GameCommand[]
  /**
   * Unidades selecionadas gravadas no lote, quando presentes (entryType & 128). Atenção: só a seleção de QUEM GRAVOU o
   * replay é gravada (nos 3 replays de teste, ~97% dos ids selecionados são do jogador que gravou; o resto são unidades
   * do adversário ou da natureza clicadas para inspecionar). Lista vazia = desmarcou tudo.
   */
  selection: number[] | null
  /** Primeiro u32 do lote: máscara 1 (ajuste curto), 32 (até 255 comandos), 64 (contagem u32), 128 (seleção). */
  entryType?: number
  /**
   * Ajuste de tempo do lote em milissegundos (int8 se entryType & 1, senão int32). Quase sempre 0; o primeiro lote traz
   * 100 e alguns lotes trazem valores negativos. A soma da partida inteira dá 50 nos 3 replays de teste. Os valores fora
   * de zero parecem ser compensação de atraso da rede (inferido).
   */
  timeAdjustMs?: number
  offset?: number
  end?: number
}

export interface CommandLog {
  batches: CommandBatch[]
  commands: GameCommand[]
  /** Preenchido quando a leitura parou antes do fim (tipo desconhecido, layout de outro patch etc.). */
  error: string | null
  /** Offset onde terminou o último lote lido (deve bater com Envelope.commandLogEnd). */
  end?: number
  /**
   * Checksums de sincronia de cada lote: `checksums[(tick - 1) * syncCategories + categoria]`. O jogo compara esses
   * valores entre os jogadores para detectar dessincronia. Categorias 12, 15, 23 e 24 não mudam nunca nos replays de teste.
   */
  checksums?: Uint32Array
  syncCategories?: number
  /** Bytes extras de rodapé (primeiro byte do rodapé > 0). 0 em todos os replays de teste. */
  footerExtraBytes?: number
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
  // Inferido na calibração de dez/2026: unidades + id de uma construção do próprio jogador (centro urbano, torre...).
  18: 'garrison',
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

/**
 * Mudanças de tamanho de payload entre builds do jogo. Cada entrada vale para replays com build MENOR que `before`.
 * Quando o build não é conhecido, vale o layout atual. O `before` é o build mais antigo em que o tamanho novo foi visto.
 *
 * - build 502628 (2024): setGatherPoint (4) passou de 28 para 32 bytes. Confirmado na partida 5778306 (build 490745):
 *   com 28 o log vai até o último byte; os builds 502628 (partida 8223430), 505309 e 512899 já usam 32.
 * - build 534149 (2025): finishUnitTransform (23) passou de 14 para 18 e seekShelter (71) de 8 para 12. Confirmado nas
 *   partidas 13502805 e 13615044 (build 523280) e 8767171/11316372 (505309/512899) com os tamanhos antigos, e em 7
 *   partidas dos builds 534149, 537250 e 553002 com os novos: o log termina exatamente no fim declarado. A provocação
 *   (41) mudou de 41 para 45 junto com o seekShelter segundo o restoration (julho/2025); nenhum replay antigo de teste
 *   tem provocação, então o build da troca do 41 é inferido.
 * - O finishUnitTransform (23) já tinha 18 bytes no build 533324: a partida 15476765 parava no lote 8184 (o primeiro com
 *   esse comando) com 14 e lê os 30072 lotes até o fim com 18. O seekShelter (71) e a provocação (41) não aparecem nela,
 *   então continuam com a troca no 534149.
 *
 * - build 601511 (maio/2026): prequeueTech (72) passou de 13 bytes (8 × 0xff, id da tecnologia, u8) para 16 (o u8 virou
 *   um int32). Confirmado em 16 replays dos builds 592914 e 595758 (mar–abr/2026): com 16 bytes a leitura saía do
 *   alinhamento no primeiro prequeueTech e parava no meio da partida.
 */
export const LAYOUT_CHANGES: readonly { before: number; sizes: Readonly<Record<number, number>> }[] = [
  { before: 502628, sizes: { 4: 28 } },
  { before: 533324, sizes: { 23: 14 } },
  { before: 534149, sizes: { 41: 41, 71: 8 } },
  { before: 601511, sizes: { 72: 13 } },
]

/** Tamanhos de payload para um build (os do build atual, com as trocas dos builds antigos aplicadas). */
export function payloadSizesFor(build: number | null | undefined): Readonly<Record<number, number>> {
  if (!build) return PAYLOAD_SIZE
  let sizes: Record<number, number> | null = null
  for (const change of LAYOUT_CHANGES) {
    if (build < change.before) sizes = { ...(sizes ?? PAYLOAD_SIZE), ...change.sizes }
  }
  return sizes ?? PAYLOAD_SIZE
}

function payloadSize(r: BinaryReader, type: number, at: number, sizes: Readonly<Record<number, number>>): number {
  if (type === 78) return 16 + r.u32(at + 12) * 4
  const size = sizes[type]
  if (size === undefined) throw new CommandFormatError(`tipo de comando desconhecido: ${type}`)
  return size
}

function readCommand(r: BinaryReader, start: number, tick: number, sizes: Readonly<Record<number, number>>): { cmd: GameCommand; end: number } {
  const type = r.u8(start + 1)
  let o = start + 10 + (type === 14 ? 20 : 8)
  if (r.u32(o) !== 3) throw new CommandFormatError(`esperava 3 no comando tipo ${type} (offset ${o})`)
  o += 4
  let player: number
  if (type === 19) {
    // Cabeçalho: u8 1, u32 tipo, u8 tipo, u32 jogador (@6). O restoration lia @7, que dava sempre 0 (confirmado com 14
    // tributos em 4v4, dez/2026).
    player = r.u8(start + 6)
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
  const sourceKind = r.u32(start + 10 + (type === 14 ? 20 : 8) + 4 + (type === 19 ? 4 : 8))
  const numPre = 13 + r.u16(o)
  o += 4
  const pre = r.bytes.subarray(o, o + numPre)
  o += numPre
  const size = payloadSize(r, type, o, sizes)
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
      sourceKind,
      queued: (pre[0]! & 2) !== 0,
      repeat: pre[pre.length - 1] ?? 0,
      ...(type === 14 ? { headerArgs: [r.i32(start + 5), r.i32(start + 9), r.i32(start + 13)] } : {}),
      offset: start,
    },
    end: o + size,
  }
}

interface Footer {
  end: number
  extra: number
  /** Offset do primeiro checksum e quantidade. */
  checksumsAt: number
  checksumCount: number
}

/**
 * Rodapé do lote: u8 n + n bytes extras; u8 1 (ou 0 + 8 bytes; nos envelopes antigos, sempre + 8 bytes); u32 número de categorias de sincronia (25) e um
 * checksum u32 por categoria.
 */
function readFooter(r: BinaryReader, offset: number, legacy: boolean): Footer {
  // Envelopes 5 e 6 (builds até 559086): depois do byte 0/1 sempre vêm 8 bytes. No envelope 7 só depois do 0.
  let o = offset
  const extra = r.u8(o)
  o += 1 + extra
  const unk = r.u8(o)
  o += 1
  if (unk === 0 || (legacy && unk === 1)) o += 8
  else if (unk !== 1) throw new CommandFormatError(`byte inesperado no rodapé do lote (offset ${o - 1}): ${unk}`)
  const count = r.u16(o)
  o += 4
  return { end: o + 4 * count, extra, checksumsAt: o, checksumCount: count }
}

function readBatch(r: BinaryReader, offset: number, expected: number, sizes: Readonly<Record<number, number>>, legacy: boolean): { batch: CommandBatch; end: number; footer: Footer } {
  let o = offset
  const entryType = r.u32(o)
  o += 5
  if ((entryType & 225) !== entryType) throw new CommandFormatError(`entryType inválido ${entryType} (offset ${offset})`)
  if ((entryType & 96) === 96) throw new CommandFormatError(`entryType inválido ${entryType} (offset ${offset})`)
  const timeAdjustMs = entryType & 1 ? r.view.getInt8(o) : r.i32(o)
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
      const { cmd, end } = readCommand(r, o, expected, sizes)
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

  const footer = readFooter(r, o, legacy)
  o = footer.end
  const tick = r.u32(o)
  o += 4
  if (tick !== expected) throw new CommandFormatError(`índice de lote fora de ordem: ${tick}, esperava ${expected}`)
  if (r.u8(o) !== 0) throw new CommandFormatError(`byte final do lote diferente de 0 (offset ${o})`)
  o += 1
  for (const c of commands) c.tick = tick
  return { batch: { tick, commands, selection, entryType, timeAdjustMs, offset, end: o }, end: o, footer }
}

/**
 * Lê o log de comandos. `raw` são os bytes depois do gzip opcional; `start` é o offset do primeiro lote
 * (Envelope.commandLogOffset); `ticks` é o número de lotes declarado no envelope (0 = desconhecido: lê até o fim de
 * `raw`, como no envelope 5); `envelopeVersion` abaixo de 7 liga o rodapé de lote antigo.
 */
export function parseCommandLog(raw: Uint8Array, start: number, ticks: number, build?: number | null, envelopeVersion?: number): CommandLog {
  const sizes = payloadSizesFor(build)
  const legacy = envelopeVersion !== undefined && envelopeVersion < 7
  const r = new BinaryReader(raw)
  const batches: CommandBatch[] = []
  const commands: GameCommand[] = []
  let error: string | null = null
  if (start < 0) return { batches, commands, error: 'início do log de comandos não encontrado' }
  const untilEnd = ticks <= 0
  let o = start
  let syncCategories = 0
  let checksums: number[] = []
  let footerExtraBytes = 0
  try {
    for (let i = 1; untilEnd ? o < raw.length : i <= ticks; i++) {
      const { batch, end, footer } = readBatch(r, o, i, sizes, legacy)
      if (i === 1) syncCategories = footer.checksumCount
      for (let k = 0; k < syncCategories; k++) {
        checksums[(i - 1) * syncCategories + k] = footer.checksumCount === syncCategories ? r.u32(footer.checksumsAt + 4 * k) : 0
      }
      footerExtraBytes += footer.extra
      batches.push(batch)
      for (const c of batch.commands) commands.push(c)
      o = end
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
  }
  const sums = new Uint32Array((untilEnd ? batches.length : ticks) * syncCategories)
  sums.set(checksums.slice(0, sums.length))
  return { batches, commands, error, end: o, checksums: sums, syncCategories, footerExtraBytes }
}
