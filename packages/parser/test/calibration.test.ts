import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  aggregateFingerprints,
  commandDetail,
  alignModes,
  compareProfiles,
  EARLY_MINUTES,
  EARLY_SHARE,
  fingerprintReplay,
  scoreProfiles,
  parseMapScriptLine,
  readReplay,
  type Replay,
} from '../src/index.js'

/**
 * Achados da calibração de dez/2026 com 21 replays reais (veja docs/smurf-detector.md). As fixtures são 4 dos 21:
 * - yellow-river-3v3-reinicio: 3v3 com times -1 no lobby, reiniciada depois de 3 s;
 * - elysium-iamklaus-vs-torenboron: 1v1 personalizado com cheats e vagas vazias "Jogador 3..12";
 * - blue-lagoon-2v2-zapata-br e alfheim-2v2-gdm-zapata: as duas contas do Zapata, cada uma gravando o próprio replay;
 * - nile-shallows-4v4-tributos: 4v4 com 11 tributos e quatro jogadores que nunca usam Ctrl+N.
 */
const cache = new Map<string, Promise<Replay>>()
const load = (name: string) => {
  if (!cache.has(name)) cache.set(name, readReplay(new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)))))
  return cache.get(name)!
}

describe('times e jogadores em partidas de equipe', () => {
  it('lê o time real da linha do mapa quando o lobby grava -1, e ignora as vagas vazias', async () => {
    const r = await load('yellow-river-3v3-reinicio.mythrec')
    expect(r.players.map((p) => [p.name, p.team])).toEqual([
      ['Snowledge', 1],
      ['Balerion', 0],
      ['ErrowAOM', 0],
      ['iamklaus', 1],
      ['Helena_Troia', 1],
      ['NãoÉoKokiri', 0],
    ])
    expect(r.mapScript).toMatchObject({ script: 'yellow_river.xs', seed: r.seed })
    expect(r.mapScript?.players.map((p) => p.civId)).toEqual(r.players.map((p) => p.civId))
  })

  it('1v1 personalizado: sem "Jogador 3..12" e com os dois times', async () => {
    const r = await load('elysium-iamklaus-vs-torenboron.mythrec')
    expect(r.players.map((p) => [p.name, p.team])).toEqual([
      ['トレンボロン', 1],
      ['iamklaus', 0],
    ])
  })

  it('o time da linha do mapa bate com gameplayerNteamid quando o lobby grava os times', async () => {
    for (const f of ['blue-lagoon-2v2-zapata-br.mythrec', 'alfheim-2v2-gdm-zapata.mythrec']) {
      const r = await load(f)
      for (const p of r.players) {
        expect(Number(r.profileKeys.get(`gameplayer${p.id}teamid`))).toBe(p.team)
        expect(r.mapScript?.players.find((m) => m.id === p.id)?.team).toBe(p.team)
      }
    }
  })

  it('parseMapScriptLine', () => {
    expect(parseMapScriptLine('0/oasis.xs/6227/2/1/15/1/2/20/2/0/0/0/0/1')).toEqual({
      script: 'oasis.xs',
      seed: 6227,
      raw: '0/oasis.xs/6227/2/1/15/1/2/20/2/0/0/0/0/1',
      players: [
        { id: 1, team: 0, civId: 15, color: 1 },
        { id: 2, team: 1, civId: 20, color: 2 },
      ],
    })
    expect(parseMapScriptLine('sem script')).toBeNull()
  })
})

describe('estado inicial e quem gravou', () => {
  it('PL/BP/P2 @24 é o id do perfil de cada jogador (era lido como float)', async () => {
    for (const f of ['yellow-river-3v3-reinicio.mythrec', 'elysium-iamklaus-vs-torenboron.mythrec', 'blue-lagoon-2v2-zapata-br.mythrec', 'alfheim-2v2-gdm-zapata.mythrec']) {
      const r = await load(f)
      const snap = r.snapshot!.players.filter((p) => p.id > 0)
      expect(snap.length).toBeGreaterThan(0)
      for (const sp of snap) expect(sp.profileId).toBe(r.players.find((p) => p.id === sp.id)!.profileId)
    }
  })

  it('idioma do jogo só para quem gravou', async () => {
    const r = await load('blue-lagoon-2v2-zapata-br.mythrec')
    expect(r.recorderPlayer).toBe(1)
    expect(r.snapshot?.recorderLanguage).toBe('pt')
    const fps = fingerprintReplay(r)
    expect(fps.map((f) => f.setup?.language ?? null)).toEqual(['pt', null, null, null])
  })
})

