import { aggregateFingerprints, compareProfiles, scoreProfiles, weightProfile, type CompareOptions, type GroupResult, type ProfileFingerprint } from '@aom-parse/parser'
import { loadBehaviorIndex, type BehaviorAccount } from './behaviorIndex'
import { SHORT_LABEL } from './smurfInsights'

/**
 * As contas pesadas do Smurf Detector. Rodam no Worker (compareWorker.ts) para a tela não travar; onde não há Worker,
 * rodam na própria página (compareClient.ts).
 */
export interface JobOptions {
  behaviorOnly?: boolean
  /** Id do perfil de pesos (undefined = Padrão). */
  weights?: string
}
const compareOptions = (o: JobOptions): CompareOptions => ({ behaviorOnly: o.behaviorOnly, profile: o.weights ? weightProfile(o.weights) : undefined })

const without = (p: ProfileFingerprint, i: number): ProfileFingerprint => ({
  ...aggregateFingerprints(
    p.key,
    p.replays.filter((_, j) => j !== i),
  ),
  name: p.name,
  profileId: p.profileId,
})

export type ScoreRange = { lo: number; hi: number; runs: number } | null

/**
 * Faixa provável da nota: refaz a comparação tirando uma partida de cada vez (de cada conta com 2 ou mais). Faixa
 * estreita é nota firme; larga quer dizer que uma partida sozinha muda muito o resultado. Null sem partidas para tirar.
 */
export function scoreRange(a: ProfileFingerprint, b: ProfileFingerprint, options: JobOptions, score: number): ScoreRange {
  const opts = compareOptions(options)
  const scores: number[] = []
  const MAX = 30
  for (const [p, other, first] of [
    [a, b, true],
    [b, a, false],
  ] as const) {
    if (p.replays.length < 2) continue
    for (let i = 0; i < Math.min(p.replays.length, MAX); i++) {
      const x = without(p, i)
      scores.push(scoreProfiles(first ? x : other, first ? other : x, opts))
    }
  }
  if (!scores.length) return null
  return { lo: Math.min(score, ...scores), hi: Math.max(score, ...scores), runs: scores.length }
}

export interface RankedAccount {
  id: number
  name: string
  replays: number
  country: string | null
  score: number
  /** Em que a conta mais se parece. */
  why?: string
}
export interface RankRequest {
  profileId: number
  /** Impressão digital da conta; sem ela, usa a que está no banco. */
  profile?: ProfileFingerprint
  weights?: string
  /** País da conta, se a página já souber (senão, o do banco). */
  country?: string | null
  /** Quantas contas por filtro. */
  limit: number
  /** Filtro "N+ replays". */
  enough: number
  why?: boolean
}
export interface RankResult {
  /** As mais parecidas de cada filtro (todas, mesmo país, outros países, com ou sem mínimo de replays), em ordem. */
  list: RankedAccount[]
  total: number
  computedAt: number | null
  /** País da conta no banco. */
  own: string | null
}

const upper = (c: string | null | undefined) => (c ? c.toUpperCase() : null)
const asProfile = (a: BehaviorAccount): ProfileFingerprint => ({ key: String(a.profileId), profileId: a.profileId, name: a.name, replays: [], civs: new Map(), features: a.features })

/** Em que a conta mais se parece: os dois hábitos com maior semelhança. */
function whyAlike(groups: GroupResult[]) {
  const top = groups
    .filter((g) => g.similarity != null && g.similarity >= 0.75)
    .sort((x, y) => (y.similarity ?? 0) - (x.similarity ?? 0))
    .slice(0, 2)
    .map((g) => (SHORT_LABEL[g.id] ?? g.label).toLowerCase())
  return top.length ? `parecido em ${top.join(' e ')}` : ''
}

/** Compara a conta com todas as do banco (sem os deuses). `progress` devolve true para desistir. */
export async function rankInDb(q: RankRequest, progress: (done: number, total: number) => boolean | Promise<boolean>): Promise<RankResult | null> {
  const { accounts, computedAt } = await loadBehaviorIndex()
  return rankAccounts(q, accounts, computedAt, progress)
}

export async function rankAccounts(
  q: RankRequest,
  accounts: BehaviorAccount[],
  computedAt: number | null,
  progress: (done: number, total: number) => boolean | Promise<boolean> = () => false,
): Promise<RankResult | null> {
  const opts = compareOptions({ behaviorOnly: true, weights: q.weights })
  const stored = accounts.find((a) => a.profileId === q.profileId)
  const me = q.profile ?? (stored && asProfile(stored))
  if (!me) throw new Error('a conta ainda não está no índice de comportamento')
  const scored: { acc: BehaviorAccount; score: number; country: string | null }[] = []
  let n = 0
  for (const acc of accounts) {
    if (n++ % 300 === 0 && (await progress(n - 1, accounts.length))) return null
    if (acc !== stored && acc.profileId !== q.profileId) scored.push({ acc, score: scoreProfiles(me, asProfile(acc), opts), country: upper(acc.country) })
  }
  scored.sort((x, y) => y.score - x.score)

  const own = upper(q.country) ?? upper(stored?.country)
  const keep = new Set<(typeof scored)[number]>()
  for (const where of [() => true, (c: string | null) => c === own, (c: string | null) => !!c && c !== own])
    for (const min of [0, q.enough]) {
      let left = q.limit
      for (const s of scored) {
        if (!where(s.country) || s.acc.replays < min) continue
        keep.add(s)
        if (--left <= 0) break
      }
    }
  const list = scored
    .filter((s) => keep.has(s))
    .map(({ acc, score, country }): RankedAccount => ({
      id: acc.profileId,
      name: acc.name,
      replays: acc.replays,
      country,
      score,
      ...(q.why ? { why: whyAlike(compareProfiles(me, asProfile(acc), undefined, opts).groups) } : {}),
    }))
  return { list, total: accounts.length, computedAt, own: upper(stored?.country) }
}
