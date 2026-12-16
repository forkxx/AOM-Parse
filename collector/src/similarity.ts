/**
 * Cálculo diário do Smurf Detector pelo banco (docs/analise-pelo-banco.md): agrega as impressões digitais guardadas
 * por conta e compara todas as contas entre si, com o mesmo código do site. Gera o SQL que substitui as tabelas
 * `profiles` e `similar`.
 */
import {
  aggregateFingerprints,
  compareProfiles,
  estimateRegion,
  hotkeyFeatures,
  type HotkeyFeatures,
  selfSimilarity,
  type ProfileFingerprint,
  type RegionEstimate,
  type ReplayFingerprint,
} from '@aom-parse/parser'

export interface StoredRow {
  match_id: number
  profile_id: number
  start: number
  upload: boolean
  data: ReplayFingerprint
}

export interface ProfileRow {
  profileId: number
  name: string
  replays: number
  uploads: number
  lastMatch: number
  civs: Record<number, number>
  selfScore: number | null
}

export interface HotkeyRow {
  profileId: number
  name: string
  replays: number
  data: HotkeyFeatures
}

export interface BehaviorRow {
  profileId: number
  name: string
  replays: number
  data: ProfileFingerprint['features']
}

export interface SimilarRow {
  profileId: number
  rank: number
  otherId: number
  score: number
  together: number
}

export interface SimilarityOptions {
  /** Partidas mínimas para entrar na comparação. */
  minReplays: number
  /** Partidas mais recentes usadas por conta. */
  maxReplays: number
  /** Quantas contas parecidas guardar por conta. */
  top: number
}

export const SIMILARITY_DEFAULTS: SimilarityOptions = { minReplays: 3, maxReplays: 30, top: 20 }

export function computeSimilarity(rows: StoredRow[], opts: SimilarityOptions = SIMILARITY_DEFAULTS) {
  const byProfile = new Map<number, StoredRow[]>()
  for (const r of rows) byProfile.set(r.profile_id, [...(byProfile.get(r.profile_id) ?? []), r])

  const profiles: ProfileRow[] = []
  const aggregated: { id: number; fp: ProfileFingerprint; matches: Set<number> }[] = []
  for (const [id, list] of byProfile) {
    const recent = list.sort((a, b) => b.start - a.start).slice(0, opts.maxReplays)
    // aggregateFingerprints usa o nome da última da lista: a mais recente fica por último.
    const fp = aggregateFingerprints(String(id), recent.map((r) => r.data).reverse())
    const civs: Record<number, number> = {}
    for (const [civ, count] of fp.civs) civs[civ] = count
    const eligible = recent.length >= opts.minReplays
    profiles.push({
      profileId: id,
      name: recent[0]!.data.name,
      replays: recent.length,
      uploads: recent.filter((r) => r.upload).length,
      lastMatch: recent[0]!.start,
      civs,
      selfScore: eligible ? selfSimilarity(fp) : null,
    })
    if (eligible) aggregated.push({ id, fp, matches: new Set(recent.map((r) => r.match_id)) })
  }

  const best = new Map<number, { otherId: number; score: number; together: number }[]>()
  const push = (id: number, item: { otherId: number; score: number; together: number }) => {
    const list = best.get(id) ?? []
    list.push(item)
    if (list.length > opts.top * 2) {
      list.sort((a, b) => b.score - a.score)
      list.length = opts.top
    }
    best.set(id, list)
  }
  for (let i = 0; i < aggregated.length; i++) {
    const a = aggregated[i]!
    for (let j = i + 1; j < aggregated.length; j++) {
      const b = aggregated[j]!
      const score = compareProfiles(a.fp, b.fp).score
      let together = 0
      for (const m of a.matches) if (b.matches.has(m)) together++
      push(a.id, { otherId: b.id, score, together })
      push(b.id, { otherId: a.id, score, together })
    }
  }
  const similar: SimilarRow[] = []
  for (const [id, list] of best) {
    list.sort((a, b) => b.score - a.score)
    list.slice(0, opts.top).forEach((x, rank) => similar.push({ profileId: id, rank, ...x }))
  }
  // Padrão de hotkeys das contas comparáveis que usam grupos de controle.
  const hotkeys: HotkeyRow[] = aggregated
    .filter((a) => a.fp.features.cgAssignKeys)
    .map((a) => ({ profileId: a.id, name: a.fp.name, replays: a.matches.size, data: roundDeep(hotkeyFeatures(a.fp.features)) }))
  // Impressão digital completa (sem os deuses) das contas comparáveis, para o site comparar uma análise ao vivo.
  const behavior: BehaviorRow[] = aggregated.map((a) => ({ profileId: a.id, name: a.fp.name, replays: a.matches.size, data: roundDeep(a.fp.features, 1000) }))
  return { profiles, similar, hotkeys, behavior, compared: aggregated.length }
}

/** Arredonda números (4 casas, ou `scale`) para a lista baixada pelo site ficar pequena. */
function roundDeep<T>(x: T, scale = 10000): T {
  return JSON.parse(JSON.stringify(x, (_k, v: unknown) => (typeof v === 'number' ? Math.round(v * scale) / scale : v))) as T
}