describe('comandos vistos pela primeira vez', () => {
  it('cheat, sino da cidade, guarnecer e buscar abrigo', async () => {
    const ely = await load('elysium-iamklaus-vs-torenboron.mythrec')
    expect(ely.commands.commands.filter((c) => c.type === 44).map((c) => commandDetail(c))).toEqual([
      { kind: 'cheat', code: 100, arg: 2 },
      { kind: 'cheat', code: 100, arg: 4 },
    ])
    const blue = await load('blue-lagoon-2v2-zapata-br.mythrec')
    const bell = blue.commands.commands.find((c) => c.type === 34)!
    expect(commandDetail(bell)).toEqual({ kind: 'townBell', townCenters: [0] })
    const alf = await load('alfheim-2v2-gdm-zapata.mythrec')
    const garrison = alf.commands.commands.find((c) => c.type === 18)!
    expect(commandDetail(garrison)).toMatchObject({ kind: 'garrison', buildingId: 3 })
    expect(garrison.name).toBe('garrison')
    expect(commandDetail(alf.commands.commands.find((c) => c.type === 71)!)).toMatchObject({ kind: 'seekShelter' })
  })
})

describe('Smurf Detector com as duas contas do Zapata', () => {
  it('seleção só existe para quem gravou', async () => {
    const r = await load('alfheim-2v2-gdm-zapata.mythrec')
    const fps = fingerprintReplay(r)
    expect(fps[0]!.name).toBe('GDM_Zapata')
    expect(fps[0]!.features.povSelectPerMin).toBeGreaterThan(30)
    expect(fps[0]!.features.povRecallPerMin).toBeGreaterThan(1)
    for (const f of fps.slice(1)) {
      expect(f.features.povSelectPerMin).toBeNull()
      expect(f.features.povRecallKeys).toBeNull()
    }
  })

  it('as duas contas são o par mais parecido entre os 8 jogadores das duas partidas', async () => {
    const all = [
      ...fingerprintReplay(await load('blue-lagoon-2v2-zapata-br.mythrec')),
      ...fingerprintReplay(await load('alfheim-2v2-gdm-zapata.mythrec')),
    ].map((f) => aggregateFingerprints(f.name, [f]))
    const br = all.find((p) => p.name === 'Zapata_BR')!
    const gdm = all.find((p) => p.name === 'GDM_Zapata')!
    const pair = compareProfiles(br, gdm)
    // O grupo "Seleção" entra porque as duas contas gravaram o próprio replay.
    expect(pair.groups.find((g) => g.id === 'selecao')?.similarity).not.toBeNull()
    for (const a of all)
      for (const b of all) {
        if (a === b || (a === br && b === gdm) || (a === gdm && b === br)) continue
        expect(compareProfiles(a, b).score).toBeLessThan(pair.score)
      }
  })
})

