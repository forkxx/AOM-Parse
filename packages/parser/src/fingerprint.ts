import { DEFAULT_WEIGHT_PROFILE_ID, WEIGHT_PROFILES, type WeightGroupId, type WeightProfile } from './weightProfiles.js'
import { TICKS_PER_SECOND, type CommandLog, type GameCommand } from './commands.js'
import type { PlayerSetup } from './setup.js'
import { CALIBRATION } from './calibration.js'
import { constancyEvidence, constancyProfile, isCurrentConstancy, samePersonChance, withConstancy } from './constancy.js'

/**
 * "Impressão digital" de comportamento de um jogador, extraída dos comandos de um replay, e comparação entre
 * jogadores. É a base do Smurf Detector.
 *
 * Cada métrica tem um nível de confiança (veja docs/hotkeys.md):
 * - direto: o replay grava o evento (ex.: Ctrl+N, Shift no comando, tipo do comando);
 * - inferido: reconstruído a partir de padrões (ex.: "comandou o grupo 2", rajada de treino com Shift);
 * - cabeçalho: vem dos metadados da partida (deus escolhido).
 */

export type Level = 'direto' | 'inferido' | 'cabeçalho'

/** Categorias do "mix de comandos". changeControlGroup, resign e autoScout ficam de fora. */
export const MIX_CATEGORIES = [
  'mover/atacar/coletar',
  'treinar',
  'construir',
  'pesquisar',
  'ponto de encontro',
  'poder/habilidade',
  'desguarnecer',
  'fila automática',
  'pré-fila de tecnologia',
  'muralha',
  'mercado',
  'deletar',
  'outros',
] as const

const MIX_INDEX: Readonly<Record<number, number>> = {
  0: 0,
  2: 1,
  3: 2,
  1: 3,
  4: 4,
  12: 5,
  14: 6,
  66: 7,
  72: 8,
  69: 9,
  13: 10,
  7: 11,
}
const MIX_EXCLUDED = new Set([16, 35, 37])

/** Grupos de controle: teclas 1..9 e 0. Índice 0..8 = teclas 1..9, índice 9 = tecla 0. */
export const CONTROL_GROUP_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'] as const

/** Rótulos dos pares de comandos seguidos. */
export const BIGRAM_LABELS = MIX_CATEGORIES.flatMap((a) => MIX_CATEGORIES.map((b) => `${a} → ${b}`))

/** Rótulos de cgRoleKeys. */
export const ROLE_KEY_LABELS = [
  ...CONTROL_GROUP_KEYS.map((k) => `${k}: 1 entidade`),
  ...CONTROL_GROUP_KEYS.map((k) => `${k}: várias`),
]

/** Faixas de intervalo entre ações (segundos). A primeira é "mesmo tick". */
export const INTERVAL_BINS = ['mesmo tick', '≤0,25s', '≤0,5s', '≤1s', '≤2s', '≤4s', '≤8s', '>8s'] as const
const INTERVAL_LIMITS = [0, 0.25, 0.5, 1, 2, 4, 8, Infinity]

export const APM_CURVE_MINUTES = 15

/**
 * Versão do formato de `Features`. O coletor guarda as impressões digitais no banco (D1) com esta versão, e o site só
 * usa as guardadas na versão atual. Aumente sempre que mudar o significado ou o formato de algum campo de `Features`
 * (mudar só pesos ou limiares da comparação não precisa).
 */
export const FINGERPRINT_VERSION = 1

export interface Features {
  /** Ctrl+N: distribuição das teclas usadas para criar/alterar grupos. Direto. */
  cgAssignKeys: number[] | null
  /**
   * Ctrl+N por tecla e tamanho: índices 0..9 = grupo com 1 entidade (quase sempre uma construção ou herói),
   * 10..19 = grupo com várias (exército, aldeões). Direto.
   */
  cgRoleKeys: number[] | null
  /** Ctrl+N nos primeiros 5 minutos, por tecla: a rotina de abertura. Direto. null fora de trechos iniciais. */
  cgOpeningKeys: number[] | null
  /** Segundo do primeiro Ctrl+N. Direto. */
  cgFirstSec: number | null
  /** Ctrl+N por minuto. Direto. */
  cgAssignPerMin: number
  /** Comandos dados a unidades/construções que formam um grupo salvo, por tecla. Inferido. */
  cgUseKeys: number[] | null
  /** Fração dos comandos (mover/treinar/pesquisar) dados a um grupo salvo. Inferido. */
  cgCommandFrac: number | null
  mix: number[]
  /** Pares de comandos seguidos (categoria → categoria), em 13×13. Direto. */
  bigrams: number[] | null
  eapm: number
  /** eAPM por minuto (minutos 0..14), só o formato. */
  apmCurve: number[]
  intervals: number[]
  /** Fração das ordens de mover/atacar com Shift (enfileiradas). Direto. */
  shiftTask: number | null
  /** Fração das construções com Shift. Direto. */
  shiftBuild: number | null
  /** Fração das ordens de treino emitidas em rajada (mesmo tick e mesma construção). Inferido. */
  trainBurst: number | null
  autoqueuePerMin: number
  prequeuePerMin: number
  /** Média de log2(unidades) por ordem de mover/atacar. Direto. */
  unitsPerTask: number | null
  /** Fração das ordens dadas a uma unidade só. Direto. */
  singleUnitFrac: number | null
  /** Fração das ordens com clique no chão (vs. em uma entidade). Direto. */
  groundFrac: number | null
  /** Fração das ordens repetidas para a mesma seleção em até 2s ("spam de clique"). Inferido. */
  repeatFrac: number | null
  /** Pontos de encontro por construção. Direto. */
  rallyPerBuild: number | null
  /** Ações no primeiro minuto. Direto. */
  firstMinuteActions: number | null
  /** Segundo da primeira pesquisa (quase sempre o avanço de era). Direto, mas depende do deus. */
  firstResearchSec: number | null
  /**
   * Trocas de seleção por minuto. Só existe quando o jogador gravou o replay: o lote só traz a seleção de quem gravou
   * (`entryType & 128`). null para os outros jogadores. Direto.
   */
  povSelectPerMin?: number | null
  /**
   * Seleções que reproduzem um grupo salvo sem Ctrl+N no mesmo lote, por minuto: o "apertar a tecla do grupo", que o
   * replay não grava como comando. Só de quem gravou. Inferido.
   */
  povRecallPerMin?: number | null
  /** As mesmas seleções de grupo, por tecla. Só de quem gravou. Inferido. */
  povRecallKeys?: number[] | null
  /*
   * Medidas da versão 3 do parser (dez/2026). Opcionais: as impressões digitais guardadas antes delas não têm o campo,
   * e a comparação ignora o que falta de um dos lados.
   */
  /** eAPM no início (0 a 8 min), no meio (8 a 16) e no fim (16+) da partida. null sem 2 minutos naquela fase. Direto. */
  eapmEarly?: number | null
  eapmMid?: number | null
  eapmLate?: number | null
  /** Ordens de treino por clique de fila (rajada no mesmo tick e na mesma construção). Inferido. */
  trainPerBatch?: number | null
  /** Itens tirados da fila de produção por minuto. Direto. */
  cancelQueuePerMin?: number | null
  /** Fração dos Ctrl+N feitos numa tecla que já tinha sido usada antes (refazer o grupo). Direto. */
  cgRedoFrac?: number | null
  /** Segundo da primeira construção. Direto. */
  firstBuildSec?: number | null
  /** Segundo da passagem para a Era Clássica, Heroica e Mítica. Direto (pelo nome da tecnologia). */
  classicalSec?: number | null
  heroicSec?: number | null
  mythicSec?: number | null
  /** Por minuto: troca de postura, troca de formação, unidades deletadas e ordem de parar. Direto. */
  stancePerMin?: number | null
  formationPerMin?: number | null
  deletePerMin?: number | null
  stopPerMin?: number | null
  /** Só no perfil agregado: total de eventos por trás das distribuições (para dar menos peso a poucos eventos). */
  events?: { cgAssign?: number }
  /** Só no perfil agregado: perfil de constância da conta (veja constancy.ts). null sem partida aproveitável. */
  constancy?: number[] | null
}

/** Medidas que dependem do deus e são descontadas pela calibração (veja civAdjusted). */
export const CIV_ADJUSTED = [
  'eapm',
  'eapmEarly',
  'eapmMid',
  'eapmLate',
  'firstResearchSec',
  'firstBuildSec',
  'classicalSec',
  'heroicSec',
  'mythicSec',
  'firstMinuteActions',
] as const satisfies readonly (keyof Features)[]

