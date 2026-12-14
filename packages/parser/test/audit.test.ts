import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { auditReplay, commandDetail, readReplay, SYNC_CATEGORIES, type Replay } from '../src/index.js'

const cache = new Map<string, Promise<Replay>>()
const load = (name: string) => {
  if (!cache.has(name)) cache.set(name, readReplay(new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)))))
  return cache.get(name)!
}

const fixtures = [
  { file: 'oasis-odi-vs-fux.mythrec', recorder: 2, guid: '3ce18076-56ad-4595-9ff2-d6127e111edd', tags: 1277, start1: [223, 109], power1: 'GreatHunt' },
  { file: 'tundra-fux-vs-tsu.mythrec', recorder: 1, guid: 'ab58f0e4-e7a9-467f-a531-ce7ef1bead33', tags: 1360, start1: [73, 53], power1: 'ThePeachBlossomSpring' },
  { file: 'alfheim-fux-vs-set.mythrec', recorder: 2, guid: '51cb1872-b231-4102-9922-c188a2c53b2f', tags: 1338, start1: [119, 43], power1: 'Vision' },
]

describe.each(fixtures)('auditoria $file', (fx) => {
  it('lê envelope, quem gravou e a tabela de sincronia do fim do arquivo', async () => {
    const r = await load(fx.file)
    expect(r.envelope.formatVersion).toBe(21)
    expect(r.recorderPlayer).toBe(fx.recorder)
    expect(r.headerExtras?.recorderPlayer).toBe(fx.recorder)
    expect(r.envelope.syncLevels).toEqual(new Array(SYNC_CATEGORIES).fill(2))
    expect(r.envelope.compressedBlockSize).toBe(r.envelope.commandLogOffset - 273 - 37)
    // O log termina exatamente onde o envelope diz, e a tabela de sincronia vai até o último u32 do arquivo.
    expect(r.commands.end).toBe(r.envelope.commandLogEnd)
    expect(r.trailer?.tags.length).toBe(fx.tags)
    expect(r.trailer?.leftover).toBe(0)
    expect(r.trailer?.tags[0]).toMatchObject({ label: '_syncSetGlobalRandSeed()', file: 'syncmacros.h', line: 383, category: 0 })
    expect(r.commands.syncCategories).toBe(25)
    expect(r.commands.checksums?.length).toBe(r.envelope.ticks * 25)
  })

  it('lê configurações, snapshot do mapa e jogadores', async () => {
    const r = await load(fx.file)
    expect(r.settings?.gameGuid).toBe(fx.guid)
    expect(r.settings?.allowTitans).toBe(true)
    expect(r.settings?.gameSpeed).toBe(1)
    expect(r.playerExtras?.every((p) => p.pfEntity && /^[0-9A-F]+$/.test(p.pfEntity))).toBe(true)
    expect(r.headerExtras?.seed).toBe(r.seed)
    expect(r.headerExtras?.civs).toEqual(r.players.map((p) => p.civId))
    const s = r.snapshot!
    expect([s.width, s.height, s.tileSize]).toEqual([127, 127, 2])
    expect(s.recorderLanguage).toBe('pt')
    expect(s.natureCounts.Settlement).toBe(4)
    expect(s.natureCounts.Relic).toBe(4)
    const p1 = s.players.find((p) => p.id === 1)!
    expect([Math.round(p1.start!.x), Math.round(p1.start!.z)]).toEqual(fx.start1)
    expect(p1.startingGodPower).toBe(fx.power1)
    for (const p of s.players.filter((x) => x.id > 0)) {
      expect(p.name).toBe(r.players.find((x) => x.id === p.id)?.name)
      expect(p.civId).toBe(r.players.find((x) => x.id === p.id)?.civId)
      expect(p.assetPack).toBe(r.profileKeys.get(`gameplayer${p.id}assetpack`) === 1)
    }
  })

  it('lê os campos de todos os comandos e mede a cobertura', async () => {
    const r = await load(fx.file)
    for (const c of r.commands.commands) expect(commandDetail(c, r.tables).kind).not.toBe('raw')
    const a = auditReplay(r)
    expect(a.commandLogComplete).toBe(true)
    expect(a.fileCoverage.desconhecido).toBeLessThan(0.001)
    expect(a.payloadBytesDecoded).toBeGreaterThan(0.9)
    expect(a.headerCoverage.decodificado + a.headerCoverage.estrutura).toBeGreaterThan(0.79)
  })
})

describe('detalhes dos comandos (oasis)', () => {
  it('decodifica grupos de controle, muralhas, poderes e desguarnecer', async () => {
    const r = await load('oasis-odi-vs-fux.mythrec')
    const details = r.commands.commands.map((c) => ({ c, d: commandDetail(c, r.tables) }))
    const groups = details.filter((x) => x.d.kind === 'changeControlGroup').map((x) => x.d)
    expect(groups.length).toBe(92)
    expect(groups.every((d) => d.kind === 'changeControlGroup' && d.group >= 0 && d.group <= 9)).toBe(true)
    const wall = details.find((x) => x.d.kind === 'buildWallConnector')!.d
    expect(wall.kind === 'buildWallConnector' && wall.proto).toBe('WallConnector')
    if (wall.kind === 'buildWallConnector') expect(Math.hypot(wall.direction.x, wall.direction.z)).toBeCloseTo(1, 3)
    const gp = details.filter((x) => x.d.kind === 'useProtoPower' && x.d.godPower).map((x) => x.d.kind === 'useProtoPower' && x.d.power)
    expect(gp).toContain('YinglongsWrath')
    // Poder divino é comando "do jogador": sourceKind 3 e a lista de unidades traz o próprio jogador.
    for (const x of details.filter((y) => y.d.kind === 'useProtoPower' && y.d.godPower)) {
      expect(x.c.sourceKind).toBe(3)
      expect(x.c.units).toEqual([x.c.player])
    }
    const gate = details.find((x) => x.d.kind === 'finishUnitTransform')!.d
    expect(gate.kind === 'finishUnitTransform' && gate.proto).toBe('WallGate')
    const task = details.find((x) => x.d.kind === 'task' && x.d.targetId !== null)!.d
    expect(task.kind === 'task' && task.target).not.toBeNull()
  })

  it('reconhece Shift+clique de treino como 5 comandos no mesmo lote', async () => {
    const r = await load('oasis-odi-vs-fux.mythrec')
    const fives = r.commands.batches.filter((b) => b.commands.filter((c) => c.type === 2).length === 5)
    expect(fives.length).toBe(16)
    for (const c of r.commands.commands.filter((x) => x.type === 2)) expect(commandDetail(c, r.tables)).toMatchObject({ count: 1 })
  })
})