describe('4v4 com tributos', () => {
  it('tributo: quem manda vem do cabeçalho do comando, e o destinatário é sempre do mesmo time', async () => {
    const r = await load('nile-shallows-4v4-tributos.mythrec')
    const tributes = r.commands.commands.filter((c) => c.type === 19)
    expect(tributes).toHaveLength(11)
    expect(tributes[0]!.player).toBe(1)
    expect(commandDetail(tributes[0]!)).toEqual({ kind: 'tribute', toPlayer: 7, resourceId: 2, resource: 'food', amount: 600, tax: 120 })
    const team = (id: number) => r.players.find((p) => p.id === id)!.team
    for (const t of tributes) {
      const d = commandDetail(t) as { toPlayer: number; amount: number; tax: number }
      expect(team(d.toPlayer)).toBe(team(t.player))
      expect(d.tax).toBeCloseTo(d.amount * 0.2)
    }
  })

  it('dois jogadores que nunca usam Ctrl+N não ficam parecidos só por isso', async () => {
    const r = await load('nile-shallows-4v4-tributos.mythrec')
    const ps = fingerprintReplay(r).map((f) => aggregateFingerprints(f.name, [f]))
    const none = ps.filter((p) => p.features.cgAssignKeys === null)
    expect(none.map((p) => p.name).sort()).toEqual(['Charley', 'Gønny', 'Kaian.costa', 'Sagii'])
    for (const a of none) for (const b of none) if (a !== b) expect(compareProfiles(a, b).score).toBeLessThan(0.6)
  })
})

describe('auditoria de 20/12/2026: primeiros minutos e modo de jogo', () => {
  it('cada impressão traz o trecho dos primeiros minutos, sem a curva de APM', async () => {
    const fps = fingerprintReplay(await load('alfheim-2v2-gdm-zapata.mythrec'))
    for (const f of fps) {
      expect(f.early).toBeDefined()
      expect(f.early!.minutes).toBeLessThanOrEqual(EARLY_MINUTES + 0.01)
      expect(f.early!.features.apmCurve).toEqual([])
      expect(f.context?.teamSize).toBe(2)
    }
  })

  it('a nota mistura a partida inteira com os primeiros minutos, e sem o trecho usa só a inteira', async () => {
    const all = [
      ...fingerprintReplay(await load('blue-lagoon-2v2-zapata-br.mythrec')),
      ...fingerprintReplay(await load('alfheim-2v2-gdm-zapata.mythrec')),
    ]
    const br = aggregateFingerprints('br', [all.find((f) => f.name === 'Zapata_BR')!])
    const gdm = aggregateFingerprints('gdm', [all.find((f) => f.name === 'GDM_Zapata')!])
    const c = compareProfiles(br, gdm)
    expect(c.earlyScore).not.toBeNull()
    expect(c.baseScore).toBeCloseTo((1 - EARLY_SHARE) * c.fullScore + EARLY_SHARE * c.earlyScore!, 10)
    expect(scoreProfiles(br, gdm)).toBeCloseTo(c.score, 10)
    // Impressões guardadas antes do trecho inicial: só a partida inteira.
    const old = (f: (typeof all)[number]) => ({ ...f, early: undefined })
    const brOld = aggregateFingerprints('br', [old(all.find((f) => f.name === 'Zapata_BR')!)])
    const c2 = compareProfiles(brOld, gdm)
    expect(c2.earlyScore).toBeNull()
    expect(c2.baseScore).toBe(c2.fullScore)
  })

  it('medidas que mudam com o modo usam as médias do modo em comum', async () => {
    const [f] = fingerprintReplay(await load('alfheim-2v2-gdm-zapata.mythrec'))
    const mk = (teamSize: number, classicalSec: number) => ({ ...f!, context: { teamSize }, features: { ...f!.features, classicalSec } })
    // Conta A: 1x1 em 500 s e equipe em 800 s. Conta B: só 1x1, em 500 s.
    const a = aggregateFingerprints('a', [mk(1, 500), mk(3, 800)])
    const b = aggregateFingerprints('b', [mk(1, 500), mk(1, 500)])
    expect(a.features.classicalSec).toBeCloseTo(650, 6)
    const [fa, fb] = alignModes(a, b)
    expect(fa.classicalSec).toBeCloseTo(500, 6)
    expect(fb.classicalSec).toBeCloseTo(500, 6)
    // Sem modo em comum, ficam as médias da conta inteira.
    const c = aggregateFingerprints('c', [mk(3, 800)])
    const [fb2, fc] = alignModes(b, c)
    expect(fb2.classicalSec).toBeCloseTo(500, 6)
    expect(fc.classicalSec).toBeCloseTo(800, 6)
  })
})