export interface ReplayFingerprint {
  profileId: number | null
  name: string
  civId: number
  map: string
  /** Minutos de jogo do jogador (até o último comando dele). */
  minutes: number
  commandCount: number
  features: Features
  /** Conexão e configuração do jogador nesta partida (cabeçalho). */
  setup?: PlayerSetup
  /**
   * Quantos eventos há por trás das distribuições (as proporções sozinhas não dizem se foram 2 ou 80 Ctrl+N). Opcional:
   * as impressões digitais guardadas antes de dez/2026 não têm.
   */
  counts?: FingerprintCounts
  /** Contexto da partida: tamanho do time, ranqueada e hora de início (UTC). Opcional, como `counts`. */
  context?: FingerprintContext
  /**
   * A mesma impressão digital só dos primeiros EARLY_MINUTES minutos (sem a curva de APM). A abertura é a parte mais
   * pessoal da partida: a auditoria de 20/12/2026 mediu que ela separa melhor contas diferentes da mesma pessoa. Opcional:
   * as impressões guardadas antes não têm, e a comparação usa só a partida inteira.
   */
  early?: EarlyFingerprint
}

export interface EarlyFingerprint {
  minutes: number
  counts?: FingerprintCounts
  features: Features
}

/** Minutos do trecho inicial (EarlyFingerprint) e quanto ele pesa na nota (o resto é a partida inteira). */
export const EARLY_MINUTES = 10
export const EARLY_SHARE = 0.3

/**
 * Medidas que mudam com o modo (1x1 ou equipe): em equipe as eras saem em outro ritmo, e grupos e filas mudam junto.
 * Na auditoria de 20/12/2026, a passagem para a Clássica da mesma pessoa batia 0,55 no mesmo modo e 0,26 entre modos.
 * Quando as duas contas têm partidas no mesmo modo, a comparação usa as médias daquele modo (veja alignModes).
 */
export const MODE_SENSITIVE = ['classicalSec', 'heroicSec', 'firstResearchSec', 'autoqueuePerMin', 'cgAssignPerMin', 'shiftBuild'] as const satisfies readonly (keyof Features)[]

export type GameMode = 'solo' | 'team'
/** Por modo: partidas e a média ponderada de cada medida de MODE_SENSITIVE. */
export type ModeStats = Partial<Record<GameMode, { n: number; values: Partial<Record<(typeof MODE_SENSITIVE)[number], number | null>> }>>

export interface FingerprintCounts {
  /** Ctrl+N (base de cgAssignKeys, cgRoleKeys). */
  cgAssign: number
  /** Ordens dadas a grupos salvos (base de cgUseKeys). */
  cgUse: number
  /** Ações efetivas (base de mix, intervalos, bigramas). */
  actions: number
}

export interface FingerprintContext {
  /** Jogadores no time do jogador (1 = 1x1). */
  teamSize?: number
  /** Partida ranqueada (pelo leaderboard da World's Edge). */
  ranked?: boolean
  /** Hora de início em UTC (0..23). */
  hourUtc?: number
}

export interface ReplayContext {
  map: string
  players: { id: number; name: string; profileId: number | null; civId: number }[]
  /** Quem gravou o replay. Só dele há seleção gravada; sem isso as métricas de seleção ficam null. */
  recorderPlayer?: number | null
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : null)
const normalize = (xs: number[]) => {
  const s = sum(xs)
  return s > 0 ? xs.map((x) => x / s) : null
}
const ratio = (a: number, b: number) => (b > 0 ? a / b : null)

function i32(bytes: Uint8Array, at: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getInt32(at, true)
}

/** Tecla (índice em CONTROL_GROUP_KEYS) de um comando changeControlGroup, ou -1. */
function groupKeyIndex(cmd: GameCommand): number {
  const n = i32(cmd.payload, 9)
  if (n >= 1 && n <= 9) return n - 1
  if (n === 0 || n === 10) return 9
  return -1
}

const sameSet = (a: number[], b: number[]) => {
  if (a.length !== b.length) return false
  const s = new Set(a)
  return b.every((x) => s.has(x))
}

export interface TickWindow {
  from: number
  to: number
}

/**
 * Extrai a impressão digital de um jogador (id 1..12) a partir dos comandos do replay. `window` limita as estatísticas
 * a um trecho da partida (em ticks); os grupos de controle continuam sendo acompanhados desde o início.
 */
export function fingerprintPlayer(
  ctx: ReplayContext,
  log: CommandLog,
  playerId: number,
  window?: TickWindow,
): ReplayFingerprint | null {
  const player = ctx.players.find((p) => p.id === playerId)
  if (!player) return null
  const cmds = log.commands.filter((c) => c.player === playerId)
  if (cmds.length === 0) return null
  const inWindow = (c: { tick: number }) => !window || (c.tick >= window.from && c.tick < window.to)

  const lastTick = cmds[cmds.length - 1]!.tick
  const startTick = window ? window.from : 0
  const endTick = window ? Math.min(window.to, lastTick) : lastTick
  const minutes = Math.max(1, (endTick - startTick) / TICKS_PER_SECOND / 60)
  const actions = cmds.filter((c) => inWindow(c) && c.eapm && !MIX_EXCLUDED.has(c.type))

  // Grupos de controle: um "Ctrl+N" = todos os eventos do mesmo grupo no mesmo tick.
  const groups = new Map<number, Set<number>>()
  const assignKeys = new Array(10).fill(0)
  const useKeys = new Array(10).fill(0)
  let assignEvents = 0
  let lastAssign = ''
  const assignSizes: { key: number; size: number }[] = []
  const openingKeys = new Array(10).fill(0)
  let firstAssign: number | null = null
  const OPENING_TICKS = 5 * 60 * TICKS_PER_SECOND
  let groupable = 0
  let viaGroup = 0

  // Ritmo e hábitos.
  const mix = new Array(MIX_CATEGORIES.length).fill(0)
  const bigrams = new Array(MIX_CATEGORIES.length ** 2).fill(0)
  let prevCat = -1
  const curve = new Array(APM_CURVE_MINUTES).fill(0)
  const intervals = new Array(INTERVAL_BINS.length).fill(0)
  let prevTick = -1
  let tasks = 0
  let shiftTasks = 0
  let ground = 0
  let single = 0
  const unitLogs: number[] = []
  let repeats = 0
  let prevTask: GameCommand | null = null
  let builds = 0
  let shiftBuilds = 0
  let rallies = 0
  let trains = 0
  let burstTrains = 0
  let autoqueues = 0
  let prequeues = 0
  let firstMinute = 0
  let firstResearch: number | null = null
  let firstBuild: number | null = null
  // eAPM por fase: ações e minutos em cada fase (0-8, 8-16, 16+).
  const PHASE_MIN = [0, 8, 16]
  const phaseActions = [0, 0, 0]
  let trainBatches = 0
  let cancels = 0
  let stances = 0
  let formations = 0
  let deletes = 0
  let stops = 0
  const usedKeys = new Set<number>()
  let redoEvents = 0

  for (let i = 0; i < cmds.length; i++) {
    const c = cmds[i]!
    if (c.type === 37) {
      const key = groupKeyIndex(c)
      if (key < 0) continue
      const set = groups.get(key) ?? new Set<number>()
      const add = c.payload[8] === 1
      for (const u of c.units) add ? set.add(u) : set.delete(u)
      groups.set(key, set)
      const id = `${c.tick}:${key}`
      if (add && id !== lastAssign && inWindow(c)) {
        assignEvents++
        assignKeys[key]++
        lastAssign = id
        assignSizes.push({ key, size: 0 })
        if (usedKeys.has(key)) redoEvents++
        usedKeys.add(key)
        if (c.tick < OPENING_TICKS) openingKeys[key]++
        if (firstAssign === null) firstAssign = c.tick / TICKS_PER_SECOND
      }
      if (add && id === lastAssign) assignSizes[assignSizes.length - 1]!.size += c.units.length
      continue
    }
    if (MIX_EXCLUDED.has(c.type) || !inWindow(c)) continue

    const cat = MIX_INDEX[c.type] ?? MIX_CATEGORIES.length - 1
    mix[cat]++
    if (prevCat >= 0) bigrams[prevCat * MIX_CATEGORIES.length + cat]++
    prevCat = cat

    if (c.eapm) {
      const minute = Math.floor((c.tick - startTick) / TICKS_PER_SECOND / 60)
      if (minute < APM_CURVE_MINUTES) curve[minute]++
      const absMin = c.tick / TICKS_PER_SECOND / 60
      phaseActions[absMin >= 16 ? 2 : absMin >= 8 ? 1 : 0]!++
      if (c.tick < 60 * TICKS_PER_SECOND) firstMinute++
      if (prevTick >= 0) {
        const dt = (c.tick - prevTick) / TICKS_PER_SECOND
        intervals[INTERVAL_LIMITS.findIndex((lim, j) => (j === 0 ? dt === 0 : dt <= lim + 1e-9))]++
      }
      prevTick = c.tick
    }

    // Comando dado a um grupo salvo (inferido): mesmas unidades de algum grupo, ou a construção de um grupo.
    if ((c.type === 0 || c.type === 1 || c.type === 2) && c.units.length > 0) {
      groupable++
      // Unidades mortas continuam no grupo salvo, então a comparação exata falharia com o tempo. Usa a maior
      // sobreposição (Jaccard) acima de 0,6.
      let bestKey = -1
      let best = 0.6
      for (const [key, set] of groups) {
        if (set.size === 0) continue
        let inter = 0
        for (const u of c.units) if (set.has(u)) inter++
        const jac = inter / (set.size + c.units.length - inter)
        if (jac >= best) {
          best = jac
          bestKey = key
        }
      }
      if (bestKey >= 0) {
        viaGroup++
        useKeys[bestKey]++
      }
    }

    switch (c.type) {
      case 0: {
        tasks++
        if (c.pre[0]! & 2) shiftTasks++
        if (c.pre[0]! & 1) ground++
        if (c.units.length === 1) single++
        if (c.units.length > 0) unitLogs.push(Math.log2(c.units.length))
        if (prevTask && c.tick - prevTask.tick <= 2 * TICKS_PER_SECOND && sameSet(c.units, prevTask.units)) repeats++
        prevTask = c
        break
      }
      case 1:
        if (firstResearch === null) firstResearch = c.tick / TICKS_PER_SECOND
        break
      case 2: {
        trains++
        const prev = cmds[i - 1]
        const next = cmds[i + 1]
        const burst = (o?: GameCommand) => o && o.type === 2 && o.tick === c.tick && sameSet(o.units, c.units)
        if (burst(prev) || burst(next)) burstTrains++
        if (!burst(prev)) trainBatches++
        break
      }
      case 3:
        if (firstBuild === null) firstBuild = c.tick / TICKS_PER_SECOND
        builds++
        if (c.pre[0]! & 2) shiftBuilds++
        break
      case 4:
        rallies++
        break
      case 66:
        autoqueues++
        break
      case 72:
        prequeues++
        break
      case 45:
        cancels++
        break
      case 25:
        stances++
        break
      case 48:
        formations++
        break
      case 7:
        deletes++
        break
      case 9:
        stops++
        break
    }
  }

  // Minutos de cada fase dentro do trecho analisado.
  const fromMin = startTick / TICKS_PER_SECOND / 60
  const toMin = endTick / TICKS_PER_SECOND / 60
  const phaseRate = (i: number) => {
    const lo = Math.max(fromMin, PHASE_MIN[i]!)
    const hi = Math.min(toMin, PHASE_MIN[i + 1] ?? Infinity)
    return hi - lo >= 2 ? phaseActions[i]! / (hi - lo) : null
  }
  const pov = ctx.recorderPlayer === playerId ? povSelection(log, playerId, minutes, inWindow) : null
  const curveMinutes = Math.min(APM_CURVE_MINUTES, Math.ceil(minutes))
  return {
    profileId: player.profileId,
    name: player.name,
    civId: player.civId,
    map: ctx.map,
    minutes,
    commandCount: actions.length,
    counts: { cgAssign: assignEvents, cgUse: sum(useKeys), actions: actions.length },
    features: {
      cgAssignKeys: normalize(assignKeys),
      cgRoleKeys: normalize(
        assignSizes.reduce((acc, e) => {
          acc[e.key + (e.size > 1 ? 10 : 0)]++
          return acc
        }, new Array(20).fill(0)),
      ),
      cgOpeningKeys: startTick === 0 ? normalize(openingKeys) : null,
      cgFirstSec: startTick === 0 ? firstAssign : null,
      cgAssignPerMin: assignEvents / minutes,
      cgUseKeys: normalize(useKeys),
      cgCommandFrac: ratio(viaGroup, groupable),
      mix: normalize(mix) ?? mix,
      bigrams: normalize(bigrams),
      eapm: actions.length / minutes,
      apmCurve: curve.slice(0, curveMinutes),
      intervals: normalize(intervals) ?? intervals,
      shiftTask: ratio(shiftTasks, tasks),
      shiftBuild: ratio(shiftBuilds, builds),
      trainBurst: ratio(burstTrains, trains),
      autoqueuePerMin: autoqueues / minutes,
      prequeuePerMin: prequeues / minutes,
      unitsPerTask: mean(unitLogs),
      singleUnitFrac: ratio(single, tasks),
      groundFrac: ratio(ground, tasks),
      repeatFrac: ratio(repeats, tasks),
      rallyPerBuild: ratio(rallies, builds),
      // A abertura só faz sentido quando o trecho começa no início da partida.
      firstMinuteActions: startTick === 0 ? firstMinute : null,
      firstResearchSec: startTick === 0 ? firstResearch : null,
      povSelectPerMin: pov?.selectPerMin ?? null,
      povRecallPerMin: pov?.recallPerMin ?? null,
      povRecallKeys: pov?.recallKeys ?? null,
      eapmEarly: phaseRate(0),
      eapmMid: phaseRate(1),
      eapmLate: phaseRate(2),
      trainPerBatch: ratio(trains, trainBatches),
      cancelQueuePerMin: cancels / minutes,
      cgRedoFrac: ratio(redoEvents, assignEvents),
      firstBuildSec: startTick === 0 ? firstBuild : null,
      stancePerMin: stances / minutes,
      formationPerMin: formations / minutes,
      deletePerMin: deletes / minutes,
      stopPerMin: stops / minutes,
    },
  }
}

