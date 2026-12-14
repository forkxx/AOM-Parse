import { TICKS_PER_SECOND, type CommandLog, type GameCommand } from './commands.js'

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

/** Faixas de intervalo entre ações (segundos). A primeira é "mesmo tick". */
export const INTERVAL_BINS = ['mesmo tick', '≤0,25s', '≤0,5s', '≤1s', '≤2s', '≤4s', '≤8s', '>8s'] as const
const INTERVAL_LIMITS = [0, 0.25, 0.5, 1, 2, 4, 8, Infinity]

export const APM_CURVE_MINUTES = 15

export interface Features {
  /** Ctrl+N: distribuição das teclas usadas para criar/alterar grupos. Direto. */
  cgAssignKeys: number[] | null
  /** Ctrl+N por minuto. Direto. */
  cgAssignPerMin: number
  /** Comandos dados a unidades/construções que formam um grupo salvo, por tecla. Inferido. */
  cgUseKeys: number[] | null
  /** Fração dos comandos (mover/treinar/pesquisar) dados a um grupo salvo. Inferido. */
  cgCommandFrac: number | null
  mix: number[]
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
  firstMinuteActions: number
  /** Segundo da primeira pesquisa (quase sempre o avanço de era). Direto, mas depende do deus. */
  firstResearchSec: number | null
}

export interface ReplayFingerprint {
  profileId: number | null
  name: string
  civId: number
  map: string
  /** Minutos de jogo do jogador (até o último comando dele). */
  minutes: number
  commandCount: number
  features: Features
}

export interface ReplayContext {
  map: string
  players: { id: number; name: string; profileId: number | null; civId: number }[]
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

/** Extrai a impressão digital de um jogador (id 1..12) a partir dos comandos do replay. */
export function fingerprintPlayer(ctx: ReplayContext, log: CommandLog, playerId: number): ReplayFingerprint | null {
  const player = ctx.players.find((p) => p.id === playerId)
  if (!player) return null
  const cmds = log.commands.filter((c) => c.player === playerId)
  if (cmds.length === 0) return null

  const lastTick = cmds[cmds.length - 1]!.tick
  const minutes = Math.max(1, lastTick / TICKS_PER_SECOND / 60)
  const actions = cmds.filter((c) => c.eapm && !MIX_EXCLUDED.has(c.type))

  // Grupos de controle: um "Ctrl+N" = todos os eventos do mesmo grupo no mesmo tick.
  const groups = new Map<number, Set<number>>()
  const assignKeys = new Array(10).fill(0)
  const useKeys = new Array(10).fill(0)
  let assignEvents = 0
  let lastAssign = ''
  let groupable = 0
  let viaGroup = 0

  // Ritmo e hábitos.
  const mix = new Array(MIX_CATEGORIES.length).fill(0)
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
      if (add && id !== lastAssign) {
        assignEvents++
        assignKeys[key]++
        lastAssign = id
      }
      continue
    }
    if (MIX_EXCLUDED.has(c.type)) continue

    mix[MIX_INDEX[c.type] ?? MIX_CATEGORIES.length - 1]++

    if (c.eapm) {
      const minute = Math.floor(c.tick / TICKS_PER_SECOND / 60)
      if (minute < APM_CURVE_MINUTES) curve[minute]++
      if (c.tick < 60 * TICKS_PER_SECOND) firstMinute++
      if (prevTick >= 0) {
        const dt = (c.tick - prevTick) / TICKS_PER_SECOND
        intervals[INTERVAL_LIMITS.findIndex((lim, j) => (j === 0 ? dt === 0 : dt <= lim))]++
      }
      prevTick = c.tick
    }

    // Comando dado a um grupo salvo (inferido): mesmas unidades de algum grupo, ou a construção de um grupo.
    if ((c.type === 0 || c.type === 1 || c.type === 2) && c.units.length > 0) {
      groupable++
      for (const [key, set] of groups) {
        if (set.size > 0 && sameSet(c.units, [...set])) {
          viaGroup++
          useKeys[key]++
          break
        }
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
        break
      }
      case 3:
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
    }
  }

  const curveMinutes = Math.min(APM_CURVE_MINUTES, Math.ceil(minutes))
  return {
    profileId: player.profileId,
    name: player.name,
    civId: player.civId,
    map: ctx.map,
    minutes,
    commandCount: actions.length,
    features: {
      cgAssignKeys: normalize(assignKeys),
      cgAssignPerMin: assignEvents / minutes,
      cgUseKeys: normalize(useKeys),
      cgCommandFrac: ratio(viaGroup, groupable),
      mix: normalize(mix) ?? mix,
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
      firstMinuteActions: firstMinute,
      firstResearchSec: firstResearch,
    },
  }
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
}

