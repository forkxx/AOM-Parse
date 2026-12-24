import { FINGERPRINT_VERSION, type ReplayFingerprint } from '@aom-parse/parser'
import { readerCount, startReading } from './readReplay'
import { prefetchInOrder } from './prefetch'
import { savePrints } from './savePrints'
import {
  BlockedError,
  downloadMatchReplay,
  fetchMatchRows,
  fetchStoredHistory,
  fetchWorldsEdgeRows,
  groupMatches,
  worldsEdgeAvailable,
  type Match,
} from './aomstats'

export interface AccountPrints {
  /** Impressões digitais da conta, uma por replay, mais recentes primeiro. */
  prints: ReplayFingerprint[]
  /** Nome da conta segundo as fontes (ou o do replay). */
  name: string | null
  /** Deuses aprendidos (id → nome), para os textos. */
  gods: Record<number, string>
  fromDb: number
  fromWe: number
  failed: number
}

/**
 * Junta até `want` replays de uma conta, como o Smurf Detector: primeiro os que o banco já leu, depois os do aomstats e
 * os da World's Edge (a fonte do aom.gg) para as partidas que o aomstats não tem. `skip` descarta um replay (por
 * exemplo, o próprio replay que está sendo comparado).
 */
export async function loadAccountPrints(
  profileId: number,
  want: number,
  opts: { skip?: (f: ReplayFingerprint) => boolean; onProgress?: (text: string) => void } = {},
): Promise<AccountPrints> {
  const say = opts.onProgress ?? (() => {})
  const skip = opts.skip ?? (() => false)
  say('Buscando as partidas da conta…')
  const [aom, we, stored] = await Promise.all([
    fetchMatchRows(profileId).catch((err: unknown) => (err instanceof BlockedError ? Promise.reject(err) : [])),
    fetchWorldsEdgeRows(profileId).catch(() => []),
    fetchStoredHistory(profileId, Math.max(want, 20)),
  ])
  const matches = groupMatches([...aom, ...we])
  const gods: Record<number, string> = {}
  const out: { start: number; print: ReplayFingerprint }[] = []
  const used = new Set<number>()
  const starts = new Map(matches.map((m) => [m.id, m.start] as const))
  for (const m of stored?.matches ?? []) starts.set(m.match_id, m.start)
  for (const f of stored?.fingerprints ?? []) {
    if (f.god && !/^\d+$/.test(f.god)) gods[f.civ_id] = f.god
    if (f.profile_id !== profileId || f.version !== FINGERPRINT_VERSION || skip(f.data)) continue
    out.push({ start: starts.get(f.match_id) ?? 0, print: f.data })
    used.add(f.match_id)
  }
  out.sort((x, y) => y.start - x.start)
  out.splice(want)
  const fromDb = out.length

  let available = new Set<number>()
  const absent = new Set(stored?.absent)
  const missing = matches.filter((m) => !used.has(m.id) && !m.replays.length && !absent.has(m.id)).slice(0, 30)
  if (out.length < want && missing.length) available = await worldsEdgeAvailable(missing.map((m) => m.id), undefined, profileId).catch(() => new Set<number>())
  const todo = matches.filter((m: Match) => !used.has(m.id) && (m.replays.length > 0 || available.has(m.id)))
  let fromWe = 0
  let failed = 0
  // Baixa e lê os próximos (um Worker por leitor do aparelho) enquanto o atual é usado.
  const fetchAndRead = async (x: Match) => {
    const d = await downloadMatchReplay(x)
    return { from: d.from, lite: startReading(d.bytes) }
  }
  for await (const { item: m, result, error } of prefetchInOrder(todo, fetchAndRead, { ahead: readerCount() + 1, stop: () => out.length >= want })) {
    if (out.length >= want) break
    say(`Lendo replays da conta: ${out.length} de ${want}…`)
    try {
      if (error) throw error
      const { lite, from } = result!
      const replay = await lite
      for (const p of replay.players) {
        const god = m.players.find((x) => x.profileId === p.profileId && x.fromAomstats !== false)?.god
        if (god && !/^\d+$/.test(god)) gods[p.civId] = god
      }
      const prints = replay.prints
      void savePrints(replay, m.start, m.id, prints)
      const mine = prints.find((f) => f.profileId === profileId)
      if (!mine || skip(mine)) continue
      out.push({ start: m.start, print: mine })
      if (from === 'worldsedge') fromWe++
    } catch (err) {
      failed++
      if (err instanceof BlockedError) break
    }
  }
  const name = matches.flatMap((m) => m.players).find((p) => p.profileId === profileId)?.name ?? out[0]?.print.name ?? null
  return { prints: out.sort((x, y) => y.start - x.start).map((x) => x.print), name, gods, fromDb, fromWe, failed }
}
