/**
 * Calibração do Smurf Detector com o próprio banco (sugestões 7 e 8 da auditoria de 20/12/2026).
 *
 * Os pesos dos grupos foram ajustados à mão com 27 a 36 replays (7 pares da mesma pessoa). O banco tem dezenas de
 * milhares de impressões digitais, e dá para montar exemplos sem ninguém rotular nada:
 * - mesma pessoa: as partidas de uma conta divididas em duas metades (alternadas no tempo);
 * - pessoas diferentes: duas contas que estiveram na mesma partida (uma metade de cada).
 *
 * Com isso:
 * 1. civFactors: DESLIGADO desde a auditoria de 20/12/2026 (20 ciclos). A mediana por deus mistura o deus com quem
 *    costuma jogá-lo (jogadores fortes preferem certos deuses), e o fator acabava descontando o nível do jogador: nos 59
 *    replays do projeto o acerto da "outra metade da conta em 1º" caiu de 94% para 85%. A função fica para um cálculo
 *    futuro dentro de cada jogador (o mesmo jogador com deuses diferentes);
 * 2. groupWeights: busca, grupo a grupo, o multiplicador do peso fixo (0,5x a 2x) que mais separa os dois tipos de par
 *    (AUC) nas contas de ajuste; só vale se também separar melhor nas contas de teste, que ficam de fora;
 * 3. logistic: curva nota → chance, nos pares de teste (metade de cada tipo).
 * O grupo "deuses" fica com o peso fixo: as metades da mesma conta quase sempre têm os mesmos deuses.
 */
import {
  aggregateFingerprints,
  applyCalibration,
  CALIBRATION,
  CIV_ADJUSTED,
  combineGroups,
  currentGroupWeights,
  GROUP_IDS,
  groupSimilarities,
  mixEarly,
  type Calibration,
  type ProfileFingerprint,
  type ReplayFingerprint,
} from '@aom-parse/parser'
import type { StoredRow } from './similarity.js'

