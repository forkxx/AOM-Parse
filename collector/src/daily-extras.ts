/** Extras do cálculo diário: pares mais suspeitos da base e leitura dos replays por versão do jogo. */
import { samePersonChance } from '@aom-parse/parser'
import type { Db } from './db.js'
import type { computeSimilarity } from './similarity.js'

export interface SuspiciousPair {
  a: number
  b: number
  nameA: string
  nameB: string
  replaysA: number
  replaysB: number
  score: number
  /** Chance de ser a mesma pessoa (samePersonChance), ou null quando a nota saiu sem constância. */
  chance: number | null
}

/**
 * Os pares de nota mais alta do banco inteiro (cada par uma vez), entre contas com pelo menos `minReplays` partidas e
 * que nunca estiveram na mesma partida (quem joga junto é outra pessoa, ou está manipulando rating: aparece na
 * comparação, mas não aqui).
 */
export function suspiciousPairs(result: ReturnType<typeof computeSimilarity>, n = 50, minReplays = 5): SuspiciousPair[] {
  const prof = new Map(result.profiles.map((p) => [p.profileId, p]))
  const constancy = new Set(result.behavior.filter((b) => b.data.constancy).map((b) => b.profileId))
  const seen = new Set<string>()
  const out: SuspiciousPair[] = []
  for (const s of [...result.similar].sort((x, y) => y.score - x.score)) {
    if (s.together > 0) continue
    const key = s.profileId < s.otherId ? `${s.profileId}:${s.otherId}` : `${s.otherId}:${s.profileId}`
    if (seen.has(key)) continue
    seen.add(key)
    const a = prof.get(s.profileId)
    const b = prof.get(s.otherId)
    if (!a || !b || a.replays < minReplays || b.replays < minReplays) continue
    out.push({ a: a.profileId, b: b.profileId, nameA: a.name, nameB: b.name, replaysA: a.replays, replaysB: b.replays, score: Math.round(s.score * 1000) / 1000, chance: constancy.has(a.profileId) && constancy.has(b.profileId) ? Math.round(samePersonChance(s.score) * 1000) / 1000 : null })
    if (out.length >= n) break
  }
  return out
}

export interface BuildHealth {
  computedAt: number
  builds: { build: number; total: number; errors: number }[]
  alarms: { build: number; total: number; errors: number; firstError: string | null; examples: number[] }[]
}

/** Janela do alarme de patch novo. */
export const BUILD_WINDOW_SECS = 7 * 86400

/**
 * Replays lidos e com erro por versão do jogo nos últimos 7 dias. Um build com pelo menos 10 replays e mais de 20% de
 * erros vira alarme: quase sempre é um patch que mudou o formato dos comandos.
 */
export async function buildHealth(db: Db, now: number, minTotal = 10, maxErrorFrac = 0.2): Promise<BuildHealth> {
  const since = now - BUILD_WINDOW_SECS
  const counts = await db.query(
    // Pelo índice de start (partidas jogadas nas últimas 2 semanas), sem varrer a tabela inteira: um patch novo só
    // aparece em partidas recentes, e as antigas que o coletor ainda reprocessa não dizem nada sobre ele.
    `SELECT build, status, COUNT(*) AS n FROM matches
     WHERE start > ? AND collected_at > ? AND build IS NOT NULL AND status IN ('parsed', 'error') GROUP BY build, status`,
    [since - BUILD_WINDOW_SECS, since],
  )
  const by = new Map<number, { total: number; errors: number }>()
  for (const r of counts) {
    const b = Number(r.build)
    const cur = by.get(b) ?? { total: 0, errors: 0 }
    cur.total += Number(r.n)
    if (r.status === 'error') cur.errors += Number(r.n)
    by.set(b, cur)
  }
  const builds = [...by].map(([build, c]) => ({ build, ...c })).sort((x, y) => y.build - x.build)
  const bad = builds.filter((b) => b.total >= minTotal && b.errors / b.total > maxErrorFrac)
  const alarms: BuildHealth['alarms'] = []
  for (const b of bad) {
    const ex = await db.query(
      `SELECT match_id, error FROM matches WHERE status = 'error' AND collected_at > ? AND build = ? ORDER BY collected_at DESC LIMIT 3`,
      [since, b.build],
    )
    alarms.push({ ...b, firstError: ex[0]?.error ? String(ex[0].error).slice(0, 200) : null, examples: ex.map((e) => Number(e.match_id)) })
  }
  return { computedAt: now, builds: builds.slice(0, 12), alarms }
}
