import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { godArtKey, godImage, mapArtKey, mapImage } from '../src/ui/gameArt'

describe('imagens do jogo', () => {
  it('acha o mapa pelos nomes dos replays e das APIs', () => {
    expect(mapArtKey('rm_ghost_lake')).toBe('ghost_lake')
    expect(mapArtKey('Ghost Lake')).toBe('ghost_lake')
    expect(mapArtKey('rm_yellow_river_aom')).toBe('yellow_river')
    expect(mapArtKey('Vinland Saga')).toBe('vinlandsaga')
    expect(mapArtKey('rm_cloud_forest')).toBeNull()
    expect(mapArtKey('')).toBeNull()
  })

  it('acha o deus com acento, espaço ou nome alternativo', () => {
    expect(godArtKey('Nüwa')).toBe('nuwa')
    expect(godArtKey('Fu Xi')).toBe('fuxi')
    expect(godArtKey('Ouranos')).toBe('oranos')
    expect(godArtKey('Deus 99')).toBeNull()
  })

  it('cada imagem listada existe em public/game', () => {
    const maps = new Set(readdirSync(new URL('../public/game/maps', import.meta.url)))
    const gods = new Set(readdirSync(new URL('../public/game/gods', import.meta.url)))
    for (const file of maps) expect(mapImage(file.replace('.webp', ''))).toBe(`/game/maps/${file}`)
    for (const file of gods) expect(godImage(file.replace('.webp', ''))).toBe(`/game/gods/${file}`)
    expect(maps.size).toBe(48)
    expect(gods.size).toBe(23)
  })
})