/**
 * Métricas de seleção de quem gravou o replay. O lote com `entryType & 128` traz a seleção atual, e só a do dono do
 * replay (~97% dos ids são unidades dele; o resto é inimigo ou natureza clicado para inspecionar). Uma seleção que é
 * subconjunto de um grupo salvo (com pelo menos 60% dele) num lote sem Ctrl+N conta como "chamou o grupo".
 */
function povSelection(log: CommandLog, playerId: number, minutes: number, inWindow: (c: { tick: number }) => boolean) {
  const groups = new Map<number, Set<number>>()
  const recallKeys = new Array(10).fill(0)
  let selections = 0
  let recalls = 0
  let prev = ''
  for (const b of log.batches) {
    let assigned = false
    for (const c of b.commands) {
      if (c.type !== 37 || c.player !== playerId) continue
      const key = groupKeyIndex(c)
      if (key < 0) continue
      assigned = true
      const set = groups.get(key) ?? new Set<number>()
      for (const u of c.units) c.payload[8] === 1 ? set.add(u) : set.delete(u)
      groups.set(key, set)
    }
    if (!b.selection || b.selection.length === 0 || !inWindow(b)) continue
    const id = b.selection.join(',')
    if (id === prev) continue
    prev = id
    selections++
    if (assigned) continue
    for (const [key, set] of groups) {
      if (set.size === 0 || b.selection.length / set.size < 0.6) continue
      if (b.selection.every((u) => set.has(u))) {
        recalls++
        recallKeys[key]++
        break
      }
    }
  }
  return { selectPerMin: selections / minutes, recallPerMin: recalls / minutes, recallKeys: normalize(recallKeys) }
}

// ---------------------------------------------------------------------------------------------------------------
// Perfis (vários replays do mesmo jogador)
// ---------------------------------------------------------------------------------------------------------------

export interface ProfileFingerprint {
  key: string
  profileId: number | null
  name: string
  replays: ReplayFingerprint[]
  /** Contagem de partidas por deus (civId). */
  civs: Map<number, number>
  features: Features
  /** Perfil só dos primeiros minutos (dos replays que têm EarlyFingerprint), ou null. */
  early?: ProfileFingerprint | null
  /** Medidas sensíveis ao modo, separadas por 1x1 e equipe (dos replays com context.teamSize). */
  modes?: ModeStats | null
}

/**
 * Peso de cada replay no perfil: partidas longas mostram mais hábitos, mas cada uma vale no máximo 20 minutos para
 * não dominar as outras; partidas de menos de 3 minutos (desistência cedo, queda) valem pouco.
 */
export function replayWeight(minutes: number): number {
  return minutes < 3 ? 0.2 : Math.min(minutes, 20)
}

function avgDist(xs: (number[] | null)[], ws: number[]): number[] | null {
  let total = 0
  let len = 0
  xs.forEach((x, i) => {
    if (!x) return
    total += ws[i]!
    len = Math.max(len, x.length)
  })
  if (!total) return null
  const out = new Array(len).fill(0)
  xs.forEach((x, i) => x?.forEach((v, j) => (out[j] += (v * ws[i]!) / total)))
  return out
}

function avgCurve(xs: number[][]): number[] {
  const len = Math.max(0, ...xs.map((x) => x.length))
  const out: number[] = []
  for (let i = 0; i < len; i++) {
    const vals = xs.filter((x) => i < x.length).map((x) => x[i]!)
    out.push(mean(vals) ?? 0)
  }
  return out
}

function avgScalar(xs: (number | null)[], ws: number[]): number | null {
  let total = 0
  let sum = 0
  xs.forEach((x, i) => {
    if (x === null) return
    total += ws[i]!
    sum += x * ws[i]!
  })
  return total ? sum / total : null
}

/** Campos escalares opcionais da versão 3 (média ponderada, como os outros). */
const V3_SCALARS = [
  'eapmEarly',
  'eapmMid',
  'eapmLate',
  'trainPerBatch',
  'cancelQueuePerMin',
  'cgRedoFrac',
  'firstBuildSec',
  'classicalSec',
  'heroicSec',
  'mythicSec',
  'stancePerMin',
  'formationPerMin',
  'deletePerMin',
  'stopPerMin',
] as const satisfies readonly (keyof Features)[]

