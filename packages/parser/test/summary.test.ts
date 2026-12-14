import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { prettyName, readReplay, summarizeReplay } from '../src/index.js'

describe('summarizeReplay', () => {
  it('traduz ids em nomes e resume cada jogador (oasis)', async () => {
    const replay = await readReplay(new Uint8Array(readFileSync('fixtures/oasis-odi-vs-fux.mythrec')))
    const s = summarizeReplay(replay)
    expect(s.gods[8]).toBe('Odin')
    expect(s.gods[14]).toBe('Fuxi')
    const fuxi = s.players.find((p) => replay.players.find((x) => x.id === p.player)?.civId === 14)!
    expect(fuxi.ageUps.map((a) => [a.age, a.god])).toEqual([
      ['Clássica', 'Chiyou'],
      ['Heroica', 'Goumang'],
      ['Mítica', 'Huangdi'],
    ])
    // 32 comandos de treino (o Shift+clique gera 5 comandos no mesmo lote). Antes o resumo lia o byte depois do payload
    // (o tamanho da seleção do lote) como quantidade e chegava a 59.
    expect(fuxi.units[0]).toEqual({ name: 'FireArcher', count: 32 })
    expect(fuxi.godPowers.map((g) => g.name)).toContain('YinglongsWrath')
    expect(fuxi.eapm).toBeGreaterThan(40)
    expect(fuxi.eapmByMinute.length).toBe(Math.ceil(s.durationSecs / 60))
  })

  it('formata nomes CamelCase', () => {
    expect(prettyName('TigerCavalry')).toBe('Tiger Cavalry')
    expect(prettyName('ThePeachBlossomSpring')).toBe('The Peach Blossom Spring')
  })
})
