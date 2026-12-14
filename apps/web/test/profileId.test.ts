import { describe, expect, it } from 'vitest'
import { parseProfileId } from '../src/profileId'

describe('parseProfileId', () => {
  it('aceita número e link do aomstats', () => {
    expect(parseProfileId('1077740313')).toBe(1077740313)
    expect(parseProfileId(' https://aomstats.io/profile/1077740313 ')).toBe(1077740313)
    expect(parseProfileId('aomstats.io/profile/1077740313?tab=matches')).toBe(1077740313)
  })

  it('aceita links de perfil do aom.gg, que usam o mesmo id', () => {
    expect(parseProfileId('https://www.aom.gg/profile/1077740313')).toBe(1077740313)
    expect(parseProfileId('https://aom.gg/player/1077740313/matches')).toBe(1077740313)
    expect(parseProfileId('https://www.aom.gg/stats?profileId=1077740313')).toBe(1077740313)
  })

  it('recusa link de partida ou de download de replay do aom.gg (o número é da partida)', () => {
    expect(
      parseProfileId('https://www.aom.gg/replays/40525935/download?profileAlias=KamaRTS&mapName=uwrm_godofolympus5_0'),
    ).toBeNull()
    expect(parseProfileId('https://www.aom.gg/matches/40525935')).toBeNull()
  })

  it('aomstats e aom.gg da mesma conta dão o mesmo id', () => {
    expect(parseProfileId('https://aomstats.io/profile/1075552576')).toBe(parseProfileId('https://www.aom.gg/profile/1075552576'))
  })
})