export interface CalibrationReport {
  calibration: Calibration
  accepted: boolean
  positives: number
  negatives: number
  aucFixed: number
  aucLearned: number
  civs: number
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

/** Fator por deus que leva a mediana de cada medida à da base. Só deuses com `minPerCiv` replays naquela medida. */
export function civFactors(prints: ReplayFingerprint[], minPerCiv = 100): Record<number, Partial<Record<string, number>>> {
  const out: Record<number, Partial<Record<string, number>>> = {}
  for (const k of CIV_ADJUSTED) {
    const all: number[] = []
    const byCiv = new Map<number, number[]>()
    for (const p of prints) {
      const v = p.features[k]
      if (typeof v !== 'number' || !(v > 0)) continue
      all.push(v)
      const list = byCiv.get(p.civId)
      if (list) list.push(v)
      else byCiv.set(p.civId, [v])
    }
    if (all.length < minPerCiv) continue
    const global = median(all)
    for (const [civ, vs] of byCiv) {
      if (vs.length < minPerCiv) continue
      const f = Math.max(0.67, Math.min(1.5, global / median(vs)))
      if (Math.abs(f - 1) < 0.02) continue
      ;(out[civ] ??= {})[k] = Math.round(f * 1000) / 1000
    }
  }
  return out
}

/** AUC: chance de um par da mesma pessoa ter nota maior que um de pessoas diferentes. */
export function auc(pos: number[], neg: number[]): number {
  const all = [...pos.map((s) => [s, 1] as const), ...neg.map((s) => [s, 0] as const)].sort((a, b) => a[0] - b[0])
  let rank = 0
  let sumPos = 0
  for (let i = 0; i < all.length; ) {
    let j = i + 1
    while (j < all.length && all[j]![0] === all[i]![0]) j++
    const avg = (rank + 1 + rank + (j - i)) / 2
    for (let k = i; k < j; k++) if (all[k]![1]) sumPos += avg
    rank += j - i
    i = j
  }
  if (!pos.length || !neg.length) return 0.5
  return (sumPos - (pos.length * (pos.length + 1)) / 2) / (pos.length * neg.length)
}

/** Curva logística (a·nota + b) por gradiente, com os dois tipos de par pesando igual. */
export function fitLogistic(pos: number[], neg: number[]): { a: number; b: number } {
  let a = 0
  let b = 0
  const wp = 0.5 / Math.max(1, pos.length)
  const wn = 0.5 / Math.max(1, neg.length)
  for (let it = 0; it < 3000; it++) {
    let ga = 0
    let gb = 0
    for (const s of pos) {
      const p = 1 / (1 + Math.exp(-(a * s + b)))
      ga += wp * (p - 1) * s
      gb += wp * (p - 1)
    }
    for (const s of neg) {
      const p = 1 / (1 + Math.exp(-(a * s + b)))
      ga += wn * p * s
      gb += wn * p
    }
    a -= 8 * ga
    b -= 8 * gb
  }
  return { a: Math.round(a * 1000) / 1000, b: Math.round(b * 1000) / 1000 }
}

/** Conta de teste ou de ajuste, fixo por id (o mesmo toda semana). */
const isTest = (id: number) => ((id * 2654435761) >>> 0) % 10 < 3

export function calibrate(rows: StoredRow[], opts = { minReplays: 6, maxReplays: 30, maxNegatives: 20000 }): CalibrationReport {
  // Sem desconto por deus (veja o item 1 no topo do arquivo).
  applyCalibration({})

  // Metades de cada conta.
  const byProfile = new Map<number, StoredRow[]>()
  for (const r of rows) {
    const list = byProfile.get(r.profile_id)
    if (list) list.push(r)
    else byProfile.set(r.profile_id, [r])
  }
  const halves = new Map<number, [ProfileFingerprint, ProfileFingerprint]>()
  for (const [id, list] of byProfile) {
    if (list.length < opts.minReplays) continue
    const recent = list.sort((a, b) => b.start - a.start).slice(0, opts.maxReplays)
    const h1 = recent.filter((_, i) => i % 2 === 0).map((r) => r.data)
    const h2 = recent.filter((_, i) => i % 2 === 1).map((r) => r.data)
    halves.set(id, [aggregateFingerprints(`${id}a`, h1), aggregateFingerprints(`${id}b`, h2)])
  }
  type Pair = { sims: (number | null)[]; early: (number | null)[] | null; same: boolean; test: boolean }
  const earlySims = (a: ProfileFingerprint, b: ProfileFingerprint) => (a.early && b.early ? groupSimilarities(a.early, b.early) : null)
  const pairs: Pair[] = []
  for (const [id, [a, b]] of halves) pairs.push({ sims: groupSimilarities(a, b), early: earlySims(a, b), same: true, test: isTest(id) })
  // Pessoas diferentes: contas na mesma partida.
  const byMatch = new Map<number, number[]>()
  for (const r of rows) if (halves.has(r.profile_id)) (byMatch.get(r.match_id) ?? byMatch.set(r.match_id, []).get(r.match_id)!).push(r.profile_id)
  const seen = new Set<string>()
  let negatives = 0
  for (const ids of byMatch.values()) {
    for (let i = 0; i < ids.length && negatives < opts.maxNegatives; i++)
      for (let j = i + 1; j < ids.length && negatives < opts.maxNegatives; j++) {
        const [x, y] = ids[i]! < ids[j]! ? [ids[i]!, ids[j]!] : [ids[j]!, ids[i]!]
        if (x === y || seen.has(`${x}:${y}`)) continue
        seen.add(`${x}:${y}`)
        // Teste só se as duas contas são de teste; ajuste só se as duas são de ajuste.
        if (isTest(x) !== isTest(y)) continue
        pairs.push({ sims: groupSimilarities(halves.get(x)![0], halves.get(y)![1]), early: earlySims(halves.get(x)![0], halves.get(y)![1]), same: false, test: isTest(x) })
        negatives++
      }
  }
  const fixed = currentGroupWeights()
  // A mesma nota do site: partida inteira misturada com os primeiros minutos (mixEarly), com os mesmos pesos nos dois.
  const pairScore = (p: Pair, w: number[]) => mixEarly(combineGroups(p.sims, w), p.early ? combineGroups(p.early, w) : null)
  const scoreAuc = (w: number[], test: boolean) => {
    const pos: number[] = []
    const neg: number[] = []
    for (const p of pairs) if (p.test === test) (p.same ? pos : neg).push(pairScore(p, w))
    return auc(pos, neg)
  }
  // Busca grupo a grupo (3 voltas), sem mexer no grupo "deuses".
  const MULTS = [0.5, 0.75, 1, 1.25, 1.5, 2]
  const w = [...fixed]
  let best = scoreAuc(w, false)
  for (let pass = 0; pass < 3; pass++)
    for (let g = 0; g < w.length; g++) {
      if (GROUP_IDS[g] === 'deuses') continue
      for (const m of MULTS) {
        const trial = [...w]
        trial[g] = fixed[g]! * m
        const a = scoreAuc(trial, false)
        if (a > best + 1e-4) ((best = a), (w[g] = trial[g]!))
      }
    }
  const aucFixed = scoreAuc(fixed, true)
  const aucLearned = scoreAuc(w, true)
  const accepted = aucLearned >= aucFixed + 0.005
  const weights = accepted ? w : fixed
  const testPos: number[] = []
  const testNeg: number[] = []
  for (const p of pairs) if (p.test) (p.same ? testPos : testNeg).push(pairScore(p, weights))
  const calibration: Calibration = {
    computedAt: new Date().toISOString().slice(0, 10),
    positives: pairs.filter((p) => p.same).length,
    negatives,
    aucFixed: Math.round(aucFixed * 1000) / 1000,
    aucLearned: Math.round(aucLearned * 1000) / 1000,
    ...(accepted
      ? { groupWeights: Object.fromEntries(GROUP_IDS.map((id, i) => [id, Math.round(weights[i]! * 100) / 100]).filter(([id]) => id !== 'deuses')) }
      : {}),
    logistic: testPos.length >= 20 && testNeg.length >= 20 ? fitLogistic(testPos, testNeg) : undefined,
  }
  applyCalibration(calibration)
  return { calibration, accepted, positives: calibration.positives!, negatives, aucFixed, aucLearned, civs: 0 }
}

/** Conteúdo de packages/parser/src/calibration.ts com a calibração nova (mantém o tipo e as funções). */
export function calibrationSource(current: string, c: Calibration): string {
  const body = `export const CALIBRATION: Calibration = ${JSON.stringify(c, null, 2)}`
  return current.replace(/export const CALIBRATION: Calibration = [\s\S]*?\n(?=\n\/\*\*|$)/, `${body}\n`)
}

export { CALIBRATION }