/** Ctrl+N de um replay: a contagem guardada ou, nas impressões antigas, Ctrl+N por minuto × minutos. */
const assignCount = (r: ReplayFingerprint) => r.counts?.cgAssign ?? Math.round(r.features.cgAssignPerMin * Math.max(1, r.minutes))
const useCount = (r: ReplayFingerprint) => r.counts?.cgUse ?? null

/**
 * Peso de cada replay numa distribuição de eventos: o número de eventos, limitado a 4x a média dos outros replays para
 * uma partida longa não engolir o perfil. Sem contagem em algum replay, volta ao peso por minutos.
 */
function eventWeights(replays: ReplayFingerprint[], count: (r: ReplayFingerprint) => number | null, fallback: number[]): number[] {
  const counts = replays.map(count)
  if (counts.some((c) => c === null)) return fallback
  const cs = counts as number[]
  const avg = sum(cs) / Math.max(1, cs.filter((c) => c > 0).length)
  return cs.map((c) => Math.min(c, 4 * avg))
}

/**
 * Desconta o efeito do deus (CALIBRATION.civFactors): eAPM, eras e primeiras ações mudam com o deus escolhido. Cada
 * valor é multiplicado pela razão "mediana da base ÷ mediana do deus", calculada pela calibração semanal. Sem
 * calibração para o deus, o valor fica como está.
 */
function civAdjusted(r: ReplayFingerprint): Features {
  const factors = CALIBRATION.civFactors?.[r.civId]
  if (!factors) return r.features
  const out: Features = { ...r.features }
  for (const k of CIV_ADJUSTED) {
    const v = out[k]
    const m = factors[k]
    if (typeof v === 'number' && typeof m === 'number') (out as unknown as Record<string, number>)[k] = v * m
  }
  return out
}

const gameMode = (r: ReplayFingerprint): GameMode | null => {
  const t = r.context?.teamSize
  return t == null || t < 1 ? null : t === 1 ? 'solo' : 'team'
}

function modeStats(replays: ReplayFingerprint[], f: Features[], ws: number[]): ModeStats | null {
  const out: ModeStats = {}
  for (const m of ['solo', 'team'] as const) {
    const idx = replays.map((r, i) => (gameMode(r) === m ? i : -1)).filter((i) => i >= 0)
    if (!idx.length) continue
    const values: Partial<Record<(typeof MODE_SENSITIVE)[number], number | null>> = {}
    for (const k of MODE_SENSITIVE)
      values[k] = avgScalar(
        idx.map((i) => (f[i]![k] as number | null | undefined) ?? null),
        idx.map((i) => ws[i]!),
      )
    out[m] = { n: idx.length, values }
  }
  return out.solo || out.team ? out : null
}

function earlyProfile(key: string, replays: ReplayFingerprint[]): ProfileFingerprint | null {
  const list: ReplayFingerprint[] = []
  for (const r of replays)
    if (r.early) list.push({ ...r, minutes: Math.max(3, r.early.minutes), counts: r.early.counts, features: r.early.features, early: undefined })
  return list.length ? aggregateFingerprints(`${key}#inicio`, list) : null
}

export function aggregateFingerprints(key: string, replays: ReplayFingerprint[]): ProfileFingerprint {
  const f = replays.map(civAdjusted)
  const ws = replays.map((r) => replayWeight(r.minutes))
  const wAssign = eventWeights(replays, assignCount, ws)
  const wUse = eventWeights(replays, useCount, ws)
  const civs = new Map<number, number>()
  for (const r of replays) civs.set(r.civId, (civs.get(r.civId) ?? 0) + 1)
  const last = replays[replays.length - 1]
  return {
    key,
    profileId: last?.profileId ?? null,
    name: last?.name ?? key,
    replays,
    civs,
    features: {
      cgAssignKeys: avgDist(f.map((x) => x.cgAssignKeys), wAssign),
      cgRoleKeys: avgDist(f.map((x) => x.cgRoleKeys), wAssign),
      cgOpeningKeys: avgDist(f.map((x) => x.cgOpeningKeys), wAssign),
      cgFirstSec: avgScalar(f.map((x) => x.cgFirstSec), ws),
      cgAssignPerMin: avgScalar(f.map((x) => x.cgAssignPerMin), ws) ?? 0,
      cgUseKeys: avgDist(f.map((x) => x.cgUseKeys), wUse),
      cgCommandFrac: avgScalar(f.map((x) => x.cgCommandFrac), ws),
      mix: avgDist(f.map((x) => x.mix), ws) ?? [],
      bigrams: avgDist(f.map((x) => x.bigrams), ws),
      eapm: avgScalar(f.map((x) => x.eapm), ws) ?? 0,
      apmCurve: avgCurve(f.map((x) => x.apmCurve)),
      intervals: avgDist(f.map((x) => x.intervals), ws) ?? [],
      shiftTask: avgScalar(f.map((x) => x.shiftTask), ws),
      shiftBuild: avgScalar(f.map((x) => x.shiftBuild), ws),
      trainBurst: avgScalar(f.map((x) => x.trainBurst), ws),
      autoqueuePerMin: avgScalar(f.map((x) => x.autoqueuePerMin), ws) ?? 0,
      prequeuePerMin: avgScalar(f.map((x) => x.prequeuePerMin), ws) ?? 0,
      unitsPerTask: avgScalar(f.map((x) => x.unitsPerTask), ws),
      singleUnitFrac: avgScalar(f.map((x) => x.singleUnitFrac), ws),
      groundFrac: avgScalar(f.map((x) => x.groundFrac), ws),
      repeatFrac: avgScalar(f.map((x) => x.repeatFrac), ws),
      rallyPerBuild: avgScalar(f.map((x) => x.rallyPerBuild), ws),
      firstMinuteActions: avgScalar(f.map((x) => x.firstMinuteActions), ws),
      firstResearchSec: avgScalar(f.map((x) => x.firstResearchSec), ws),
      povSelectPerMin: avgScalar(f.map((x) => x.povSelectPerMin ?? null), ws),
      povRecallPerMin: avgScalar(f.map((x) => x.povRecallPerMin ?? null), ws),
      povRecallKeys: avgDist(f.map((x) => x.povRecallKeys ?? null), ws),
      ...Object.fromEntries(V3_SCALARS.map((k) => [k, avgScalar(f.map((x) => x[k] ?? null), ws)])),
      events: { cgAssign: sum(replays.map(assignCount)) },
      constancy: constancyProfile(replays),
    },
    early: earlyProfile(key, replays),
    modes: modeStats(replays, f, ws),
  }
}

/** Agrupa impressões digitais de replays por perfil (profileId; sem id, pelo nome). */
export function groupByProfile(replays: ReplayFingerprint[]): ProfileFingerprint[] {
  const by = new Map<string, ReplayFingerprint[]>()
  for (const r of replays) {
    const key = r.profileId != null ? String(r.profileId) : `nome:${r.name}`
    by.set(key, [...(by.get(key) ?? []), r])
  }
  return [...by].map(([key, rs]) => aggregateFingerprints(key, rs))
}

// ---------------------------------------------------------------------------------------------------------------
// Similaridade
// ---------------------------------------------------------------------------------------------------------------

/** 1 - distância de Jensen-Shannon (base 2, raiz quadrada): 1 = distribuições iguais, 0 = sem nada em comum. */
export function distSimilarity(p: number[], q: number[]): number {
  const len = Math.max(p.length, q.length)
  let js = 0
  for (let i = 0; i < len; i++) {
    const a = p[i] ?? 0
    const b = q[i] ?? 0
    const m = (a + b) / 2
    if (a > 0) js += 0.5 * a * Math.log2(a / m)
    if (b > 0) js += 0.5 * b * Math.log2(b / m)
  }
  return 1 - Math.sqrt(Math.max(0, Math.min(1, js)))
}

/** Cosseno entre dois vetores (usado para as teclas de grupo, como no identificador de hotkeys do SC2). */
export function cosineSimilarity(p: number[], q: number[]): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    const a = p[i] ?? 0
    const b = q[i] ?? 0
    dot += a * b
    na += a * a
    nb += b * b
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

/**
 * Parte de cada tecla (1..9, 0) nos Ctrl+N das 3.598 contas do banco (docs/parametros-entre-contas.md, 21/12/2026).
 * Coincidir em Ctrl+1 e Ctrl+2, que quase todo mundo usa, diz pouco; coincidir em Ctrl+7 ou Ctrl+9 diz muito. A tabela
 * anterior, de 92 contas da bancada, dava até 5% às teclas 6 a 0; no banco cada uma fica perto de 1% (ciclo 16).
 */
export const CONTROL_GROUP_KEY_SHARE = [0.544, 0.206, 0.109, 0.055, 0.037, 0.012, 0.011, 0.008, 0.008, 0.011] as const
/** Peso de cada tecla pela raridade (−log da parte, com piso de 0,005). */
const KEY_RARITY = CONTROL_GROUP_KEY_SHARE.map((x) => -Math.log(x + 0.005))

