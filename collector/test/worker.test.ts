import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error: o Worker é JavaScript puro, sem tipos.
import worker from '../../proxy/aomstats-worker.js'
import { collect, DEFAULTS } from '../src/collect.js'
import type { Db } from '../src/db.js'
import type { Match } from '../src/aomstats.js'
import { readReplayOverview } from '@aom-parse/parser'

const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8') + readFileSync(new URL('../schema-prints.sql', import.meta.url), 'utf8')
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../../packages/parser/fixtures/${name}`, import.meta.url)))

/** Imitação do binding D1 do Worker sobre SQLite. */
function d1Binding(raw: DatabaseSync) {
  return {
    async batch(stmts: { all: () => Promise<unknown> }[]) {
      return Promise.all(stmts.map((s) => s.all()))
    },
    prepare(sql: string) {
      let params: unknown[] = []
      const stmt = {
        bind: (...p: unknown[]) => ((params = p), stmt),
        all: async () => ({ results: raw.prepare(sql).all(...(params as never[])) }),
        first: async () => raw.prepare(sql).get(...(params as never[])) ?? null,
        run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...(params as never[])).changes) } }),
      }
      return stmt
    },
  }
}

const PASSWORD = 'senha de teste'
const sha = (t: string) => createHash('sha256').update(t).digest('hex')
/** Leitura de relatório com a senha certa. */
const read = (url: string, password = PASSWORD) => new Request(url, { headers: { Authorization: `Bearer ${sha(`relatorios:${password}`)}` } })

describe('Worker /history', () => {
  it('devolve as impressões digitais guardadas e aceita pedidos de acompanhamento', async () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(schema)
    const db: Db = {
      async query(sql, params = []) {
        const s = raw.prepare(sql)
        return /^\s*SELECT/i.test(sql) ? (s.all(...params) as Record<string, unknown>[]) : (s.run(...params), [])
      },
    }
    const players = (await readReplayOverview(fixture('oasis-odi-vs-fux.mythrec'))).players
    const m: Match = {
      id: 42,
      start: 1_765_000_000,
      map: 'oasis',
      duration: 900,
      leaderboard: 1,
      players: players.map((p) => ({ profileId: p.profileId!, name: p.name, god: 'Odin', team: 0, win: null })),
      replays: ['oasis-odi-vs-fux.mythrec'],
    }
    const id = players[0]!.profileId!
    await collect(db, { matches: async () => [m], replay: async (f) => fixture(f) }, { ...DEFAULTS, seeds: [id], deadline: Date.now() + 60_000 })

    const env = { DB: d1Binding(raw) }
    const res = await worker.fetch(new Request(`https://x/history/profile/${id}`), env)
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
    const body = await res.json()
    expect(body.matches).toHaveLength(1)
    expect(body.matches[0].players[0].god).toBe('Odin')
    expect(body.fingerprints).toHaveLength(2)
    expect(body.fingerprints[0].data.features.mix.length).toBeGreaterThan(0)
    expect(body.tracked.source).toBe('seed')

    raw.prepare("INSERT INTO runs (started_at, finished_at, status, parsed) VALUES (1, 2, 'ok', 1)").run()
    const col = await (await worker.fetch(new Request('https://x/history/collector'), env)).json()
    expect(col.totals).toMatchObject({ replays: 1, fingerprints: 2, players: 2 })
    expect(col.sources).toContainEqual({ source: 'seed', accounts: 1, checked: 1, with_data: 1 })
    expect(col.sources.find((s: { source: string }) => s.source === 'opponent')).toMatchObject({ accounts: 1, with_data: 1 })
    expect(col.runs[0]).toMatchObject({ status: 'ok', parsed: 1 })

    const stats = await (await worker.fetch(new Request('https://x/history/stats'), env)).json()
    expect(stats).toMatchObject({ replays: 1, fingerprints: 2, players: 2 })

    // Com os totais guardados pelo coletor, o Worker não varre as tabelas e devolve o mesmo resultado.
    const { saveTotals } = await import('../src/totals.js')
    await saveTotals(db, [db], 5, { rowsWritten: 10, rowsRead: 20, at: 5 })
    const col2 = await (await worker.fetch(new Request('https://x/history/collector'), env)).json()
    expect(col2.totals).toMatchObject({ replays: 1, fingerprints: 2, players: 2 })
    expect(col2.sources).toEqual(col.sources)
    expect(col2.usage).toEqual({ rowsWritten: 10, rowsRead: 20, at: 5 })
    const stats2 = await (await worker.fetch(new Request('https://x/history/stats'), env)).json()
    expect(stats2).toMatchObject({ replays: 1, fingerprints: 2, players: 2 })

    // Nas coletas seguintes do mesmo dia, os totais só somam o que a execução fez (sem varrer as tabelas de novo).
    const delta = { parsed: 4, reparsed: 1, fingerprints: 8, noReplay: 2, errors: 1, opponentsAdded: 5 }
    expect(await saveTotals(db, [db], 100, null, delta)).toBe('delta')
    const col3 = await (await worker.fetch(new Request('https://x/history/collector'), env)).json()
    expect(col3.totals).toMatchObject({ replays: 4, fingerprints: 8, players: 2, last_collected: 100 })
    // Um dia depois da última recontagem, recontagem completa.
    expect(await saveTotals(db, [db], 5 + 86400, null, delta)).toBe('full')
    const col4 = await (await worker.fetch(new Request('https://x/history/collector'), env)).json()
    expect(col4.totals).toMatchObject({ replays: 1, fingerprints: 2 })

    const opponent = players[1]!.profileId!
    expect((await worker.fetch(new Request(`https://x/history/track/${opponent}`, { method: 'POST' }), env)).status).toBe(200)
    await worker.fetch(new Request('https://x/history/track/123', { method: 'POST' }), env)
    await worker.fetch(new Request(`https://x/history/track/${id}`, { method: 'POST' }), env)
    const rows = raw.prepare('SELECT profile_id, source FROM tracked ORDER BY profile_id').all()
    expect(rows).toContainEqual({ profile_id: opponent, source: 'site' })
    expect(rows).toContainEqual({ profile_id: 123, source: 'site' })
    expect(rows).toContainEqual({ profile_id: id, source: 'seed' })

    expect((await worker.fetch(new Request('https://x/history/profile/abc'), env)).status).toBe(404)
    expect((await worker.fetch(new Request('https://x/history/stats'), {})).status).toBe(503)
  })
  it('lista todos os nomes que a conta usou, do mais recente para o mais antigo', async () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(schema)
    raw.prepare("INSERT INTO tracked (profile_id, name, source, added_at) VALUES (7, 'Atual', 'site', 1)").run()
    const games: [number, number, string][] = [[1, 1000, 'Antigo'], [2, 2000, 'Novo'], [3, 3000, 'Novo'], [4, 1500, 'Antigo']]
    for (const [id, start, name] of games) {
      raw.prepare("INSERT INTO matches (match_id, start, players, status, collected_at) VALUES (?, ?, '[]', 'parsed', 1)").run(id, start)
      const print = raw.prepare('INSERT INTO fingerprints (match_id, slot, profile_id, name, version, data) VALUES (?, ?, ?, ?, 1, ?)')
      print.run(id, 1, 7, name, JSON.stringify({ profileId: 7, name, civId: 1 }))
      print.run(id, 2, 8, 'Outro', JSON.stringify({ profileId: 8, name: 'Outro', civId: 1 }))
    }
    const res = await worker.fetch(new Request('https://x/history/names/7'), { DB: d1Binding(raw) })
    expect(await res.json()).toEqual({
      profileId: 7,
      current: 'Atual',
      names: [
        { name: 'Novo', matches: 2, first: 2000, last: 3000 },
        { name: 'Antigo', matches: 2, first: 1000, last: 1500 },
      ],
    })
    const empty = await worker.fetch(new Request('https://x/history/names/99'), { DB: d1Binding(raw) })
    expect(await empty.json()).toEqual({ profileId: 99, current: null, names: [] })
  })

  it('salva relatórios com id pelo conteúdo e devolve o mesmo link', async () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(schema)
    const env = { DB: d1Binding(raw), REPORTS_PASSWORD: PASSWORD }
    const body = JSON.stringify({ kind: 'replay', v: 1, map: 'rm_oasis', players: [{ name: 'Zé' }] })
    const post = () =>
      worker.fetch(new Request('https://x/reports?kind=replay&title=Oasis%20%C2%B7%20Z%C3%A9', { method: 'POST', body }), env)
    const a = await (await post()).json()
    const b = await (await post()).json()
    expect(a.id).toMatch(/^[a-z0-9]{12}$/)
    expect(b.id).toBe(a.id)
    const got = await worker.fetch(read(`https://x/reports/${a.id}`), env)
    const report = await got.json()
    expect(report).toMatchObject({ id: a.id, kind: 'replay', title: 'Oasis · Zé', data: JSON.parse(body) })
    const list = await (await worker.fetch(read('https://x/reports'), env)).json()
    expect(list.reports).toHaveLength(1)
    expect(list.reports[0].data).toBeUndefined()
    expect((await worker.fetch(read('https://x/reports/aaaaaaaaaaaa'), env)).status).toBe(404)
    expect((await worker.fetch(new Request('https://x/reports?kind=x', { method: 'POST', body }), env)).status).toBe(400)
    expect((await worker.fetch(new Request('https://x/reports?kind=smurf', { method: 'POST', body: 'oi' }), env)).status).toBe(400)
  })
  it('só abre e lista relatórios com a senha', async () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(schema)
    const env = { DB: d1Binding(raw), REPORTS_PASSWORD: PASSWORD }
    const { id } = await (await worker.fetch(new Request('https://x/reports?kind=smurf', { method: 'POST', body: '{"segredo":1}' }), env)).json()
    for (const path of [`/reports/${id}`, '/reports', '/reports/check', '/reports/aaaaaaaaaaaa']) {
      for (const req of [new Request(`https://x${path}`), read(`https://x${path}`, 'outra')]) {
        const res = await worker.fetch(req, env)
        expect(res.status).toBe(401)
        expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
        expect(await res.text()).not.toContain('segredo')
      }
    }
    expect((await worker.fetch(read('https://x/reports/check'), env)).status).toBe(200)
    const ok = await worker.fetch(read(`https://x/reports/${id}`), env)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('Cache-Control')).toBe('private, no-store')
    // Sem o secret vale a senha inicial, e não uma porta aberta.
    expect((await worker.fetch(read(`https://x/reports/${id}`), { DB: env.DB })).status).toBe(401)
    // Limite de tentativas: nem a senha certa passa.
    const limited = { ...env, REPORTS_LIMIT: { limit: async () => ({ success: false }) } }
    expect((await worker.fetch(read(`https://x/reports/${id}`), limited)).status).toBe(429)
    // O navegador pergunta antes se pode mandar o cabeçalho.
    const pre = await worker.fetch(new Request('https://x/reports', { method: 'OPTIONS' }), env)
    expect(pre.headers.get('Access-Control-Allow-Headers')).toContain('Authorization')
  })
  it('aceita relatório e envio em gzip, guarda comprimido e devolve o mesmo conteúdo', async () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(schema)
    const env = { DB: d1Binding(raw), REPORTS_PASSWORD: PASSWORD }
    const report = { kind: 'smurf', v: 1, entries: Array.from({ length: 200 }, (_, i) => ({ i, name: 'jogador' })) }
    const text = JSON.stringify(report)
    const gz = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
    const { id } = await (await worker.fetch(new Request('https://x/reports?kind=smurf&gz=1', { method: 'POST', body: gz }), env)).json()
    expect(id).toMatch(/^[a-z0-9]{12}$/)
    const stored = raw.prepare('SELECT data, size FROM reports WHERE id = ?').get(id) as { data: string; size: number }
    expect(stored.data.startsWith('gz:')).toBe(true)
    expect(stored.data.length).toBeLessThan(text.length / 3)
    expect(stored.size).toBe(text.length)
    const got = await (await worker.fetch(read(`https://x/reports/${id}`), env)).json()
    expect(got.data).toEqual(report)
    // O mesmo relatório sem gzip tem o mesmo id (o id vem do conteúdo).
    expect((await (await worker.fetch(new Request('https://x/reports?kind=smurf', { method: 'POST', body: text }), env)).json()).id).toBe(id)
    // Bomba de descompressão: recusada.
    const bomb = new Uint8Array(await new Response(new Blob(['0'.repeat(7_000_000)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
    expect((await worker.fetch(new Request('https://x/reports?kind=smurf&gz=1', { method: 'POST', body: bomb }), env)).status).toBe(413)
  })
  it('busca, semelhantes e envio de replay pelo site', async () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(schema)
    const env = { DB: d1Binding(raw) }
    const { fingerprintReplay, readReplay, FINGERPRINT_VERSION } = await import('@aom-parse/parser')
    const replay = await readReplay(fixture('oasis-odi-vs-fux.mythrec'))
    const prints = fingerprintReplay(replay).map((data, i) => ({ slot: replay.players[i]!.id, data }))
    const body = JSON.stringify({ guid: replay.settings!.gameGuid, version: FINGERPRINT_VERSION, map: replay.map, fingerprints: prints })
    const up = () => worker.fetch(new Request('https://x/history/upload', { method: 'POST', body }), env)
    const first = await (await up()).json()
    expect(first.status).toBe('saved')
    expect(first.matchId).toBeLessThan(0)
    expect((await (await up()).json()).status).toBe('exists')
    expect(raw.prepare('SELECT COUNT(*) AS n FROM players').get()).toEqual({ n: 2 })
    // Um site com parser mais novo substitui o envio lido pelo parser antigo (sem versão = 1), no mesmo id.
    const newer = JSON.stringify({ ...JSON.parse(body), parser: 2 })
    const again = await (await worker.fetch(new Request('https://x/history/upload', { method: 'POST', body: newer }), env)).json()
    expect(again).toEqual({ status: 'replaced', matchId: first.matchId })
    expect(raw.prepare('SELECT COUNT(*) AS n FROM players').get()).toEqual({ n: 2 })
    expect(raw.prepare('SELECT version FROM match_parser WHERE match_id = ?').get(first.matchId)).toEqual({ version: 2 })
    expect((await (await worker.fetch(new Request('https://x/history/upload', { method: 'POST', body: newer }), env)).json()).status).toBe('exists')
    expect((await worker.fetch(new Request('https://x/history/upload', { method: 'POST', body: '{"guid":"x"}' }), env)).status).toBe(400)
    // Envio comprimido (gz=1) é lido igual.
    const zipped = new Uint8Array(await new Response(new Blob([newer]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
    expect((await (await worker.fetch(new Request('https://x/history/upload?gz=1', { method: 'POST', body: zipped }), env)).json()).status).toBe('exists')

    // A análise ao vivo manda o id da partida no jogo: o histórico da conta passa a trazer real_id.
    const live = JSON.stringify({ ...JSON.parse(newer), matchId: 4242 })
    expect((await (await worker.fetch(new Request('https://x/history/upload', { method: 'POST', body: live }), env)).json()).status).toBe('exists')
    const pid = prints[0]!.data.profileId
    const hist = await (await worker.fetch(new Request(`https://x/history/profile/${pid}?limit=500`), env)).json()
    expect(hist.matches).toHaveLength(1)
    expect(hist.matches[0]).toMatchObject({ match_id: first.matchId, real_id: 4242 })
    expect(hist.fingerprints).toHaveLength(2)

    // Antes do cálculo diário, a busca cai nas impressões digitais guardadas.
    const name = prints[0]!.data.name
    const found = await (await worker.fetch(new Request(`https://x/history/search?q=${encodeURIComponent(name.slice(0, 4))}`), env)).json()
    expect(found.results[0]).toMatchObject({ profile_id: prints[0]!.data.profileId, replays: 1 })
    expect(found.computedAt).toBeNull()

    const { computeSimilarity, similaritySql } = await import('../src/similarity.js')
    const rows = prints.map((p) => ({ match_id: first.matchId, profile_id: p.data.profileId!, start: 1, upload: true, data: p.data }))
    for (const sql of similaritySql(computeSimilarity(rows, { minReplays: 1, maxReplays: 30, top: 5 }), 77)) raw.exec(sql)
    const sim = await (await worker.fetch(new Request(`https://x/history/similar/${prints[0]!.data.profileId}`), env)).json()
    expect(sim.computedAt).toBe(77)
    expect(sim.profile).toMatchObject({ replays: 1, uploads: 1 })
    expect(sim.similar).toHaveLength(1)
    expect(sim.similar[0]).toMatchObject({ other_id: prints[1]!.data.profileId, together: 1 })
    expect(sim.region).toBeNull()

    // Padrão de hotkeys: só quem usa grupos de controle entra na lista.
    const hk = await (await worker.fetch(new Request('https://x/history/hotkeys'), env)).json()
    expect(hk.computedAt).toBe(77)
    const usesGroups = prints.filter((p) => p.data.features.cgAssignKeys).map((p) => p.data.profileId)
    expect(hk.accounts.map((a: unknown[]) => a[0]).sort()).toEqual(usesGroups.sort())
    for (const a of hk.accounts) expect(a[3].cgAssignKeys).toHaveLength(10)

    // Impressão digital completa: todas as contas comparáveis, com as medidas novas.
    const bh = await (await worker.fetch(new Request('https://x/history/behavior'), env)).json()
    expect(bh.computedAt).toBe(77)
    expect(bh.accounts.map((a: unknown[]) => a[0]).sort()).toEqual(prints.map((p) => p.data.profileId).sort())
    for (const a of bh.accounts) expect(typeof a[3].eapm).toBe('number')
    expect(bh.accounts[0][3]).toHaveProperty('eapmEarly')
    expect(bh.accounts[0]).toHaveLength(5)

    // Envio guardado no formato compacto e devolvido expandido.
    const stored = raw.prepare('SELECT data FROM prints').get() as { data: Uint8Array }
    expect(stored.data.length).toBeLessThan(JSON.stringify(prints[0]!.data).length)
    expect(hist.fingerprints[0].data.features.bigrams).toHaveLength(169)

    // Índice de comportamento em binário (pedaços base64 na tabela blobs).
    const { encodeBehaviorIndex, decodeBehaviorIndex } = await import('@aom-parse/parser')
    const { gzipSync, gunzipSync } = await import('node:zlib')
    const entries = bh.accounts.map((a: [number, string, number, never, string | null]) => ({ profileId: a[0], name: a[1], replays: a[2], features: a[3], country: a[4] }))
    const b64 = gzipSync(encodeBehaviorIndex(entries, 77)).toString('base64')
    raw.prepare("INSERT INTO blobs (name, part, data) VALUES ('behavior', 0, ?), ('behavior', 1, ?)").run(b64.slice(0, 100), b64.slice(100))
    raw.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('behavior_blob_at', '77')").run()
    const binRes = await worker.fetch(new Request('https://x/history/behavior.bin?v=77'), env)
    expect(binRes.status).toBe(200)
    expect(binRes.headers.get('Cache-Control')).toContain('immutable')
    const decoded = decodeBehaviorIndex(gunzipSync(Buffer.from(await binRes.arrayBuffer())))
    expect(decoded.entries.map((e) => e.profileId).sort()).toEqual(prints.map((p) => p.data.profileId).sort())
    expect(decoded.entries[0]!.features.eapm).toBeCloseTo(entries[0].features.eapm, 2)

    // Pares mais suspeitos (meta gravada pelo cálculo diário).
    raw.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('suspicious_pairs', ?)").run(JSON.stringify({ computedAt: 77, pairs: [{ a: 1, b: 2, nameA: 'x', nameB: 'y', replaysA: 5, replaysB: 6, score: 0.9 }] }))
    const sus = await (await worker.fetch(new Request('https://x/history/suspicious'), env)).json()
    expect(sus).toMatchObject({ computedAt: 77, behaviorVersion: '77', pairs: [{ a: 1, b: 2 }] })

    const { computeRegions, regionsSql } = await import('../src/similarity.js')
    const countries = new Map([[prints[1]!.data.profileId!, 'de']])
    const regions = computeRegions(rows.map((r) => ({ ...r, data: { ...r.data, setup: { ...r.data.setup!, server: 'brazilsouth' } } })), countries)
    for (const sql of regionsSql(regions)) raw.exec(sql)
    const sim2 = await (await worker.fetch(new Request(`https://x/history/similar/${prints[0]!.data.profileId}?v=2`), env)).json()
    expect(sim2.region).toMatchObject({ zone: 'SA', informative: 1, confidence: 'baixa', votes: { SA: 1 }, consistent: null })
    const prof = await (await worker.fetch(new Request(`https://x/history/profile/${prints[0]!.data.profileId}`), env)).json()
    expect(prof.region.zone).toBe('SA')
    const byId = await (await worker.fetch(new Request(`https://x/history/search?q=${prints[1]!.data.profileId}`), env)).json()
    expect(byId.results).toHaveLength(1)
  })

  it("repassa os replays da World's Edge (o navegador não tem CORS no Azure Blob)", async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', async (u: string) => {
      calls.push(String(u))
      if (String(u).includes('getReplayFiles'))
        return new Response(
          JSON.stringify({
            result: { code: 0 },
            replayFiles: [
              { matchhistory_id: 5, url: 'https://abc.blob.core.windows.net/a', size: 10000 },
              { matchhistory_id: 5, url: 'https://abc.blob.core.windows.net/b', size: 20000 },
              { matchhistory_id: 6, url: 'https://abc.blob.core.windows.net/c', size: -1 },
              { matchhistory_id: 7, url: 'https://evil.example/x', size: 30000 },
              // Envio do jogo que falhou: 24 bytes (gzip de 4 bytes vazios), não é replay.
              { matchhistory_id: 8, url: 'https://abc.blob.core.windows.net/d', size: 24 },
            ],
          }),
        )
      return new Response(new Uint8Array([1, 2, 3]))
    })
    try {
      const env = { DB: d1Binding(new DatabaseSync(':memory:')) }
      const list = await worker.fetch(new Request('https://x/history/we/replays?ids=5,6,7,8'), env)
      expect(await list.json()).toEqual({ available: { 5: 20000 } })
      const file = await worker.fetch(new Request('https://x/history/we/replay/5'), env)
      expect(file.headers.get('Access-Control-Allow-Origin')).toBe('*')
      expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([1, 2, 3])
      expect(calls.at(-1)).toBe('https://abc.blob.core.windows.net/b')
      expect((await worker.fetch(new Request('https://x/history/we/replay/6'), env)).status).toBe(404)
      expect((await worker.fetch(new Request('https://x/history/we/replay/8'), env)).status).toBe(404)
      expect((await worker.fetch(new Request('https://x/history/we/replays?ids='), env)).status).toBe(400)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("lembra as partidas antigas sem replay na World's Edge e completa o histórico a partir de uma data", async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (u: string) => {
      const ids = JSON.parse(decodeURIComponent(String(u).split('matchIDs=')[1]!)) as number[]
      asked.push(ids.join())
      if (ids.includes(130)) return new Response('não', { status: 400 })
      return new Response(JSON.stringify({ replayFiles: ids.filter((i) => i === 105).map((i) => ({ matchhistory_id: i, url: 'https://abc.blob.core.windows.net/a', size: 20000 })) }))
    })
    try {
      const raw = new DatabaseSync(':memory:')
      raw.exec(schema)
      const now = Math.floor(Date.now() / 1000)
      const match = raw.prepare("INSERT INTO matches (match_id, start, players, status, collected_at) VALUES (?, ?, '[]', 'parsed', 1)")
      match.run(150, now - 8 * 86400)
      match.run(200, now - 86400)
      const env = { DB: d1Binding(raw) }
      // 101 a 130: 105 tem replay, e o último lote (121 a 130) falha. 180 é recente demais para lembrar.
      const ids = [180, ...Array.from({ length: 30 }, (_, i) => 101 + i)]
      const ask = async (profile: number) => (await worker.fetch(new Request(`https://x/history/we/replays?profile=${profile}&ids=${ids}`), env)).json()
      expect((await ask(7)).available).toEqual({ 105: 20000 })
      // Conta que ninguém acompanha: responde, mas não grava.
      expect(raw.prepare('SELECT COUNT(*) AS n FROM we_absent').get()).toEqual({ n: 0 })
      raw.prepare("INSERT INTO tracked (profile_id, source, added_at) VALUES (7, 'site', 1)").run()
      const { failed } = await ask(7)
      expect(failed).toEqual([130])
      const profile = await (await worker.fetch(new Request('https://x/history/profile/7?limit=1000'), env)).json()
      expect(profile.absent).toHaveLength(28)
      expect(profile.absent).not.toContain(105)
      expect(profile.absent).not.toContain(130)
      expect(profile.absent).not.toContain(180)
      expect(asked).toHaveLength(8)
      expect((await worker.fetch(new Request(`https://x/history/we/replays?ids=${ids}`), env)).status).toBe(400)

      // after: só as partidas novas, com a lista de todas as guardadas.
      const player = raw.prepare('INSERT INTO players (profile_id, start, match_id) VALUES (7, ?, ?)')
      player.run(now - 8 * 86400, 150)
      player.run(now - 86400, 200)
      const part = await (await worker.fetch(new Request(`https://x/history/profile/7?limit=1000&after=${now - 2 * 86400}`), { ...env, P1: env.DB })).json()
      expect(part.matches.map((m: { match_id: number }) => m.match_id)).toEqual([200])
      expect(part.ids).toEqual([200, 150])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('aceita relatório maior que 1,8 MB quando ele cabe comprimido', async () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(schema)
    const env = { DB: d1Binding(raw), REPORTS_PASSWORD: PASSWORD }
    const text = JSON.stringify({ kind: 'smurf', nome: 'Zé', entries: Array.from({ length: 60_000 }, (_, i) => ({ i, name: 'jogador', x: 'aaaaaa' })) })
    expect(text.length).toBeGreaterThan(2_000_000)
    const gz = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
    const { id } = await (await worker.fetch(new Request('https://x/reports?kind=smurf&gz=1', { method: 'POST', body: gz }), env)).json()
    const got = await (await worker.fetch(read(`https://x/reports/${id}`), env)).json()
    expect(got.data).toEqual(JSON.parse(text))
    // Sem gzip continua o limite da linha do banco.
    expect((await worker.fetch(new Request('https://x/reports?kind=smurf', { method: 'POST', body: text }), env)).status).toBe(413)
  })

  it("responde 502 com o motivo quando a World's Edge falha, depois de tentar de novo", async () => {
    let calls = 0
    vi.stubGlobal('fetch', async () => {
      calls++
      return new Response('busy', { status: 503 })
    })
    vi.stubGlobal('setTimeout', (fn: () => void) => {
      fn()
      return 0
    })
    try {
      const env = { DB: d1Binding(new DatabaseSync(':memory:')) }
      const list = await worker.fetch(new Request('https://x/history/we/replays?ids=5,6'), env)
      expect(list.status).toBe(502)
      expect((await list.json()).error).toContain('503')
      expect(calls).toBe(4)
      expect((await worker.fetch(new Request('https://x/history/we/replay/5'), env)).status).toBe(502)
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('guarda na borda as listas do banco e serve sem consultar o D1 de novo', async () => {
    const store = new Map<string, Response>()
    vi.stubGlobal('caches', {
      default: {
        match: async (r: Request) => store.get(r.url)?.clone(),
        put: async (r: Request, res: Response) => void store.set(r.url, res),
      },
    })
    try {
      const raw = new DatabaseSync(':memory:')
      raw.exec(schema)
      let queries = 0
      const binding = d1Binding(raw)
      const env = { DB: { ...binding, prepare: (sql: string) => (queries++, binding.prepare(sql)) } }
      // Vazia (cálculo sendo refeito), a lista não fica na borda: o próximo pedido consulta o D1 de novo.
      const empty = await worker.fetch(new Request('https://x/history/behavior'), env)
      expect(await empty.json()).toMatchObject({ accounts: [] })
      expect(store.size).toBe(0)
      raw.exec(`INSERT INTO behavior (profile_id, name, replays, data) VALUES (1, 'a', 5, '{"eapm":100}')`)
      const a = await worker.fetch(new Request('https://x/history/behavior'), env)
      expect(a.status).toBe(200)
      expect((await a.clone().json()).accounts).toHaveLength(1)
      const after = queries
      const b = await worker.fetch(new Request('https://x/history/behavior'), env)
      expect(await b.json()).toEqual(await a.json())
      expect(queries).toBe(after)
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('serve a última lista boa quando o D1 falha ou devolve a lista vazia', async () => {
    const store = new Map<string, Response>()
    vi.stubGlobal('caches', {
      default: {
        match: async (r: Request) => store.get(r.url)?.clone(),
        put: async (r: Request, res: Response) => void store.set(r.url, res),
      },
    })
    try {
      const raw = new DatabaseSync(':memory:')
      raw.exec(schema)
      raw.exec(`INSERT INTO behavior (profile_id, name, replays, data) VALUES (1, 'a', 5, '{"eapm":100}')`)
      raw.exec(`INSERT INTO hotkeys (profile_id, name, replays, data) VALUES (1, 'a', 5, '{"cgAssignKeys":1}')`)
      const binding = d1Binding(raw)
      let fail = false
      const env = {
        DB: {
          ...binding,
          prepare: (sql: string) => {
            if (fail) throw new Error("D1_ERROR: 7500 Your account has exceeded D1's free tier daily row read limit.")
            return binding.prepare(sql)
          },
        },
      }
      const good = await (await worker.fetch(new Request('https://x/history/behavior?v=2'), env)).json()
      expect(good.accounts).toHaveLength(1)
      await worker.fetch(new Request('https://x/history/hotkeys?v=2'), env)
      store.delete('https://x/history/behavior?v=2')
      store.delete('https://x/history/hotkeys?v=2')

      // Cota de leitura estourada: a cópia guardada volta, mesmo com outro ?v=.
      fail = true
      const stale = await worker.fetch(new Request('https://x/history/behavior?v=3'), env)
      expect(stale.status).toBe(200)
      expect(stale.headers.get('X-Last-Good')).toBeTruthy()
      expect(await stale.json()).toEqual(good)

      // Lista vazia (tabela no meio do cálculo): também a cópia.
      fail = false
      raw.exec('DELETE FROM hotkeys')
      const hk = await (await worker.fetch(new Request('https://x/history/hotkeys?v=2'), env)).json()
      expect(hk.accounts).toHaveLength(1)

      // Sem cópia guardada, o erro da cota explica o que houve.
      fail = true
      const none = await worker.fetch(new Request('https://x/history/similar/99'), env)
      expect(none.status).toBe(503)
      expect((await none.json()).error).toMatch(/limite de leituras/)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('serve a última situação das coletas quando a cota de leitura acaba', async () => {
    const store = new Map<string, Response>()
    vi.stubGlobal('caches', {
      default: {
        match: async (r: Request) => store.get(r.url)?.clone(),
        put: async (r: Request, res: Response) => void store.set(r.url, res),
      },
    })
    try {
      const raw = new DatabaseSync(':memory:')
      raw.exec(schema)
      raw.exec(`INSERT INTO meta (key, value) VALUES ('collector_totals', '{"totals":{"replays":7},"sources":[],"at":1}')`)
      const binding = d1Binding(raw)
      let fail = false
      const env = {
        DB: {
          ...binding,
          prepare: (sql: string) => {
            if (fail) throw new Error("D1_ERROR: 7500 Your account has exceeded D1's free tier daily row read limit.")
            return binding.prepare(sql)
          },
        },
      }
      const good = await (await worker.fetch(new Request('https://x/history/collector'), env)).json()
      expect(good.totals.replays).toBe(7)
      store.delete('https://x/history/collector')
      fail = true
      const stale = await worker.fetch(new Request('https://x/history/collector'), env)
      expect(stale.status).toBe(200)
      expect(stale.headers.get('X-Last-Good')).toBeTruthy()
      expect(stale.headers.get('Access-Control-Expose-Headers')).toContain('X-Last-Good')
      expect((await stale.json()).totals.replays).toBe(7)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('conta os envios do site pela chave primária, sem varrer as partidas', async () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(schema)
    const binding = d1Binding(raw)
    const sqls: string[] = []
    const env = { DB: { ...binding, prepare: (sql: string) => (sqls.push(sql), binding.prepare(sql)) } }
    const print = { slot: 1, data: { profileId: 5, name: 'a', features: { mix: [] } } }
    const res = await worker.fetch(
      new Request('https://x/history/upload', { method: 'POST', body: JSON.stringify({ guid: 'abcdefgh-1', version: 1, fingerprints: [print] }) }),
      env,
    )
    expect(res.status).toBe(200)
    const count = sqls.find((q) => /COUNT\(\*\) AS n FROM matches/.test(q))!
    expect(count).toContain('match_id < 0')
    expect(raw.prepare('EXPLAIN QUERY PLAN ' + count).all().map((r) => String(r.detail)).join()).toMatch(/PRIMARY KEY/)
  })

  it('recebe Web Vitals e erros do site e devolve o p75 no painel de saúde', async () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(schema)
    const env = { DB: d1Binding(raw) }
    const post = (b: unknown) => worker.fetch(new Request('https://x/history/vitals', { method: 'POST', body: JSON.stringify(b) }), env)
    for (const lcp of [900, 1100, 1300, 4000]) expect((await post({ lcp, inp: 80, cls: 20, blocked: 1234, device: 'mobile' })).status).toBe(200)
    await post({ error: 'x is undefined', device: 'desktop' })
    await post({ error: 'x is undefined', device: 'desktop' })
    raw.prepare("INSERT INTO runs (started_at, status) VALUES (1, 'ok'), (2, 'error'), (3, 'error')").run()
    const h = await (await worker.fetch(new Request('https://x/history/health'), env)).json()
    expect(h.p75['lcp:mobile']).toBe(1300)
    expect(h.samples['lcp:mobile']).toBe(4)
    expect(h.p75['inp:mobile']).toBe(75)
    expect(h.p75['blocked:mobile']).toBe(1200)
    expect(h.errors).toEqual([{ message: 'x is undefined', n: 2 }])
    expect(h.collector.failing).toBe(2)
    expect((await post('x'.repeat(3000))).status).toBe(413)
  })
})
