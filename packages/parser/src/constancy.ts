/**
 * Nota de constância: quanto os hábitos de duas contas combinam, dando valor ao que a mesma conta repete em todas as
 * partidas e que muda de pessoa para pessoa. Entra na nota do perfil Padrão, somada à média dos blocos.
 *
 * Cada partida vira um vetor de medidas (as mesmas da impressão digital), projetado em dimensões onde a variação entre
 * partidas da mesma conta vale 1 e a variação entre contas é `between`. Com a média das partidas de cada lado, a
 * evidência é o log da razão "mesma pessoa ÷ pessoas diferentes" (PLDA, usado para reconhecer vozes). O modelo foi
 * aprendido com as contas do banco, sem rótulos (docs/smurf-detector.md, auditoria de 22/12/2026).
 */
import type { Features, ReplayFingerprint } from './fingerprint.js'
import { CONSTANCY_MODEL } from './constancyModel.js'

type Transform = 'id' | 'log' | 'log1p' | 'sqrt'

/** Medidas de um número só, na ordem do modelo. */
const SCALARS: readonly [keyof Features, Transform][] = [
  ['eapm', 'log'],
  ['eapmEarly', 'log'],
  ['eapmMid', 'log'],
  ['eapmLate', 'log'],
  ['cgFirstSec', 'log1p'],
  ['cgAssignPerMin', 'log1p'],
  ['cgRedoFrac', 'id'],
  ['cgCommandFrac', 'id'],
  ['shiftTask', 'sqrt'],
  ['shiftBuild', 'id'],
  ['trainBurst', 'id'],
  ['autoqueuePerMin', 'log1p'],
  ['prequeuePerMin', 'log1p'],
  ['trainPerBatch', 'log1p'],
  ['cancelQueuePerMin', 'log1p'],
  ['unitsPerTask', 'id'],
  ['singleUnitFrac', 'id'],
  ['groundFrac', 'id'],
  ['repeatFrac', 'id'],
  ['rallyPerBuild', 'log1p'],
  ['stancePerMin', 'log1p'],
  ['formationPerMin', 'log1p'],
  ['deletePerMin', 'log1p'],
  ['stopPerMin', 'log1p'],
  ['firstMinuteActions', 'log1p'],
  ['firstResearchSec', 'log'],
  ['firstBuildSec', 'log1p'],
  ['classicalSec', 'log'],
  ['heroicSec', 'log'],
  ['povSelectPerMin', 'log'],
  ['povRecallPerMin', 'log1p'],
]

/** Distribuições, com o tamanho. Sem Ctrl+N, as de grupos entram como zero (não usar grupos é um hábito). */
const DISTS: readonly [keyof Features, number, boolean][] = [
  ['cgAssignKeys', 10, true],
  ['cgRoleKeys', 20, true],
  ['cgOpeningKeys', 10, true],
  ['cgUseKeys', 10, true],
  ['mix', 13, false],
  ['bigrams', 169, false],
  ['intervals', 8, false],
]

/** Partidas acima disto têm ritmo que ninguém faz à mão (macro ou erro de leitura) e ficam fora da constância. */
const MAX_EAPM = 300
/**
 * Valores fora do comum contam no máximo como 1,75 desvio. Com 4, uma partida estranha (cerco longo, desistência) puxava a
 * média da conta inteira (auditoria de 24/12/2026). Tem de ser o mesmo valor do treino (constancy-train.py).
 */
const CLIP = 1.75
/** Ações com que uma partida chega à metade do valor: 60 ações dizem menos que 1.500. */
const HALF_ACTIONS = 100
/**
 * Incerteza que não some com mais partidas: as da mesma conta e época se parecem mais do que as da mesma pessoa em outra
 * conta. Subiu de 0,1 para 0,2 com as 7 contas do Balerion, jogadas em épocas diferentes (24/12/2026).
 */
const FLOOR = 0.2

const TRANSFORMS: Record<Transform, (x: number) => number> = {
  id: (x) => x,
  log: (x) => Math.log(Math.max(x, 1e-2)),
  log1p: (x) => Math.log1p(x),
  sqrt: (x) => Math.sqrt(x),
}

interface Model {
  mean: Float32Array
  sd: Float32Array
  offset: Float32Array
  between: Float32Array
  /** dims × inputs. */
  weights: Float32Array
}

function decode(): Model {
  const bytes = (s: string) => {
    const bin = atob(s)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return new DataView(out.buffer)
  }
  const f32 = (s: string) => {
    const v = bytes(s)
    return Float32Array.from({ length: v.byteLength / 4 }, (_, i) => v.getFloat32(i * 4, true))
  }
  const { inputs, dims } = CONSTANCY_MODEL
  const scale = f32(CONSTANCY_MODEL.scale)
  const raw = bytes(CONSTANCY_MODEL.weights)
  const weights = new Float32Array(inputs * dims)
  for (let i = 0; i < weights.length; i++) weights[i] = raw.getInt16(i * 2, true) * scale[Math.floor(i / inputs)]!
  return { mean: f32(CONSTANCY_MODEL.mean), sd: f32(CONSTANCY_MODEL.sd), offset: f32(CONSTANCY_MODEL.offset), between: f32(CONSTANCY_MODEL.between), weights }
}

let model: Model | null = null
const getModel = () => (model ??= decode())