/**
 * Cosseno com cada tecla pesada pela raridade (KEY_RARITY). Na bancada (ciclos 14 e 16 de docs/perfis-de-pesos.md), os pares
 * de pessoas diferentes com 60% ou mais caíram de 80 para 52, sem mexer na posição dos pares reais.
 */
export function rarityCosineSimilarity(p: number[], q: number[]): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    const w = KEY_RARITY[i] ?? 1
    const a = (p[i] ?? 0) * w
    const b = (q[i] ?? 0) * w
    dot += a * b
    na += a * a
    nb += b * b
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

/** Similaridade do formato de duas curvas, só nos minutos que as duas têm. */
function curveSimilarity(a: number[], b: number[]): number | null {
  const len = Math.min(a.length, b.length)
  if (len < 3) return null
  const pa = normalize(a.slice(0, len))
  const pb = normalize(b.slice(0, len))
  return pa && pb ? distSimilarity(pa, pb) : null
}

const scalarSimilarity = (a: number, b: number, scale: number) => Math.exp(-Math.abs(a - b) / scale)

export interface ComponentResult {
  label: string
  /** Peso dentro do grupo. 0 = só informativo, não entra na nota. */
  weight: number
  a: string
  b: string
  /** 0..1, ou null quando um dos lados não tem dado. */
  similarity: number | null
}

export interface GroupResult {
  id: string
  label: string
  level: Level
  weight: number
  description: string
  similarity: number | null
  components: ComponentResult[]
}

export interface Comparison {
  /**
   * Nota final, 0..1. No perfil Padrão, a média dos blocos (baseScore) somada à evidência de constância; nos outros, só a
   * média dos blocos.
   */
  score: number
  /**
   * Média ponderada das similaridades dos grupos na partida inteira, misturada com EARLY_SHARE da nota dos primeiros
   * minutos quando os dois perfis têm esse trecho.
   */
  baseScore: number
  /** Evidência de constância (log da razão, constancy.ts), ou null quando não entrou na nota. */
  constancy: number | null
  /** Chance de ser a mesma pessoa (samePersonChance), só quando a nota tem constância e não é média de perfis. */
  chance: number | null
  /** Nota só da partida inteira (a média ponderada de `groups`). */
  fullScore: number
  /** Nota só dos primeiros EARLY_MINUTES minutos, ou null quando algum perfil não tem esse trecho. */
  earlyScore: number | null
  groups: GroupResult[]
  /** Perfil Combinado: a nota de cada perfil que entrou na média (os grupos e as notas acima são os do Padrão). */
  parts?: { id: string; label: string; score: number }[]
}

/** Junta a nota da partida inteira com a dos primeiros minutos (EARLY_SHARE), quando existe. */
export const mixEarly = (full: number, early: number | null, share = EARLY_SHARE) => (early === null ? full : (1 - share) * full + share * early)

/**
 * Troca as medidas de MODE_SENSITIVE pelas do modo (1x1 ou equipe) em comum com mais partidas dos dois lados. Sem modo
 * em comum, ou sem informação de modo em algum lado, ficam as médias da conta inteira: tirar as medidas nesse caso subiu
 * os pares de pessoas diferentes de modos diferentes e tirou a Cafeína do 1º lugar na bancada de 20/12/2026.
 */
export function alignModes(a: ProfileFingerprint, b: ProfileFingerprint): [Features, Features] {
  const ma = a.modes
  const mb = b.modes
  if (!ma || !mb) return [a.features, b.features]
  let best: GameMode | null = null
  let bn = 0
  for (const m of ['solo', 'team'] as const) {
    const n = Math.min(ma[m]?.n ?? 0, mb[m]?.n ?? 0)
    if (n > bn) ((bn = n), (best = m))
  }
  if (!best) return [a.features, b.features]
  const fa = { ...a.features } as unknown as Record<string, number | null>
  const fb = { ...b.features } as unknown as Record<string, number | null>
  for (const k of MODE_SENSITIVE) {
    fa[k] = best ? (ma[best]!.values[k] ?? null) : null
    fb[k] = best ? (mb[best]!.values[k] ?? null) : null
  }
  return [fa as unknown as Features, fb as unknown as Features]
}