function avgDist(xs: (number[] | null)[]): number[] | null {
  const present = xs.filter((x): x is number[] => x !== null)
  if (!present.length) return null
  const len = Math.max(...present.map((x) => x.length))
  const out = new Array(len).fill(0)
  for (const x of present) x.forEach((v, i) => (out[i] += v / present.length))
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

const avgScalar = (xs: (number | null)[]) => mean(xs.filter((x): x is number => x !== null))

export function aggregateFingerprints(key: string, replays: ReplayFingerprint[]): ProfileFingerprint {
  const f = replays.map((r) => r.features)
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
      cgAssignKeys: avgDist(f.map((x) => x.cgAssignKeys)),
      cgAssignPerMin: avgScalar(f.map((x) => x.cgAssignPerMin)) ?? 0,
      cgUseKeys: avgDist(f.map((x) => x.cgUseKeys)),
      cgCommandFrac: avgScalar(f.map((x) => x.cgCommandFrac)),
      mix: avgDist(f.map((x) => x.mix)) ?? [],
      eapm: avgScalar(f.map((x) => x.eapm)) ?? 0,
      apmCurve: avgCurve(f.map((x) => x.apmCurve)),
      intervals: avgDist(f.map((x) => x.intervals)) ?? [],
      shiftTask: avgScalar(f.map((x) => x.shiftTask)),
      shiftBuild: avgScalar(f.map((x) => x.shiftBuild)),
      trainBurst: avgScalar(f.map((x) => x.trainBurst)),
      autoqueuePerMin: avgScalar(f.map((x) => x.autoqueuePerMin)) ?? 0,
      prequeuePerMin: avgScalar(f.map((x) => x.prequeuePerMin)) ?? 0,
      unitsPerTask: avgScalar(f.map((x) => x.unitsPerTask)),
      singleUnitFrac: avgScalar(f.map((x) => x.singleUnitFrac)),
      groundFrac: avgScalar(f.map((x) => x.groundFrac)),
      repeatFrac: avgScalar(f.map((x) => x.repeatFrac)),
      rallyPerBuild: avgScalar(f.map((x) => x.rallyPerBuild)),
      firstMinuteActions: avgScalar(f.map((x) => x.firstMinuteActions)) ?? 0,
      firstResearchSec: avgScalar(f.map((x) => x.firstResearchSec)),
    },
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
  /** Média ponderada das similaridades dos grupos disponíveis, 0..1. */
  score: number
  groups: GroupResult[]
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
  compute: (a: Features, b: Features) => ComponentResult
}

function dist(label: string, get: (f: Features) => number[] | null, labels: readonly string[]): Spec {
  return {
    label,
    compute: (a, b) => {
      const da = get(a)
      const db = get(b)
      return {
        label,
        a: topKeys(da, labels),
        b: topKeys(db, labels),
        similarity: da && db ? distSimilarity(da, db) : null,
      }
    },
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
    compute: (a, b) => {
      const va = get(a)
      const vb = get(b)
      return {
        label,
        a: fmt(va),
        b: fmt(vb),
        similarity: va === null || vb === null ? null : scalarSimilarity(transform(va), transform(vb), scale),
      }
    },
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
      'Quais teclas o jogador usa para criar grupos (Ctrl+N) e com que frequência. O replay grava cada Ctrl+N, então isto é medido de verdade.',
    specs: [
      dist('Teclas usadas no Ctrl+N', (f) => f.cgAssignKeys, CONTROL_GROUP_KEYS),
      scalar('Ctrl+N por minuto', (f) => f.cgAssignPerMin, 0.5, (x) => num(x), log1p),
    ],
  },
  {
    id: 'uso-grupos',
    label: 'Uso dos grupos',
    level: 'inferido',
    weight: 2,
    description:
      'Ordens dadas exatamente às unidades ou construções de um grupo salvo, como se o jogador tivesse apertado a tecla do grupo antes. A tecla em si não fica no replay; é deduzida.',
    specs: [
      dist('Grupo que recebe as ordens', (f) => f.cgUseKeys, CONTROL_GROUP_KEYS),
      scalar('Ordens dadas via grupo', (f) => f.cgCommandFrac, 0.15, pct),
    ],
  },
  {
    id: 'mix',
    label: 'Mix de comandos',
    level: 'direto',
    // Quase todo mundo tem um mix parecido (muito mover/coletar), então discrimina pouco.
    weight: 1,
    description: 'Proporção de cada tipo de comando (mover, treinar, construir, pesquisar, ponto de encontro, poderes...).',
    specs: [dist('Tipos de comando mais usados', (f) => f.mix, MIX_CATEGORIES)],
  },
  {
    id: 'ritmo',
    label: 'Ritmo (APM)',
    level: 'direto',
    weight: 2,
    description:
      'Ações efetivas por minuto (eAPM, sem contar eventos automáticos), o formato da curva de APM ao longo da partida e o intervalo típico entre uma ação e outra.',
    specs: [
      scalar('eAPM médio', (f) => f.eapm, 0.25, (x) => num(x, 0), Math.log),
      {
        label: 'Formato da curva de APM',
        compute: (a, b) => ({
          label: 'Formato da curva de APM',
          a: `${a.apmCurve.length} min`,
          b: `${b.apmCurve.length} min`,
          similarity: curveSimilarity(a.apmCurve, b.apmCurve),
        }),
      },
      dist('Intervalo entre ações', (f) => f.intervals, INTERVAL_BINS),
    ],
  },
  {
    id: 'filas',
    label: 'Shift e filas',
    level: 'direto',
    weight: 2,
    description:
      'Uso de Shift para enfileirar ordens e construções (o replay grava o Shift no próprio comando), treino em rajada, fila automática e pré-fila de tecnologias.',
    specs: [
      scalar('Ordens com Shift', (f) => f.shiftTask, 0.08, pct),
      scalar('Construções com Shift', (f) => f.shiftBuild, 0.15, pct),
      scalar('Treino em rajada (inferido)', (f) => f.trainBurst, 0.15, pct),
      scalar('Fila automática por min', (f) => f.autoqueuePerMin, 0.2, (x) => num(x, 2), log1p),
      scalar('Pré-fila por min', (f) => f.prequeuePerMin, 0.2, (x) => num(x, 2), log1p),
    ],
  },
  {
    id: 'micro',
    label: 'Seleção e cliques',
    level: 'direto',
    weight: 2,
    description:
      'Tamanho das seleções que recebem ordens, clique no chão vs. em alvo, repetição de ordens para a mesma seleção ("spam de clique", inferido) e pontos de encontro por construção.',
    specs: [
      scalar('Unidades por ordem (média log)', (f) => f.unitsPerTask, 0.5, (x) => (x === null ? '—' : num(2 ** x))),
      scalar('Ordens para 1 unidade', (f) => f.singleUnitFrac, 0.1, pct),
      scalar('Clique no chão', (f) => f.groundFrac, 0.1, pct),
      scalar('Ordem repetida em até 2s', (f) => f.repeatFrac, 0.08, pct),
      scalar('Pontos de encontro por construção', (f) => f.rallyPerBuild, 0.5, (x) => num(x), log1p),
    ],
  },
  {
    id: 'abertura',
    label: 'Abertura',
    level: 'direto',
    weight: 1,
    description:
      'Ações no primeiro minuto e momento da primeira pesquisa. Depende bastante do deus e do mapa, por isso pesa menos.',
    specs: [
      scalar('Ações no 1º minuto', (f) => f.firstMinuteActions, 0.3, (x) => num(x, 0), log1p),
      scalar('1ª pesquisa (s)', (f) => f.firstResearchSec, 0.25, (x) => num(x, 0), Math.log),
    ],
  },
]

