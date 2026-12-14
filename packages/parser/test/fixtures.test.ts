import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { findNode, readReplayOverview } from '../src/index.js'

// Replays reais de partidas ranqueadas 1v1, build 608707 (dez/2026).
const fixtures = [
  {
    file: 'oasis-odi-vs-fux.mythrec',
    map: 'oasis',
    seed: 4255,
    ticks: 20500,
    players: [
      { id: 1, name: 'LasPostas', profileId: 1076869371, civId: 8, team: 0 },
      { id: 2, name: 'Nexus', profileId: 1077740313, civId: 14, team: 1 },
    ],
  },
  {
    file: 'tundra-fux-vs-tsu.mythrec',
    map: 'tundra',
    seed: 19537,
    ticks: 12788,
    players: [
      { id: 1, name: 'Nexus', profileId: 1077740313, civId: 14, team: 0 },
      { id: 2, name: 'thunder_aom', profileId: 1077127709, civId: 18, team: 1 },
    ],
  },
  {
    file: 'alfheim-fux-vs-set.mythrec',
    map: 'alfheim',
    seed: 22959,
    ticks: 25316,
    players: [
      { id: 1, name: 'Saturatedopfat', profileId: 1073747282, civId: 6, team: 0 },
      { id: 2, name: 'Nexus', profileId: 1077740313, civId: 14, team: 1 },
    ],
  },
]

const load = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)))

describe.each(fixtures)('replay real $file', (fx) => {
  it('lê envelope, build, mapa e jogadores', async () => {
    const bytes = load(fx.file)
    const o = await readReplayOverview(bytes)

    expect(o.layers).toEqual(['l33t'])
    expect(o.envelope.tag).toBe('RG')
    expect(o.envelope.ticks).toBe(fx.ticks)
    expect(o.build?.exe).toBe('AoMRT_s.exe')
    expect(o.build?.number).toBe(608707)
    expect(o.map).toBe(fx.map)
    expect(o.seed).toBe(fx.seed)
    expect(o.players).toEqual(fx.players.map((p) => ({ ...p, color: p.id })))

    for (const path of ['BG/FH', 'BG/MP/ST', 'BG/GM/GD', 'BG/J1']) {
      expect(findNode(o.header, path), path).toBeDefined()
    }
  })

  it('localiza o log de comandos depois do bloco compactado', async () => {
    const bytes = load(fx.file)
    const { envelope } = await readReplayOverview(bytes)
    expect(envelope.commandLogOffset).toBeGreaterThan(0)
    const entryType = new DataView(bytes.buffer).getUint32(envelope.commandLogOffset, true)
    // Máscara válida de um lote (1, 32, 64, 128).
    expect(entryType & 225).toBe(entryType)
  })
})