const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`)
const num = (x: number | null, digits = 1) => (x === null ? '—' : x.toFixed(digits).replace('.', ','))

function topKeys(dist: number[] | null, labels: readonly string[], n = 3): string {
  if (!dist) return 'nenhum'
  return dist
    .map((v, i) => ({ v, label: labels[i]! }))
    .filter((x) => x.v > 0.02)
    .sort((x, y) => y.v - x.v)
    .slice(0, n)
    .map((x) => `${x.label} (${Math.round(x.v * 100)}%)`)
    .join(', ') || 'nenhum'
}

type Spec = {
  label: string
  weight?: number
  /** Parecença 0..1, ou null sem dado. É o que entra na nota (scoreProfiles usa só isto). */
  sim: (a: Features, b: Features) => number | null
  /** Textos de exibição dos dois lados (só no relatório: custa caro no cálculo de todos os pares). */
  show: (a: Features, b: Features) => { a: string; b: string }
  /**
   * Eventos por trás da medida em cada lado. Com poucos eventos o peso da medida cai (n ÷ (n + RELIABILITY_EVENTS)),
   * para 3 ou 4 Ctrl+N não decidirem a nota como se fossem um padrão firme.
   */
  events?: (f: Features) => number | undefined
}

/** Eventos com que uma medida chega à metade do peso (veja Spec.events). */
export const RELIABILITY_EVENTS = 3

function specWeight(s: Spec, a: Features, b: Features, w = s.weight ?? 1): number {
  if (!s.events || !w) return w
  const na = s.events(a)
  const nb = s.events(b)
  // Um lado sem evento nenhum e o outro com eventos é uma diferença real (ex.: só um usa grupos): peso cheio.
  if (na === undefined || nb === undefined || na === 0 || nb === 0) return w
  const n = Math.min(na, nb)
  return (w * n) / (n + RELIABILITY_EVENTS)
}

/** Mostra a métrica, mas com outro peso (0 = não entra na nota). */
const weighted = (weight: number, spec: Spec): Spec => ({ ...spec, weight })

/**
 * Estica a parecença de uma medida: `lo` vira 0 e `hi` vira 1. Para distribuições em que todo mundo se parece (quase todos
 * os comandos são de mover), duas pessoas quaisquer já davam de 67% a 76%, e a diferença que importa ficava espremida no topo.
 */
const stretched = (lo: number, hi: number, spec: Spec): Spec => ({
  ...spec,
  sim: (a, b) => {
    const s = spec.sim(a, b)
    return s === null ? null : Math.max(0, Math.min(1, (s - lo) / (hi - lo)))
  },
})

function dist(
  label: string,
  get: (f: Features) => number[] | null,
  labels: readonly string[],
  missingIsDifferent = true,
  metric: (p: number[], q: number[]) => number = distSimilarity,
  events?: (f: Features) => number | undefined,
): Spec {
  return {
    label,
    events,
    sim: (a, b) => {
      const da = get(a)
      const db = get(b)
      // Um lado sem dado nenhum (ex.: nunca usa grupos) e o outro com dado é uma diferença real, não ausência de
      // informação. Os dois sem dado não dizem nada.
      return da && db ? metric(da, db) : (da || db) && missingIsDifferent ? 0 : null
    },
    show: (a, b) => ({ a: topKeys(get(a), labels), b: topKeys(get(b), labels) }),
  }
}

function scalar(
  label: string,
  get: (f: Features) => number | null,
  scale: number,
  fmt: (x: number | null) => string,
  transform: (x: number) => number = (x) => x,
): Spec {
  return {
    label,
    sim: (a, b) => {
      const va = get(a)
      const vb = get(b)
      return va === null || vb === null ? null : scalarSimilarity(transform(va), transform(vb), scale)
    },
    show: (a, b) => ({ a: fmt(get(a)), b: fmt(get(b)) }),
  }
}

interface GroupSpec {
  id: string
  label: string
  level: Level
  weight: number
  description: string
  specs: Spec[]
}

const log1p = (x: number) => Math.log(1 + x)

export const GROUP_SPECS: GroupSpec[] = [
  {
    id: 'grupos',
    label: 'Grupos de controle',
    level: 'direto',
    weight: 3,
    description:
      'Quais teclas o jogador usa para criar grupos (Ctrl+N), o que vai em cada uma, a rotina dos primeiros minutos e a frequência. O replay grava cada Ctrl+N, então isto é medido de verdade. Na pesquisa, é o sinal que mais identifica um jogador.',
    specs: [
      dist('Teclas usadas no Ctrl+N', (f) => f.cgAssignKeys, CONTROL_GROUP_KEYS, true, rarityCosineSimilarity, (f) => f.events?.cgAssign),
      dist('Tecla × o que vai no grupo', (f) => f.cgRoleKeys, ROLE_KEY_LABELS, true, cosineSimilarity, (f) => f.events?.cgAssign),
      weighted(0.5, dist('Ctrl+N nos primeiros 5 min', (f) => f.cgOpeningKeys, CONTROL_GROUP_KEYS, false, rarityCosineSimilarity, (f) => f.events?.cgAssign)),
      // Peso cheio desde 20/12/2026: com 83 replays e o par SoniC/Excalibur, a outra metade da conta foi de 81% para 86%
      // em 1º e os pares falsos com 60% ou mais de 93 para 80 (docs/perfis-de-pesos.md, ciclo 12).
      scalar('Primeiro Ctrl+N (s)', (f) => f.cgFirstSec, 0.5, (x) => num(x, 0), log1p),
      scalar('Ctrl+N por minuto', (f) => f.cgAssignPerMin, 0.5, (x) => num(x), log1p),
      // Calibração com 27 replays (dez/2026): AUC 0,69.
      scalar('Refaz o grupo na mesma tecla', (f) => f.cgRedoFrac ?? null, 0.1, pct),
    ],
  },
  {
    id: 'uso-grupos',
    label: 'Uso dos grupos',
    level: 'inferido',
    // Repete em boa parte o que os grupos de controle já dizem: peso 2 → 1 (auditoria de 24/12/2026).
    weight: 1,
    description:
      'Ordens dadas às unidades ou construções de um grupo salvo (pelo menos 60% em comum), como se o jogador tivesse apertado a tecla do grupo antes. A tecla em si não fica no replay; é deduzida.',
    specs: [
      dist('Grupo que recebe as ordens', (f) => f.cgUseKeys, CONTROL_GROUP_KEYS, true, rarityCosineSimilarity),
      scalar('Ordens dadas via grupo', (f) => f.cgCommandFrac, 0.15, pct),
    ],
  },
  {
    id: 'mix',
    label: 'Mix de comandos',
    level: 'direto',
    // Era peso 1, porque quase todo mundo tem um mix parecido. Com 634 contas do banco, porém, as sequências de comandos
    // foram a 2ª medida que mais reconhece a mesma conta (AUC 0,94); faltava esticar a escala (auditoria de 24/12/2026).
    weight: 4,
    description: 'Proporção de cada tipo de comando (mover, treinar, construir, pesquisar, ponto de encontro, poderes...).',
    specs: [
      stretched(0.7, 0.95, dist('Tipos de comando mais usados', (f) => f.mix, MIX_CATEGORIES)),
      weighted(2, stretched(0.6, 0.9, dist('Sequências de dois comandos', (f) => f.bigrams, BIGRAM_LABELS))),
    ],
  },
  {
    id: 'ritmo',
    label: 'Ritmo (APM)',
    level: 'direto',
    weight: 3,
    description:
      'Ações efetivas por minuto (eAPM, sem contar eventos automáticos), no geral e em cada fase da partida (início, meio e fim), o formato da curva de APM e o intervalo típico entre uma ação e outra.',
    specs: [
      scalar('eAPM médio', (f) => f.eapm, 0.25, (x) => num(x, 0), Math.log),
      // eAPM por fase (calibração de 27 replays: AUC 0,72 no início, 0,68 no meio, 0,64 no fim).
      scalar('eAPM no início (0 a 8 min)', (f) => f.eapmEarly ?? null, 0.25, (x) => num(x, 0), Math.log),
      scalar('eAPM no meio (8 a 16 min)', (f) => f.eapmMid ?? null, 0.25, (x) => num(x, 0), Math.log),
      weighted(0.5, scalar('eAPM no fim (16 min ou mais)', (f) => f.eapmLate ?? null, 0.25, (x) => num(x, 0), Math.log)),
      {
        label: 'Formato da curva de APM',
        // Depende do andamento de cada partida (lutas, avanço de era). Ficou no acaso nas duas calibrações (AUC 0,52
        // com 3 replays e 0,50 com 21): só informativo.
        weight: 0,
        sim: (a, b) => curveSimilarity(a.apmCurve, b.apmCurve),
        show: (a, b) => ({ a: `${a.apmCurve.length} min`, b: `${b.apmCurve.length} min` }),
      },
      // O ritmo fino entre ações é o mais próximo de "keystroke dynamics" que o replay permite.
      // Foi a medida que mais reconheceu a mesma conta no banco (AUC 0,94, e 0,96 com outro deus).
      weighted(2, stretched(0.7, 0.97, dist('Intervalo entre ações', (f) => f.intervals, INTERVAL_BINS))),
    ],
  },
  {
    id: 'filas',
    label: 'Shift e filas',
    level: 'direto',
    // Era peso 1 pelos 3 primeiros replays; no banco, Shift e pré-fila deram AUC 0,77 a 0,79 (auditoria de 24/12/2026).
    weight: 2,
    description:
      'Uso de Shift para enfileirar ordens e construções (o replay grava o Shift no próprio comando), treino em rajada, fila automática e pré-fila de tecnologias.',
    specs: [
      scalar('Ordens com Shift', (f) => f.shiftTask, 0.08, pct),
      scalar('Construções com Shift', (f) => f.shiftBuild, 0.15, pct),
      // No banco, treino em rajada e unidades por clique de fila ficaram perto do acaso (AUC 0,59 a 0,62): só informativos.
      weighted(0, scalar('Treino em rajada (inferido)', (f) => f.trainBurst, 0.15, pct)),
      weighted(0.5, scalar('Fila automática por min', (f) => f.autoqueuePerMin, 0.2, (x) => num(x, 2), log1p)),
      scalar('Pré-fila por min', (f) => f.prequeuePerMin, 0.2, (x) => num(x, 2), log1p),
      weighted(0, scalar('Unidades por clique de fila (inferido)', (f) => f.trainPerBatch ?? null, 0.2, (x) => num(x), log1p)),
      weighted(0, scalar('Itens tirados da fila por min', (f) => f.cancelQueuePerMin ?? null, 0.2, (x) => num(x, 2), log1p)),
    ],
  },
  {
    id: 'micro',
    label: 'Ordens e cliques',
    level: 'direto',
    weight: 2,
    description:
      'Tamanho do grupo de unidades que recebe cada ordem, clique no chão vs. em alvo, repetição de ordens para as mesmas unidades ("spam de clique", inferido) e pontos de encontro por construção. Usa a lista de unidades de cada comando, que o replay grava para todos os jogadores (a seleção em si só é gravada para quem gravou; veja o grupo "Seleção").',
    specs: [
      // Tamanho do exército e quantidade de lutas mudam estas duas de partida para partida (AUC 0,62 no banco). Aparecem na
      // tela, mas não entram na nota.
      weighted(0, scalar('Unidades por ordem', (f) => f.unitsPerTask, 0.5, (x) => (x === null ? '—' : num(2 ** x)))),
      weighted(0, scalar('Ordens para 1 unidade', (f) => f.singleUnitFrac, 0.1, pct)),
      // Estava fora da nota por ter ido mal em 3 replays; no banco deu AUC 0,73 (auditoria de 24/12/2026).
      scalar('Clique no chão', (f) => f.groundFrac, 0.1, pct),
      scalar('Ordem repetida em até 2s', (f) => f.repeatFrac, 0.08, pct),
      scalar('Pontos de encontro por construção', (f) => f.rallyPerBuild, 0.5, (x) => num(x), log1p),
      // Raros na maioria das partidas: na calibração de 27 replays ficaram no acaso (AUC 0,42 a 0,52). Só informativos.
      weighted(0, scalar('Troca de postura por min', (f) => f.stancePerMin ?? null, 0.2, (x) => num(x, 2), log1p)),
      weighted(0, scalar('Troca de formação por min', (f) => f.formationPerMin ?? null, 0.2, (x) => num(x, 2), log1p)),
      weighted(0, scalar('Unidades deletadas por min', (f) => f.deletePerMin ?? null, 0.2, (x) => num(x, 2), log1p)),
      weighted(0, scalar('Ordem de parar por min', (f) => f.stopPerMin ?? null, 0.2, (x) => num(x, 2), log1p)),
    ],
  },
  {
    id: 'selecao',
    label: 'Seleção (só de quem gravou)',
    level: 'inferido',
    // Melhor sinal da calibração de dez/2026 (AUC 0,97), mas medido em só 7 pares da mesma pessoa: peso 2, como o
    // ritmo, e não 3. Só entra quando as duas contas têm replay gravado por elas.
    weight: 2,
    description:
      'O replay só grava a seleção do jogador que gravou. Quando as duas contas gravaram replays, compara as trocas de seleção por minuto e quais grupos o jogador chama (a seleção que reproduz um grupo salvo, como apertar a tecla do grupo). Sem replay gravado por uma das contas, fica de fora.',
    specs: [
      scalar('Trocas de seleção por min', (f) => f.povSelectPerMin ?? null, 0.15, (x) => num(x, 0), Math.log),
      scalar('Grupos chamados por min', (f) => f.povRecallPerMin ?? null, 0.4, (x) => num(x), log1p),
      dist('Grupos chamados', (f) => f.povRecallKeys ?? null, CONTROL_GROUP_KEYS, false, cosineSimilarity),
    ],
  },
  {
    id: 'abertura',
    label: 'Abertura',
    level: 'direto',
    weight: 1,
    description:
      'Ações no primeiro minuto, momento da primeira pesquisa, da primeira construção e das passagens de era. Depende bastante do deus e do mapa, por isso pesa menos.',
    specs: [
      scalar('Ações no 1º minuto', (f) => f.firstMinuteActions, 0.3, (x) => num(x, 0), log1p),
      scalar('1ª pesquisa (s)', (f) => f.firstResearchSec, 0.25, (x) => num(x, 0), Math.log),
      // Calibração de 27 replays: Clássica AUC 0,63, Heroica 0,58; Mítica (0,52) e 1ª construção (0,56) só informam.
      scalar('Passagem para a Clássica (s)', (f) => f.classicalSec ?? null, 0.15, (x) => num(x, 0), Math.log),
      weighted(0.5, scalar('Passagem para a Heroica (s)', (f) => f.heroicSec ?? null, 0.15, (x) => num(x, 0), Math.log)),
      weighted(0, scalar('Passagem para a Mítica (s)', (f) => f.mythicSec ?? null, 0.15, (x) => num(x, 0), Math.log)),
      weighted(0, scalar('1ª construção (s)', (f) => f.firstBuildSec ?? null, 0.5, (x) => num(x, 0), log1p)),
    ],
  },
]

/**
 * Parecença usada para um grupo sem dado nos dois perfis: a nota média de pessoas diferentes na calibração de dez/2026
 * (36 replays, 1.889 pares de contas: 43%).
 */
export const MISSING_GROUP_PRIOR = 0.43

/** Peso do grupo "deuses" (cabeçalho). */
const CIV_WEIGHT = 1

export type CivNamer = (civId: number) => string

export interface CompareOptions {
  /** Máximo de pares de partidas usados na constância de uma conta com ela mesma (selfSimilarity). Sem valor, todos. */
  selfPairs?: number
  /**
   * Só padrões de comportamento (grupos de controle, comandos, ritmo, filas, cliques, abertura): sem os deuses escolhidos.
   * Usado para comparar o jogador de um replay com uma conta, onde o deus daquela partida não diz nada.
   */
  behaviorOnly?: boolean
  /** Perfil de pesos (weightProfiles.ts). Sem perfil, ou com o Padrão, é a nota de sempre. */
  profile?: WeightProfile
}

/** Chave `grupo/rótulo` de cada medida, na ordem de GROUP_SPECS (para WeightProfile.specWeights). */
const SPEC_KEYS = GROUP_SPECS.map((g) => g.specs.map((s) => `${g.id}/${s.label}`))

/** Peso da medida no perfil (ou o do GROUP_SPECS). */
const profileSpecWeight = (p: WeightProfile | undefined, gi: number, si: number) =>
  p?.specWeights?.[SPEC_KEYS[gi]![si]!] ?? GROUP_SPECS[gi]!.specs[si]!.weight ?? 1

/** Peso do grupo no perfil (ou o do Padrão). */
const profileGroupWeight = (p: WeightProfile | undefined, gi: number) =>
  gi < GROUP_SPECS.length
    ? (p?.groupWeights?.[GROUP_SPECS[gi]!.id as WeightGroupId] ?? groupWeight(GROUP_SPECS[gi]!))
    : (p?.groupWeights?.deuses ?? CIV_WEIGHT)

const meanOf = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / (xs.length || 1)

/** Perfis que entram no Combinado (sem outro Combinado dentro). */
const combinedParts = (p: WeightProfile) => (p.combine ?? []).map((id) => WEIGHT_PROFILES.find((x) => x.id === id)).filter((x): x is WeightProfile => !!x && !x.combine)

const profileEarlyShare = (p: WeightProfile | undefined) => p?.earlyShare ?? EARLY_SHARE

/** Leva a nota do perfil para a escala do Padrão (WeightProfile.scale), entre 0 e 1. */
export function profileScale(p: WeightProfile | undefined, score: number): number {
  if (!p?.scale) return score
  return Math.min(1, Math.max(0, p.scale.a * score + p.scale.b))
}

export function compareProfiles(
  a: ProfileFingerprint,
  b: ProfileFingerprint,
  civName: CivNamer = (id) => `#${id}`,
  opts: CompareOptions = {},
): Comparison {
  if (opts.profile?.combine) {
    const parts = combinedParts(opts.profile).map((p) => ({ p, c: compareProfiles(a, b, civName, { ...opts, profile: p }) }))
    const base = parts[0]!.c
    const score = meanOf(parts.map((x) => x.c.score))
    return { ...base, score, baseScore: score, constancy: null, chance: null, parts: parts.map(({ p, c }) => ({ id: p.id, label: p.label, score: c.score })) }
  }
  // Nenhum dos dois usa Ctrl+N: "0 por minuto" dos dois lados dava 100% nos grupos de controle, o sinal de maior peso.
  // Não usar grupos é comum (metade dos jogadores de 4v4 da calibração), então isso não liga duas contas.
  const neitherUsesGroups = a.features.cgAssignKeys === null && b.features.cgAssignKeys === null
  const [fa, fb] = alignModes(a, b)
  const profile = opts.profile
  const groups: GroupResult[] = GROUP_SPECS.map((g, gi) => {
    const components = g.specs.map((s, si) => ({
      label: s.label,
      ...s.show(fa, fb),
      similarity: s.sim(fa, fb),
      weight: specWeight(s, fa, fb, profileSpecWeight(profile, gi, si)),
    }))
    if (neitherUsesGroups && (g.id === 'grupos' || g.id === 'uso-grupos'))
      for (const c of components) c.similarity = null
    let wsum = 0
    let total = 0
    for (const c of components) {
      if (c.similarity === null || c.weight === 0) continue
      wsum += c.weight
      total += c.weight * c.similarity
    }
    return {
      id: g.id,
      label: g.label,
      level: g.level,
      weight: profileGroupWeight(profile, gi),
      description: g.description,
      similarity: wsum ? total / wsum : null,
      components,
    }
  })

  if (!opts.behaviorOnly) groups.push({ ...civGroup(a, b, civName), weight: profileGroupWeight(profile, GROUP_SPECS.length) })
  const fullScore = profileScale(profile, weightedScore(groups))
  const earlyScore = a.early && b.early ? profileScale(profile, coreScore(a.early, b.early, opts)) : null
  const baseScore = mixEarly(fullScore, earlyScore, profileEarlyShare(profile))
  const constancy = pairConstancy(a, b, profile)
  const score = constancy === null ? baseScore : withConstancy(baseScore, constancy)
  return { score, baseScore, constancy, chance: constancy === null ? null : samePersonChance(score), fullScore, earlyScore, groups }
}

