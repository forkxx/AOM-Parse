/**
 * Imagens do jogo guardadas no próprio site (public/game): minimapas dos mapas e retratos dos deuses maiores.
 * Usadas sob as Regras de Uso de Conteúdo de Jogos da Microsoft (veja public/game/CREDITOS.md).
 * Mapa ou deus sem imagem devolve null, e quem chama usa o desenho próprio do site.
 */

const MAPS = [
  'acropolis', 'air', 'alfheim', 'anatolia', 'archipelago', 'arena', 'bamboo_grove', 'black_sea', 'blue_lagoon',
  'elysium', 'erebus', 'ghost_lake', 'giza', 'gold_rush', 'great_wall', 'highland', 'ironwood', 'islands', 'jotunheim',
  'kerlaugar', 'land_unknown', 'marsh', 'mediterranean', 'megalopolis', 'midgard', 'mirage', 'mirkwood',
  'mount_olympus', 'muspellheim', 'nile_shallows', 'nomad', 'oasis', 'peach_blossom_land', 'qinghai_lake',
  'river_nile', 'river_styx', 'savannah', 'sea_of_worms', 'silk_road', 'steppe', 'team_migration', 'the_unknown',
  'tiny', 'tundra', 'valley_of_kings', 'vinlandsaga', 'watering_hole', 'yellow_river',
]

const GODS = [
  'zeus', 'hades', 'poseidon', 'demeter', 'ra', 'isis', 'set', 'odin', 'thor', 'loki', 'freyr', 'kronos', 'oranos',
  'gaia', 'fuxi', 'nuwa', 'shennong', 'amaterasu', 'tsukuyomi', 'susanoo', 'quetzalcoatl', 'huitzilopochtli',
  'tezcatlipoca',
]

/** Nomes alternativos que aparecem nos replays e nas APIs. */
const MAP_ALIASES: Record<string, string> = {
  vinland: 'vinlandsaga',
  unknown: 'the_unknown',
  olympus: 'mount_olympus',
  nile: 'river_nile',
  styx: 'river_styx',
}
const GOD_ALIASES: Record<string, string> = { ouranos: 'oranos', urano: 'oranos', cronos: 'kronos' }

/** Só letras e números, sem acento: "Fu Xi" e "fuxi" viram a mesma chave. */
const squash = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')

const MAP_BY_KEY = new Map(MAPS.map((m) => [squash(m), m]))
const GOD_BY_KEY = new Map(GODS.map((g) => [g, g]))

/** "rm_ghost_lake", "Ghost Lake" ou "ghost_lake_aom" viram "ghost_lake". Null quando não temos a imagem. */
export function mapArtKey(map: string): string | null {
  const key = squash(map.replace(/^rm_/i, '').replace(/_aom$/i, ''))
  if (!key) return null
  return MAP_BY_KEY.get(key) ?? MAP_ALIASES[key] ?? null
}

export function godArtKey(god: string): string | null {
  const key = squash(god)
  return GOD_BY_KEY.get(key) ?? GOD_ALIASES[key] ?? null
}

const base = () => import.meta.env.BASE_URL

export function mapImage(map: string): string | null {
  const key = mapArtKey(map)
  return key ? `${base()}game/maps/${key}.webp` : null
}

export function godImage(god: string): string | null {
  const key = godArtKey(god)
  return key ? `${base()}game/gods/${key}.webp` : null
}

const images = new Map<string, Promise<HTMLImageElement | null>>()
const loaded = new Map<string, HTMLImageElement>()

/** Carrega uma imagem uma vez só (para desenhar no canvas). Falha vira null. */
export function preloadImage(url: string): Promise<HTMLImageElement | null> {
  let p = images.get(url)
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image()
      img.onload = () => {
        loaded.set(url, img)
        resolve(img)
      }
      img.onerror = () => resolve(null)
      img.src = url
    })
    images.set(url, p)
  }
  return p
}

/** A imagem já carregada por preloadImage, ou null. */
export function loadedImage(url: string | null): HTMLImageElement | null {
  return url ? (loaded.get(url) ?? null) : null
}
