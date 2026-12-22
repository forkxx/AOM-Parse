import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { FINGERPRINT_VERSION, PARSER_VERSION, readReplayOverview, type ReplayFingerprint } from '@aom-parse/parser'
import type { AomstatsClient, Match } from '../src/aomstats.js'
import { advanceCursor, collect, DEFAULTS, NO_REPLAY_ERROR, parseCursor, track } from '../src/collect.js'
import { insertMany, MAX_PARAMS, replayBudget, runBudget, type Db } from '../src/db.js'
import { unpackText } from '../src/pack.js'
import { latestStarts, pickReplays, type WorldsEdgeClient } from '../src/worldsedge.js'

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../../packages/parser/fixtures/${name}`, import.meta.url)))
const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')

/** SQLite em memória com a interface do D1 (e o mesmo limite de 100 parâmetros). */
function memoryDb(): Db & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:')
  raw.exec(schema)
  return {
    raw,
    async query(sql, params = []) {
      if (params.length > MAX_PARAMS) throw new Error(`too many SQL variables (${params.length})`)
      const stmt = raw.prepare(sql)
      return /^\s*(SELECT|WITH)/i.test(sql) ? (stmt.all(...params) as Record<string, unknown>[]) : (stmt.run(...params), [])
    },
  }
}

const NOW = 1_765_700_000

async function fakeMatch(id: number, file: string | null, start = NOW - 3600): Promise<Match> {
  const players = file ? (await readReplayOverview(fixture(file))).players : [{ profileId: 900, name: 'x' }]
  return {
    id,
    start,
    map: 'oasis',
    duration: 900,
    leaderboard: 1,
    players: players.map((p, i) => ({ profileId: p.profileId ?? 0, name: p.name, god: i === 0 ? 'Odin' : 'Fuxi', team: i % 2, win: i === 0 })),
    replays: file ? [file] : [],
  }
}

function fakeClient(byProfile: Record<number, Match[]>): AomstatsClient & { downloads: string[] } {
  const downloads: string[] = []
  return {
    downloads,
    async matches(id) {
      return byProfile[id] ?? []
    },
    async replay(file) {
      downloads.push(file)
      return fixture(file)
    },
  }
}

/** World's Edge falsa: `files` diz qual fixture cada partida tem. */
function fakeWe(files: Record<number, string>): WorldsEdgeClient & { lookups: number[][]; downloads: string[] } {
  const lookups: number[][] = []
  const downloads: string[] = []
  return {
    lookups,
    downloads,
    async replayFiles(ids) {
      lookups.push(ids)
      return new Map(ids.filter((id) => files[id]).map((id) => [id, { url: files[id]!, size: 1000 }]))
    },
    async download(url) {
      downloads.push(url)
      return fixture(url)
    },
  }
}

const opts = (seeds: number[], extra: Partial<Record<keyof typeof DEFAULTS, number>> = {}) => ({
  ...DEFAULTS,
  ...extra,
  seeds,
  deadline: Date.now() + 60_000,
  now: () => NOW,
})

describe('coletor', () => {
  it('não lista no aomstats as contas que a World\'s Edge mostra sem partida nova', async () => {
    const db = memoryDb()
    const m1 = await fakeMatch(1, 'oasis-odi-vs-fux.mythrec')
    const seed = m1.players[0]!.profileId
    const asked: number[] = []
    const client = fakeClient({ [seed]: [m1] })
    const base = client.matches
    client.matches = async (id) => (id === seed && asked.push(id), base(id))
    const we: WorldsEdgeClient = { ...fakeWe({}), recentStarts: async (ids) => new Map(ids.map((id) => [id, NOW - 3600])) }
    // Primeira vez: last_played desconhecido, lista no aomstats.
    await collect(db, client, { ...opts([seed]), worldsEdge: we })
    expect(asked).toEqual([seed])
    // Depois: a World's Edge diz que a última partida é a mesma já conhecida.
    const r = await collect(db, client, { ...opts([seed]), worldsEdge: we })
    expect(asked).toEqual([seed])
    expect(r.quiet).toBe(1)
    // Partida nova: volta a listar.
    await collect(db, client, { ...opts([seed]), worldsEdge: { ...we, recentStarts: async (ids) => new Map(ids.map((id) => [id, NOW])) } })
    expect(asked).toEqual([seed, seed])
  })

  it('latestStarts pega a partida mais recente de cada conta pedida', () => {
    const data = { matchHistoryStats: [
      { startgametime: 10, matchhistoryreportresults: [{ profile_id: 1 }, { profile_id: 2 }] },
      { startgametime: 30, matchhistoryreportresults: [{ profile_id: 1 }, { profile_id: 9 }] },
    ] }
    expect([...latestStarts(data, [1, 2])]).toEqual([[1, 30], [2, 10]])
  })

  it('freio de escrita: menos replays perto do limite diário do D1', () => {
    expect(replayBudget(300, null)).toBe(300)
    expect(replayBudget(300, { rowsWritten: 50_000, rowsRead: 0, at: 0 })).toBe(300)
    // Cota de leitura no fim: a coleta para e deixa o resto para o site.
    expect(replayBudget(300, { rowsWritten: 0, rowsRead: 4_200_000, at: 0 })).toBe(0)
    expect(replayBudget(300, { rowsWritten: 87_500, rowsRead: 0, at: 0 })).toBe(150)
    expect(replayBudget(300, { rowsWritten: 96_000, rowsRead: 0, at: 0 })).toBe(0)
  })

  it('guarda a impressão digital de todos os jogadores e não baixa o mesmo replay duas vezes', async () => {
    const db = memoryDb()
    const m1 = await fakeMatch(1, 'oasis-odi-vs-fux.mythrec')
    const seed = m1.players[0]!.profileId
    const client = fakeClient({ [seed]: [m1, await fakeMatch(2, null, NOW - 10 * 86400), await fakeMatch(3, null)] })

    const r1 = await collect(db, client, opts([seed]))
    expect(r1.parsed).toBe(1)
    expect(r1.fingerprints).toBe(2)
    expect(r1.noReplay).toBe(1) // a partida 2 é velha e não tem replay; a 3 é recente e pode ganhar replay depois
    expect(r1.opponentsAdded).toBe(2) // o adversário do replay e o jogador 900

    const rows = db.raw.prepare('SELECT * FROM fingerprints ORDER BY slot').all() as Record<string, unknown>[]
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.version === FINGERPRINT_VERSION)).toBe(true)
    const f = JSON.parse(unpackText(rows[0]!.data as Uint8Array)) as ReplayFingerprint
    expect(f.features.mix.length).toBeGreaterThan(0)
    expect(rows.map((r) => r.god)).toContain('Odin')
    const match = db.raw.prepare('SELECT * FROM matches WHERE match_id = 1').get() as Record<string, unknown>
    expect(match.status).toBe('parsed')
    expect(JSON.parse(unpackText(match.summary as Uint8Array)).players).toHaveLength(2)

    const r2 = await collect(db, client, opts([seed]))
    expect(r2.parsed).toBe(0)
    expect(client.downloads).toHaveLength(1)
  })

  it('respeita o limite de replays por execução, baixa 1v1 (inclusive Custom) antes de equipes e deixa o resto para depois', async () => {
    const db = memoryDb()
    const a = { ...(await fakeMatch(10, 'alfheim-2v2-gdm-zapata.mythrec', NOW - 60)), leaderboard: 2 }
    const b = { ...(await fakeMatch(11, 'tundra-fux-vs-tsu.mythrec', NOW - 7200)), leaderboard: 0 }
    const seed = 555
    const client = fakeClient({ [seed]: [a, b] })
    const r = await collect(db, client, opts([seed], { maxReplays: 1 }))
    expect(r.parsed).toBe(1)
    expect(r.pending).toBe(1)
    expect(client.downloads).toEqual(['tundra-fux-vs-tsu.mythrec'])
  })

  it('anota a partida com erro em vez de parar a coleta', async () => {
    const db = memoryDb()
    const m = await fakeMatch(20, 'oasis-odi-vs-fux.mythrec')
    const client: AomstatsClient = { matches: async () => [m], replay: async () => new Uint8Array([1, 2, 3]) }
    const r = await collect(db, client, opts([1]))
    expect(r.errors).toBe(1)
    expect((db.raw.prepare('SELECT status FROM matches').get() as { status: string }).status).toBe('error')
  })

  it('tenta de novo as partidas de 2024 que o parser antigo recusava (nó raiz BG)', async () => {
    const db = memoryDb()
    const file = 'marsh-1v1-build490745-envelope5.mythrec.gz'
    const m = await fakeMatch(30, file, NOW - 400 * 86400)
    db.raw
      .prepare(
        `INSERT INTO matches (match_id, start, map, duration, leaderboard, players, replay_file, status, error, collected_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'error', ?, ?)`,
      )
      .run(m.id, m.start, m.map, m.duration, m.leaderboard, JSON.stringify(m.players), file, 'Esperado nó raiz "BG", encontrado ""', NOW - 86400)
    const client = fakeClient({})
    const r = await collect(db, client, opts([]))
    expect(r.parsed).toBe(1)
    expect(r.fingerprints).toBe(2)
    expect((db.raw.prepare('SELECT status FROM matches WHERE match_id = 30').get() as { status: string }).status).toBe('parsed')
  })

  it('não rebaixa uma conta semente ou do site para adversário', async () => {
    const db = memoryDb()
    await track(db, [7], 'site', NOW)
    await track(db, [7, 8], 'opponent', NOW)
    await track(db, [8], 'site', NOW)
    await track(db, [7], 'seed', NOW)
    const rows = db.raw.prepare('SELECT profile_id, source FROM tracked ORDER BY profile_id').all()
    expect(rows).toEqual([
      { profile_id: 7, source: 'seed' },
      { profile_id: 8, source: 'site' },
    ])
  })

  it('insertMany divide em lotes de até 100 parâmetros', async () => {
    const db = memoryDb()
    db.raw.exec('CREATE TABLE t (a, b, c)')
    await insertMany(db, 'INSERT INTO t (a, b, c) VALUES', Array.from({ length: 250 }, (_, i) => [i, i, i]))
    expect((db.raw.prepare('SELECT COUNT(*) AS n FROM t').get() as { n: number }).n).toBe(250)
  })

  it("procura na World's Edge as partidas sem replay no aomstats (Custom, acima de 10 MB) e as antigas sem replay", async () => {
    const db = memoryDb()
    const custom = { ...(await fakeMatch(30, 'oasis-odi-vs-fux.mythrec', NOW - 3 * 86400)), leaderboard: 0, replays: [] }
    const gone = { ...(await fakeMatch(31, null, NOW - 3 * 86400)) }
    const recent = await fakeMatch(32, null)
    const seed = custom.players[0]!.profileId
    // Partida antiga gravada como "sem replay" antes da World's Edge (erro vazio).
    const old = await fakeMatch(33, 'tundra-fux-vs-tsu.mythrec', NOW - 60 * 86400)
    db.raw
      .prepare("INSERT INTO matches (match_id, start, map, duration, leaderboard, players, status, collected_at) VALUES (?, ?, 'tundra', 900, 1, ?, 'no_replay', ?)")
      .run(33, old.start, JSON.stringify(old.players), NOW - 86400)
    const we = fakeWe({ 30: 'oasis-odi-vs-fux.mythrec', 33: 'tundra-fux-vs-tsu.mythrec' })
    const r = await collect(db, fakeClient({ [seed]: [custom, gone, recent] }), { ...opts([seed]), worldsEdge: we })
    expect(r.parsed).toBe(2)
    expect(r.worldsEdge).toBe(2)
    expect(r.noReplay).toBe(1)
    expect(we.lookups).toHaveLength(1) // uma consulta para as quatro partidas
    const status = Object.fromEntries(
      (db.raw.prepare('SELECT match_id, status, error, replay_file FROM matches').all() as Record<string, unknown>[]).map((m) => [m.match_id, m]),
    )
    expect(status[30]).toMatchObject({ status: 'parsed', replay_file: 'worldsedge' })
    expect(status[31]).toMatchObject({ status: 'no_replay', error: NO_REPLAY_ERROR })
    expect(status[32]).toBeUndefined() // recente: pode ganhar replay depois
    expect(status[33]).toMatchObject({ status: 'parsed' })

    // Na próxima execução, nada é procurado de novo além da partida recente.
    const r2 = await collect(db, fakeClient({ [seed]: [custom, gone, recent] }), { ...opts([seed]), worldsEdge: we })
    expect(r2.parsed).toBe(0)
    expect(we.lookups.at(-1)).toEqual([32])
  })

  it("usa a World's Edge quando o aomstats já apagou o arquivo", async () => {
    const db = memoryDb()
    const m = await fakeMatch(40, 'oasis-odi-vs-fux.mythrec')
    const client: AomstatsClient = {
      matches: async () => [m],
      replay: async () => {
        throw new Error('aomstats.io respondeu 404')
      },
    }
    const r = await collect(db, client, { ...opts([1]), worldsEdge: fakeWe({ 40: 'oasis-odi-vs-fux.mythrec' }) })
    expect(r).toMatchObject({ parsed: 1, errors: 0, worldsEdge: 1 })
  })

  it("pickReplays fica com o maior arquivo de cada partida e ignora quem não enviou", () => {
    const m = pickReplays({
      replayFiles: [
        { matchhistory_id: 1, url: 'a', size: -1 },
        { matchhistory_id: 1, url: 'b', size: 500 },
        { matchhistory_id: 1, url: 'c', size: 700 },
        { matchhistory_id: 2, url: 'd', size: -1 },
      ],
    })
    expect([...m.entries()]).toEqual([[1, { url: 'c', size: 700 }]])
  })

  it('processa de novo as partidas lidas por uma versão do parser com erro no build delas', async () => {
    const db = memoryDb()
    const old = await fakeMatch(50, 'kii-afim-3v3-build595758.mythrec', NOW - 200 * 86400)
    const lost = await fakeMatch(51, 'kii-afim-3v3-build595758.mythrec', NOW - 210 * 86400)
    const insert = db.raw.prepare(
      "INSERT INTO matches (match_id, start, map, duration, leaderboard, players, replay_file, status, build, collected_at) VALUES (?, ?, 'x', 900, 2, ?, 'worldsedge', 'parsed', ?, ?)",
    )
    insert.run(50, old.start, JSON.stringify(old.players), 595758, NOW - 86400)
    insert.run(51, lost.start, JSON.stringify(lost.players), 595758, NOW - 86400)
    // Build novo: a correção da versão 2 não o afeta, mas a versão 3 (novas medidas) reprocessa todos os builds.
    insert.run(52, lost.start, JSON.stringify(lost.players), 650000, NOW - 86400)
    db.raw.exec("INSERT INTO fingerprints (match_id, slot, profile_id, name, version, data) VALUES (50, 99, 1, 'velho', 1, '{}')")
    const we = fakeWe({ 50: 'kii-afim-3v3-build595758.mythrec' })
    const r = await collect(db, fakeClient({}), { ...opts([]), worldsEdge: we })
    expect(r.reparsed).toBe(1)
    expect([...we.lookups[0]!].sort()).toEqual([50, 51, 52])
    const slots = db.raw.prepare('SELECT slot FROM fingerprints WHERE match_id = 50').all() as { slot: number }[]
    expect(slots.length).toBeGreaterThan(1)
    expect(slots.map((x) => x.slot)).not.toContain(99)
    const parser = db.raw.prepare('SELECT match_id, version, note FROM match_parser ORDER BY match_id').all()
    expect(parser).toMatchObject([
      { match_id: 50, version: PARSER_VERSION, note: null },
      { match_id: 51, version: 1, note: 'Sem replay para reprocessar em nenhuma fonte' },
      { match_id: 52, version: 1, note: 'Sem replay para reprocessar em nenhuma fonte' },
    ])
    expect((db.raw.prepare('SELECT status FROM matches WHERE match_id = 51').get() as { status: string }).status).toBe('parsed')

    const r2 = await collect(db, fakeClient({}), { ...opts([]), worldsEdge: we })
    expect(r2.reparsed).toBe(0)
    expect(we.lookups).toHaveLength(1)
  })

  it('reprocessa aos poucos pelo cursor e para de consultar quando acaba', async () => {
    const db = memoryDb()
    const base = await fakeMatch(70, 'kii-afim-3v3-build595758.mythrec', NOW - 100 * 86400)
    const insert = db.raw.prepare(
      "INSERT INTO matches (match_id, start, map, duration, leaderboard, players, replay_file, status, build, collected_at) VALUES (?, ?, 'x', 900, 2, ?, 'worldsedge', 'parsed', 650000, ?)",
    )
    for (const [id, days] of [[70, 100], [71, 101], [72, 102]] as const) insert.run(id, NOW - days * 86400, JSON.stringify(base.players), NOW - 86400)
    const we = fakeWe({ 70: 'kii-afim-3v3-build595758.mythrec', 71: 'kii-afim-3v3-build595758.mythrec', 72: 'kii-afim-3v3-build595758.mythrec' })
    const scans: string[] = []
    const spy: Db = {
      query(sql, params) {
        if (sql.includes('LEFT JOIN match_parser')) scans.push(String(params?.[0]))
        return db.query(sql, params)
      },
    }
    const run = () => collect(spy, fakeClient({}), { ...opts([], { reparse: 2 }), worldsEdge: we })
    expect((await run()).reparsed).toBe(2)
    expect((await run()).reparsed).toBe(1)
    expect((await run()).reparsed).toBe(0)
    // A quarta execução nem consulta: o cursor está marcado como concluído para esta versão do parser.
    expect((await run()).reparsed).toBe(0)
    expect(scans).toHaveLength(3)
    expect(Number(scans[1])).toBe(NOW - 101 * 86400)
    const meta = db.raw.prepare("SELECT value FROM meta WHERE key = 'reparse_cursor'").get() as { value: string }
    expect(JSON.parse(meta.value)).toMatchObject({ version: PARSER_VERSION, done: true })
  })

  it('não lê as outras contas quando semente e site já enchem as vagas', async () => {
    const db = memoryDb()
    await track(db, [5001], 'opponent', NOW)
    const seen: string[] = []
    const spy: Db = { query: (sql, params) => (seen.push(sql), db.query(sql, params)) }
    await collect(spy, fakeClient({}), opts([1, 2], { maxProfiles: 2 }))
    expect(seen.some((q) => q.includes("source NOT IN ('seed', 'site')"))).toBe(false)
    seen.length = 0
    await collect(spy, fakeClient({}), opts([1, 2], { maxProfiles: 3 }))
    expect(seen.some((q) => q.includes("source NOT IN ('seed', 'site')"))).toBe(true)
  })

  it('para de baixar replays ao chegar no teto de leitura/escrita da execução', async () => {
    const db = memoryDb()
    const a = await fakeMatch(80, 'oasis-odi-vs-fux.mythrec', NOW - 3600)
    const b = await fakeMatch(81, 'oasis-odi-vs-fux.mythrec', NOW - 7200)
    let written = 0
    const metered: Db = {
      async query(sql, params) {
        if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) written += 10
        return db.query(sql, params)
      },
      spent: () => ({ rowsRead: 0, rowsWritten: written }),
    }
    const client = fakeClient({ 1: [a, b] })
    const r = await collect(metered, client, { ...opts([1]), ioBudget: { rowsRead: Infinity, rowsWritten: 100 } })
    expect(r.overBudget).toBe(true)
    expect(r.parsed).toBe(1)
    expect(r.pending).toBe(1)
    expect(runBudget(null).rowsWritten).toBe(Infinity)
    expect(runBudget({ rowsRead: 4_100_000, rowsWritten: 96_000, at: 0 })).toEqual({ rowsRead: 0, rowsWritten: 0 })
  })

  it('o cursor do reprocessamento não passa de uma partida que ficou para a próxima execução', () => {
    const c = { version: PARSER_VERSION, before: null, done: false }
    const rows = [
      { id: 1, start: 300, queued: true },
      { id: 2, start: 200, queued: false },
      { id: 3, start: 100, queued: true },
    ]
    expect(advanceCursor(c, rows, new Set([1])).before).toBe(200)
    expect(advanceCursor(c, rows, new Set()).before).toBe(null)
    expect(advanceCursor(c, rows, new Set([1, 3])).before).toBe(100)
    expect(parseCursor(JSON.stringify({ version: PARSER_VERSION - 1, before: 5, done: true }))).toEqual(c)
  })

  it("prefere a World's Edge ao aomstats e pede link novo quando o antigo expirou", async () => {
    const db = memoryDb()
    const m = await fakeMatch(60, 'oasis-odi-vs-fux.mythrec')
    const client = fakeClient({ 1: [m] })
    const we = fakeWe({ 60: 'oasis-odi-vs-fux.mythrec' })
    let first = true
    const download = we.download
    we.download = async (url) => {
      if (first) {
        first = false
        throw new Error("World's Edge respondeu 403")
      }
      return download(url)
    }
    const r = await collect(db, client, { ...opts([1]), worldsEdge: we })
    expect(r).toMatchObject({ parsed: 1, errors: 0, worldsEdge: 1 })
    expect(client.downloads).toEqual([])
    expect(we.lookups).toEqual([[60], [60]])
  })
})