/** Evidência de constância do par, ou null fora do perfil Padrão ou sem o perfil de constância dos dois lados. */
function pairConstancy(a: ProfileFingerprint, b: ProfileFingerprint, profile: WeightProfile | undefined): number | null {
  if (profile && profile.id !== DEFAULT_WEIGHT_PROFILE_ID) return null
  const ca = a.features.constancy
  const cb = b.features.constancy
  return isCurrentConstancy(ca) && isCurrentConstancy(cb) ? constancyEvidence(ca, cb) : null
}

/** Peso do grupo: o aprendido pela calibração semanal (CALIBRATION.groupWeights) ou o fixo do GROUP_SPECS. */
const groupWeight = (g: GroupSpec) => CALIBRATION.groupWeights?.[g.id] ?? g.weight

/**
 * Parecença de cada grupo, só os números (na ordem de GROUP_SPECS e com o grupo "deuses" no fim, se pedido). É o
 * mesmo cálculo de compareProfiles sem montar os textos de exibição, que custavam ~70% do tempo no cálculo diário.
 */
export function groupSimilarities(a: ProfileFingerprint, b: ProfileFingerprint, opts: CompareOptions = {}): (number | null)[] {
  const [fa, fb] = alignModes(a, b)
  const neitherUsesGroups = fa.cgAssignKeys === null && fb.cgAssignKeys === null
  const out: (number | null)[] = []
  const sw = opts.profile?.specWeights ? opts.profile : undefined
  for (let gi = 0; gi < GROUP_SPECS.length; gi++) {
    const g = GROUP_SPECS[gi]!
    if (neitherUsesGroups && (g.id === 'grupos' || g.id === 'uso-grupos')) {
      out.push(null)
      continue
    }
    let wsum = 0
    let total = 0
    for (let si = 0; si < g.specs.length; si++) {
      const s = g.specs[si]!
      const base = sw ? profileSpecWeight(sw, gi, si) : (s.weight ?? 1)
      if (base === 0) continue
      const sim = s.sim(fa, fb)
      if (sim === null) continue
      const w = specWeight(s, fa, fb, base)
      if (!w) continue
      wsum += w
      total += w * sim
    }
    out.push(wsum ? total / wsum : null)
  }
  if (!opts.behaviorOnly) out.push(civSimilarity(a, b))
  return out
}

/** Ids dos grupos na ordem de groupSimilarities (com "deuses" no fim). */
export const GROUP_IDS = [...GROUP_SPECS.map((g) => g.id), 'deuses']