const q = (v: string | number | null) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`)
const r4 = (x: number | null) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 10000) / 10000)

/** Comandos SQL que trocam o conteúdo de `profiles` e `similar` (cada um com até ~50 KB, para a API do D1). */
export function similaritySql(result: ReturnType<typeof computeSimilarity>, now: number): string[] {
  const out = ['DELETE FROM similar;', 'DELETE FROM profiles;', 'DELETE FROM hotkeys;', 'DELETE FROM behavior;']
  for (let i = 0; i < result.profiles.length; i += 200) {
    const chunk = result.profiles.slice(i, i + 200)
    out.push(
      `INSERT INTO profiles (profile_id, name, replays, uploads, last_match, civs, self_score, computed_at) VALUES\n${chunk
        .map((p) => `(${[p.profileId, q(p.name), p.replays, p.uploads, p.lastMatch, q(JSON.stringify(p.civs)), q(r4(p.selfScore)), now].join(', ')})`)
        .join(',\n')};`,
    )
  }
  for (let i = 0; i < result.similar.length; i += 500) {
    const chunk = result.similar.slice(i, i + 500)
    out.push(
      `INSERT INTO similar (profile_id, rank, other_id, score, together) VALUES\n${chunk
        .map((s) => `(${[s.profileId, s.rank, s.otherId, q(r4(s.score)), s.together].join(', ')})`)
        .join(',\n')};`,
    )
  }
  for (let i = 0; i < result.hotkeys.length; i += 60) {
    const chunk = result.hotkeys.slice(i, i + 60)
    out.push(
      `INSERT INTO hotkeys (profile_id, name, replays, data) VALUES\n${chunk
        .map((h) => `(${[h.profileId, q(h.name), h.replays, q(JSON.stringify(h.data))].join(', ')})`)
        .join(',\n')};`,
    )
  }
  // ~1,5 KB por conta: 25 por comando fica abaixo dos ~50 KB.
  for (let i = 0; i < result.behavior.length; i += 25) {
    const chunk = result.behavior.slice(i, i + 25)
    out.push(
      `INSERT INTO behavior (profile_id, name, replays, data) VALUES\n${chunk
        .map((h) => `(${[h.profileId, q(h.name), h.replays, q(JSON.stringify(h.data))].join(', ')})`)
        .join(',\n')};`,
    )
  }
  out.push(`INSERT OR REPLACE INTO meta (key, value) VALUES ('similarity_computed_at', '${now}');`)
  out.push(`INSERT OR REPLACE INTO meta (key, value) VALUES ('similarity_compared', '${result.compared}');`)
  return out
}

export interface RegionRow extends RegionEstimate {
  profileId: number
  country: string | null
}

/**
 * Região estimada de cada conta (servidor de cada partida × país dos outros jogadores da partida). `countries` vem do
 * dump semanal do ranking do aomstats. Usa todas as partidas guardadas da conta.
 */
export function computeRegions(rows: StoredRow[], countries: Map<number, string>): RegionRow[] {
  const byMatch = new Map<number, StoredRow[]>()
  for (const r of rows) byMatch.set(r.match_id, [...(byMatch.get(r.match_id) ?? []), r])
  const byProfile = new Map<number, { server: string | null; others: (string | null)[] }[]>()
  for (const players of byMatch.values()) {
    const server = players.find((p) => p.data.setup?.server)?.data.setup?.server ?? null
    for (const p of players) {
      const others = players.filter((o) => o.profile_id !== p.profile_id).map((o) => countries.get(o.profile_id) ?? null)
      byProfile.set(p.profile_id, [...(byProfile.get(p.profile_id) ?? []), { server, others }])
    }
  }
  return [...byProfile].map(([profileId, matches]) => {
    const country = countries.get(profileId) ?? null
    return { profileId, country, ...estimateRegion(matches, country) }
  })
}

export function regionsSql(regions: RegionRow[]): string[] {
  const out = ['DELETE FROM regions;']
  for (let i = 0; i < regions.length; i += 300) {
    const chunk = regions.slice(i, i + 300)
    out.push(
      `INSERT INTO regions (profile_id, country, flag_zone, zone, confidence, usable, informative, votes, consistent) VALUES\n${chunk
        .map(
          (r) =>
            `(${[
              r.profileId,
              q(r.country),
              q(r.flagZone),
              q(r.zone),
              q(r.confidence),
              r.usable,
              r.informative,
              q(JSON.stringify(r.votes)),
              r.consistent === null ? 'NULL' : r.consistent ? 1 : 0,
            ].join(', ')})`,
        )
        .join(',\n')};`,
    )
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------
// Gravação incremental: o D1 grátis aceita 100 mil linhas escritas por dia (cada índice conta mais uma). Apagar e
// regravar as tabelas inteiras todo dia gastava ~45 mil; agora só as linhas que mudaram são escritas.
// ---------------------------------------------------------------------------------------------------------------

type Value = string | number | null

/** Uma tabela calculada: colunas (as primeiras `pk` formam a chave primária) e as linhas novas. */
export interface TableRows {
  table: string
  cols: string[]
  pk: number
  rows: Value[][]
  /** Colunas gravadas só quando a linha muda (ex.: computed_at), fora da comparação. */
  extra?: { cols: string[]; values: Value[] }
}

/** As tabelas do cálculo diário no formato de linhas, com os mesmos arredondamentos do SQL completo. */
export function similarityTables(result: ReturnType<typeof computeSimilarity>, now: number): TableRows[] {
  return [
    {
      table: 'profiles',
      cols: ['profile_id', 'name', 'replays', 'uploads', 'last_match', 'civs', 'self_score'],
      pk: 1,
      extra: { cols: ['computed_at'], values: [now] },
      rows: result.profiles.map((p) => [p.profileId, p.name, p.replays, p.uploads, p.lastMatch, JSON.stringify(p.civs), r4(p.selfScore)]),
    },
    {
      table: 'similar',
      cols: ['profile_id', 'rank', 'other_id', 'score', 'together'],
      pk: 2,
      rows: result.similar.map((s) => [s.profileId, s.rank, s.otherId, r4(s.score), s.together]),
    },
    {
      table: 'hotkeys',
      cols: ['profile_id', 'name', 'replays', 'data'],
      pk: 1,
      rows: result.hotkeys.map((h) => [h.profileId, h.name, h.replays, JSON.stringify(h.data)]),
    },
    {
      table: 'behavior',
      cols: ['profile_id', 'name', 'replays', 'data'],
      pk: 1,
      rows: result.behavior.map((h) => [h.profileId, h.name, h.replays, JSON.stringify(h.data)]),
    },
  ]
}

export function regionTable(regions: RegionRow[]): TableRows {
  return {
    table: 'regions',
    cols: ['profile_id', 'country', 'flag_zone', 'zone', 'confidence', 'usable', 'informative', 'votes', 'consistent'],
    pk: 1,
    rows: regions.map((r) => [
      r.profileId,
      r.country,
      r.flagZone,
      r.zone,
      r.confidence,
      r.usable,
      r.informative,
      JSON.stringify(r.votes),
      r.consistent === null ? null : r.consistent ? 1 : 0,
    ]),
  }
}

/** Valor como o SQL o grava (número, texto ou NULL), para comparar com o que veio do banco. */
const norm = (v: unknown): string => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : q(String(v)))

/**
 * Comandos que levam a tabela do estado `old` (linhas lidas do banco, objetos por coluna) para `next`: INSERT ... ON
 * CONFLICT DO UPDATE só das linhas novas ou diferentes, e DELETE das chaves que sumiram. Cada comando fica abaixo de
 * ~50 KB, o limite prático da API do D1.
 */
export function diffSql(next: TableRows, old: Record<string, unknown>[]): { sql: string[]; written: number; deleted: number } {
  const key = (vals: string[]) => vals.slice(0, next.pk).join('|')
  const before = new Map<string, string>()
  for (const row of old) {
    const vals = next.cols.map((c) => norm(row[c]))
    before.set(key(vals), vals.join(','))
  }
  const changed: string[] = []
  const seen = new Set<string>()
  for (const row of next.rows) {
    const vals = row.map(norm)
    const k = key(vals)
    seen.add(k)
    const tuple = vals.join(',')
    if (before.get(k) !== tuple) changed.push(`(${[tuple, ...(next.extra?.values.map(norm) ?? [])].join(',')})`)
  }
  const gone = [...before.keys()].filter((k) => !seen.has(k))
  const sql: string[] = []
  const pkCols = next.cols.slice(0, next.pk)
  const allCols = [...next.cols, ...(next.extra?.cols ?? [])]
  const set = allCols.slice(next.pk).map((c) => `${c} = excluded.${c}`).join(', ')
  let chunk: string[] = []
  let size = 0
  const flush = () => {
    if (!chunk.length) return
    sql.push(
      `INSERT INTO ${next.table} (${allCols.join(', ')}) VALUES\n${chunk.join(',\n')}\nON CONFLICT (${pkCols.join(', ')}) DO ${set ? `UPDATE SET ${set}` : 'NOTHING'};`,
    )
    chunk = []
    size = 0
  }
  for (const t of changed) {
    if (size + t.length > 45_000) flush()
    chunk.push(t)
    size += t.length
  }
  flush()
  for (let i = 0; i < gone.length; i += 300) {
    const part = gone.slice(i, i + 300)
    if (next.pk === 1) sql.push(`DELETE FROM ${next.table} WHERE ${pkCols[0]} IN (${part.join(', ')});`)
    else sql.push(`DELETE FROM ${next.table} WHERE (${pkCols.join(', ')}) IN (VALUES ${part.map((k) => `(${k.split('|').join(', ')})`).join(', ')});`)
  }
  return { sql, written: changed.length, deleted: gone.length }
}