/** Peso do grupo "deuses" (cabeçalho). */
const CIV_WEIGHT = 1

export type CivNamer = (civId: number) => string

export function compareProfiles(a: ProfileFingerprint, b: ProfileFingerprint, civName: CivNamer = (id) => `#${id}`): Comparison {
  const groups: GroupResult[] = GROUP_SPECS.map((g) => {
    const components = g.specs.map((s) => s.compute(a.features, b.features))
    const sims = components.map((c) => c.similarity).filter((s): s is number => s !== null)
    return {
      id: g.id,
      label: g.label,
      level: g.level,
      weight: g.weight,
      description: g.description,
      similarity: mean(sims),
      components,
    }
  })

  const civDist = (p: ProfileFingerprint) => {
    const ids = [...new Set([...a.civs.keys(), ...b.civs.keys()])]
    return { ids, dist: normalize(ids.map((id) => p.civs.get(id) ?? 0)) ?? [] }
  }
  const ca = civDist(a)
  const cb = civDist(b)
  const civLabels = ca.ids.map(civName)
  groups.push({
    id: 'deuses',
    label: 'Deuses escolhidos',
    level: 'cabeçalho',
    weight: CIV_WEIGHT,
    description: 'Deuses maiores jogados. Muitos jogadores usam os mesmos deuses do momento, então pesa pouco.',
    similarity: distSimilarity(ca.dist, cb.dist),
    components: [
      { label: 'Deuses', a: topKeys(ca.dist, civLabels), b: topKeys(cb.dist, civLabels), similarity: distSimilarity(ca.dist, cb.dist) },
    ],
  })

  let wsum = 0
  let total = 0
  for (const g of groups) {
    if (g.similarity === null) continue
    wsum += g.weight
    total += g.weight * g.similarity
  }
  return { score: wsum ? total / wsum : 0, groups }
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
export function rankAgainst(target: ProfileFingerprint, others: ProfileFingerprint[], civName?: CivNamer): Ranking {
  const ranked = others
    .filter((o) => o.key !== target.key)
    .map((profile) => ({ profile, score: compareProfiles(target, profile, civName).score }))
    .sort((x, y) => y.score - x.score)
  return { ranked, selfScore: selfSimilarity(target, civName) }
}

export function selfSimilarity(p: ProfileFingerprint, civName?: CivNamer): number | null {
  if (p.replays.length < 2) return null
  const singles = p.replays.map((r, i) => aggregateFingerprints(`${p.key}#${i}`, [r]))
  const scores: number[] = []
  for (let i = 0; i < singles.length; i++)
    for (let j = i + 1; j < singles.length; j++) scores.push(compareProfiles(singles[i]!, singles[j]!, civName).score)
  return mean(scores)
}