/** A nota de compareProfiles(a, b, _, opts).score, sem os textos de exibição (3x mais rápida). */
export function scoreProfiles(a: ProfileFingerprint, b: ProfileFingerprint, opts: CompareOptions = {}): number {
  if (opts.profile?.combine) return meanOf(combinedParts(opts.profile).map((p) => scoreProfiles(a, b, { ...opts, profile: p })))
  const p = opts.profile
  const base = mixEarly(
    profileScale(p, coreScore(a, b, opts)),
    a.early && b.early ? profileScale(p, coreScore(a.early, b.early, opts)) : null,
    profileEarlyShare(p),
  )
  const constancy = pairConstancy(a, b, p)
  return constancy === null ? base : withConstancy(base, constancy)
}

/** Nota de um par de perfis sem o trecho inicial (a média ponderada dos grupos). */
function coreScore(a: ProfileFingerprint, b: ProfileFingerprint, opts: CompareOptions): number {
  const sims = groupSimilarities(a, b, opts)
  let wsum = 0
  let total = 0
  for (let i = 0; i < sims.length; i++) {
    const id = GROUP_IDS[i]!
    const sim = sims[i] ?? (id === 'selecao' ? null : MISSING_GROUP_PRIOR)
    if (sim === null) continue
    const w = profileGroupWeight(opts.profile, i)
    if (!w) continue
    wsum += w
    total += w * sim
  }
  return wsum ? total / wsum : 0
}

/** Nota combinada a partir das parecenças por grupo (mesma regra de weightedScore), com pesos à escolha. */
export function combineGroups(sims: (number | null)[], weights: number[]): number {
  let wsum = 0
  let total = 0
  for (let i = 0; i < sims.length; i++) {
    const sim = sims[i] ?? (GROUP_IDS[i] === 'selecao' ? null : MISSING_GROUP_PRIOR)
    if (sim === null) continue
    wsum += weights[i]!
    total += weights[i]! * sim
  }
  return wsum ? total / wsum : 0
}

/** Pesos atuais dos grupos, na ordem de GROUP_IDS. */
export const currentGroupWeights = (profile?: WeightProfile) => GROUP_IDS.map((_, i) => profileGroupWeight(profile, i))

function civSimilarity(a: ProfileFingerprint, b: ProfileFingerprint): number {
  const ids = [...new Set([...a.civs.keys(), ...b.civs.keys()])]
  const da = normalize(ids.map((id) => a.civs.get(id) ?? 0)) ?? []
  const db = normalize(ids.map((id) => b.civs.get(id) ?? 0)) ?? []
  return distSimilarity(da, db)
}

function civGroup(a: ProfileFingerprint, b: ProfileFingerprint, civName: CivNamer): GroupResult {
  const civDist = (p: ProfileFingerprint) => {
    const ids = [...new Set([...a.civs.keys(), ...b.civs.keys()])]
    return { ids, dist: normalize(ids.map((id) => p.civs.get(id) ?? 0)) ?? [] }
  }
  const ca = civDist(a)
  const cb = civDist(b)
  const civLabels = ca.ids.map(civName)
  return {
    id: 'deuses',
    label: 'Deuses escolhidos',
    level: 'cabeçalho',
    weight: CIV_WEIGHT,
    description: 'Deuses maiores jogados. Muitos jogadores usam os mesmos deuses do momento, então pesa pouco.',
    similarity: distSimilarity(ca.dist, cb.dist),
    components: [
      { label: 'Deuses', weight: 1, a: topKeys(ca.dist, civLabels), b: topKeys(cb.dist, civLabels), similarity: distSimilarity(ca.dist, cb.dist) },
    ],
  }
}

function weightedScore(groups: GroupResult[]): number {
  let wsum = 0
  let total = 0
  for (const g of groups) {
    // Grupo sem dado nos dois lados (ex.: nenhum dos dois usa Ctrl+N) não é prova de nada. Antes ele saía da média, e
    // a nota ficava só com os grupos fracos: em 4v4, pares de pessoas diferentes que nunca usam grupos chegavam a 84%.
    // Agora ele entra com a parecença típica de pessoas diferentes. A seleção fica de fora: ela é vazia por definição
    // para quem não gravou o replay.
    const sim = g.similarity ?? (g.id === 'selecao' ? null : MISSING_GROUP_PRIOR)
    if (sim === null || !g.weight) continue
    wsum += g.weight
    total += g.weight * sim
  }
  return wsum ? total / wsum : 0
}

export interface Ranking {
  /** Outros perfis ordenados do mais parecido para o menos parecido. */
  ranked: { profile: ProfileFingerprint; score: number }[]
  /**
   * Parecença do jogador com ele mesmo: média das comparações entre os replays dele, tomados um a um.
   * null se ele tem só um replay.
   */
  selfScore: number | null
}

/** Compara um perfil com todos os outros e com ele mesmo (replay a replay). */
export function rankAgainst(target: ProfileFingerprint, others: ProfileFingerprint[], civName?: CivNamer, opts?: CompareOptions): Ranking {
  const ranked = others
    .filter((o) => o.key !== target.key)
    .map((profile) => ({ profile, score: scoreProfiles(target, profile, opts) }))
    .sort((x, y) => y.score - x.score)
  return { ranked, selfScore: selfSimilarity(target, civName, opts) }
}

export function selfSimilarity(p: ProfileFingerprint, civName?: CivNamer, opts?: CompareOptions): number | null {
  if (p.replays.length < 2) return null
  const singles = p.replays.map((r, i) => aggregateFingerprints(`${p.key}#${i}`, [r]))
  const n = singles.length
  const max = opts?.selfPairs
  // Muitos pares: um sorteio fixo entre todos (a mesma conta dá sempre o mesmo número). Os pares crescem com o quadrado das partidas.
  if (max && (n * (n - 1)) / 2 > max) {
    let seed = 1
    const next = (k: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return Math.floor((seed / 4294967296) * k)
    }
    let total = 0
    for (let k = 0; k < max; k++) {
      const i = next(n)
      const j = (i + 1 + next(n - 1)) % n
      total += scoreProfiles(singles[i]!, singles[j]!, opts)
    }
    return total / max
  }
  const scores: number[] = []
  for (let i = 0; i < singles.length; i++)
    for (let j = i + 1; j < singles.length; j++) scores.push(scoreProfiles(singles[i]!, singles[j]!, opts))
  return mean(scores)
}

// ---------------------------------------------------------------------------------------------------------------
// Padrão de hotkeys (busca "os mais parecidos no banco")
// ---------------------------------------------------------------------------------------------------------------

/** Só os campos de grupos de controle, o que o banco guarda para a busca por padrão de hotkeys. */
export type HotkeyFeatures = Partial<
  Pick<Features, 'cgAssignKeys' | 'cgRoleKeys' | 'cgOpeningKeys' | 'cgAssignPerMin' | 'cgUseKeys' | 'cgCommandFrac'>
>

export function hotkeyFeatures(f: Features): HotkeyFeatures {
  return {
    cgAssignKeys: f.cgAssignKeys,
    cgRoleKeys: f.cgRoleKeys,
    cgOpeningKeys: f.cgOpeningKeys,
    cgAssignPerMin: f.cgAssignPerMin,
    cgUseKeys: f.cgUseKeys,
    cgCommandFrac: f.cgCommandFrac,
  }
}

/**
 * Parecença do padrão de hotkeys (0..1): as mesmas medidas e pesos dos grupos "Grupos de controle" (peso 3) e "Uso dos
 * grupos" (peso 2) da comparação completa. Diferente dela, uma medida que falta em qualquer um dos lados é só pulada,
 * para dar para buscar com o que um relatório salvo tem (às vezes só as teclas do Ctrl+N de uma partida). null quando
 * algum lado não usa grupos de controle.
 */
export function hotkeySimilarity(a: HotkeyFeatures, b: HotkeyFeatures): number | null {
  if (!a.cgAssignKeys || !b.cgAssignKeys) return null
  const parts: [number, number | null][] = []
  const cos = (x?: number[] | null, y?: number[] | null) => (x && y ? cosineSimilarity(x, y) : null)
  const sc = (x: number | null | undefined, y: number | null | undefined, scale: number, t = (v: number) => v) =>
    x == null || y == null ? null : scalarSimilarity(t(x), t(y), scale)
  // Grupos de controle (peso 3 dividido entre as medidas, como em GROUP_SPECS).
  const groups: [number, number | null][] = [
    [1, cos(a.cgAssignKeys, b.cgAssignKeys)],
    [1, cos(a.cgRoleKeys, b.cgRoleKeys)],
    [0.5, cos(a.cgOpeningKeys, b.cgOpeningKeys)],
    [1, sc(a.cgAssignPerMin, b.cgAssignPerMin, 0.5, log1p)],
  ]
  const use: [number, number | null][] = [
    [1, cos(a.cgUseKeys, b.cgUseKeys)],
    [1, sc(a.cgCommandFrac, b.cgCommandFrac, 0.15)],
  ]
  const avg = (xs: [number, number | null][]) => {
    let w = 0
    let s = 0
    for (const [wi, v] of xs) if (v != null) ((w += wi), (s += wi * v))
    return w ? s / w : null
  }
  parts.push([3, avg(groups)], [2, avg(use)])
  return avg(parts)
}