/** Vetor padronizado de uma partida (0 = valor médio ou medida ausente). */
function standardized(f: Features, m: Model): Float64Array {
  const x = new Float64Array(CONSTANCY_MODEL.inputs)
  let at = 0
  const put = (v: number | null) => {
    if (v !== null) x[at] = Math.max(-CLIP, Math.min(CLIP, (v - m.mean[at]!) / m.sd[at]!))
    at++
  }
  for (const [k, t] of SCALARS) {
    const v = f[k] as number | null | undefined
    put(v == null ? null : TRANSFORMS[t](v))
  }
  for (const [k, n, zeroWhenMissing] of DISTS) {
    const v = f[k] as number[] | null | undefined
    for (let i = 0; i < n; i++) put(v ? Math.sqrt(Math.max(0, v[i] ?? 0)) : zeroWhenMissing ? 0 : null)
  }
  put(f.cgAssignKeys ? 1 : 0)
  return x
}

/**
 * Perfil de constância de uma conta: [partidas que ele vale, ...média das partidas nas dimensões do modelo]. Cada partida
 * vale ações ÷ (ações + HALF_ACTIONS), então 10 partidas valem um pouco menos que 10. Vai dentro das medidas agregadas
 * (Features.constancy), então chega também ao índice de comportamento. null sem partida aproveitável.
 */
export function constancyProfile(replays: readonly ReplayFingerprint[]): number[] | null {
  const used = replays.filter((r) => r.minutes >= 3 && r.commandCount >= 60 && r.features.eapm <= MAX_EAPM)
  if (!used.length) return null
  const m = getModel()
  const { inputs, dims } = CONSTANCY_MODEL
  const ws = used.map((r) => r.commandCount / (r.commandCount + HALF_ACTIONS))
  const total = ws.reduce((s, w) => s + w, 0)
  const avg = new Float64Array(inputs)
  used.forEach((r, j) => {
    const x = standardized(r.features, m)
    for (let i = 0; i < inputs; i++) avg[i]! += (x[i]! * ws[j]!) / total
  })
  const out = [Math.round(total * 100) / 100]
  for (let d = 0; d < dims; d++) {
    let s = 0
    for (let i = 0; i < inputs; i++) s += avg[i]! * m.weights[d * inputs + i]!
    // Duas casas bastam: a incerteza de cada dimensão nunca fica abaixo de 0,3.
    out.push(Math.round((s - m.offset[d]!) * 100) / 100)
  }
  return out
}

/**
 * O perfil foi feito com este modelo? Um índice calculado antes de trocar o modelo tem outras dimensões, e comparar os dois
 * daria um número sem sentido: a nota fica só com os hábitos até o próximo cálculo diário.
 */
export const isCurrentConstancy = (p: readonly number[] | null | undefined): p is readonly number[] => p?.length === CONSTANCY_MODEL.dims + 1

/** Log da razão "mesma pessoa ÷ pessoas diferentes" de dois perfis de constância. */
export function constancyEvidence(a: readonly number[], b: readonly number[]): number {
  const { between } = getModel()
  const ea = 1 / a[0]! + FLOOR
  const eb = 1 / b[0]! + FLOOR
  let out = 0
  for (let k = 0; k < between.length; k++) {
    const c = between[k]!
    const va = c + ea
    const vb = c + eb
    const det = va * vb - c * c
    const x = a[k + 1]!
    const y = b[k + 1]!
    out += Math.log((va * vb) / det) - (vb * x * x - 2 * c * x * y + va * y * y) / det + (x * x) / va + (y * y) / vb
  }
  return out / 2
}

/** Quanto a média dos blocos (0 a 1) vale na soma com a evidência. */
const BASE_WEIGHT = 50

/**
 * Soma (evidência + 50 × média dos blocos) → nota, escolhida para as faixas do site quererem dizer o mesmo que antes
 * (784 mil pares de 1.252 contas que o modelo não viu no treino, 24/12/2026): em 70% cerca de metade dos pares é da mesma
 * pessoa; em 60% está só 1 em cada 2.000 pares de pessoas diferentes; e duas pessoas diferentes com 1 partida cada, onde
 * quase não há evidência (soma perto de 0), ficam abaixo de 50%.
 */
const SCALE: readonly (readonly [number, number])[] = [
  [-1000, 0],
  [-191, 0.1],
  [-59, 0.3],
  [-5, 0.42],
  [7, 0.46],
  [22, 0.53],
  [41, 0.6],
  [62, 0.7],
  [85, 0.8],
  [130, 0.9],
  [195, 0.97],
  [340, 1],
]

function interpolate(x: number, from: 0 | 1): number {
  const to = from === 0 ? 1 : 0
  const last = SCALE.length - 1
  if (x <= SCALE[0]![from]) return SCALE[0]![to]
  if (x >= SCALE[last]![from]) return SCALE[last]![to]
  let i = 1
  while (x > SCALE[i]![from]) i++
  const p = SCALE[i - 1]!
  const q = SCALE[i]!
  return p[to] + ((x - p[from]) / (q[from] - p[from])) * (q[to] - p[to])
}

/** Nota final do perfil Padrão a partir da média dos blocos e da evidência de constância. */
export const withConstancy = (base: number, evidence: number) => interpolate(evidence + BASE_WEIGHT * base, 0)

/**
 * Chance de duas contas do banco com esta nota serem da mesma pessoa. A curva vem de 1.252 contas que o modelo não viu,
 * comparadas todas com todas: a parte de pares certos em cada faixa foi estimada pelo país das contas, que não entra na
 * nota. Só vale para notas com constância (perfil Padrão). Nunca passa de 95%: a semelhança é um indício, não uma prova.
 */
export function samePersonChance(score: number): number {
  return 0.95 / (1 + Math.exp(-0.17 * (interpolate(score, 1) - 62)))
}
