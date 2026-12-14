/**
 * Região estimada de uma conta a partir do servidor das partidas e do país dos outros jogadores
 * (docs/regiao-pelo-servidor.md).
 *
 * O replay grava a região do relay do PlayFab Party (setup.server), escolhida para a partida inteira. A Microsoft não
 * publica como o AoM Retold escolhe; o PlayFab Party, por padrão, aloca a rede na região de menor latência medida pelo
 * aparelho que cria a partida, e o jogo pode passar uma lista de preferidas. Por isso a estimativa só usa o que não
 * depende do algoritmo: se o servidor fica num continente em que **nenhum outro jogador** está, ele quase certamente foi
 * escolhido por causa desta conta. Essas são as partidas "informativas".
 */

export type Zone = 'SA' | 'NA' | 'EU' | 'ASIA' | 'OCE'

export const ZONE_NAMES: Readonly<Record<Zone, string>> = {
  SA: 'América do Sul',
  NA: 'América do Norte e Central',
  EU: 'Europa',
  ASIA: 'Ásia',
  OCE: 'Oceania',
}

const ZONE_COUNTRIES: Record<Zone, string> = {
  SA: 'br ar cl co pe uy py bo ec ve gy sr gf fk',
  NA: 'us ca mx gt hn sv ni cr pa cu do ht jm pr tt bs bb bz',
  EU: 'gb ie fr de es pt it nl be lu ch at dk se no fi is pl cz sk hu ro bg gr hr si rs ba me mk al ee lv lt by ua md ru tr cy mt li mc sm ad xk ge am az',
  ASIA: 'cn jp kr kp tw hk mo sg my th vn ph id in pk bd lk np mm kh la mn kz uz kg tj tm ae sa qa kw bh om il jo lb iq ir',
  OCE: 'au nz fj pg nc pf',
}

const COUNTRY_ZONE = new Map<string, Zone>()
for (const [zone, list] of Object.entries(ZONE_COUNTRIES) as [Zone, string][]) for (const cc of list.split(' ')) COUNTRY_ZONE.set(cc, zone)

/** Continente de um código de país de duas letras (o `country` do aomstats). */
export function countryZone(country: string | null | undefined): Zone | null {
  return country ? (COUNTRY_ZONE.get(country.toLowerCase()) ?? null) : null
}

/** Continente de uma região do Azure (setup.server, ex. "brazilsouth"). */
export function serverZone(server: string | null | undefined): Zone | null {
  if (!server) return null
  if (server.startsWith('brazil')) return 'SA'
  if (/(^|[a-z])us\d*$/.test(server) || server.startsWith('canada') || server.startsWith('mexico')) return 'NA'
  if (/europe|^uk|^france|^germany|^switzerland|^norway|^sweden|^poland|^italy|^spain/.test(server)) return 'EU'
  if (/asia|^japan|^korea|^india|^uae|^qatar/.test(server)) return 'ASIA'
  if (server.startsWith('australia') || server.startsWith('newzealand')) return 'OCE'
  return null
}

export interface RegionMatch {
  /** Região do servidor da partida (setup.server). */
  server: string | null
  /** País (código de duas letras) de cada um dos outros jogadores da partida; null quando desconhecido. */
  others: (string | null)[]
}

export type RegionConfidence = 'alta' | 'média' | 'baixa' | 'nenhuma'

export interface RegionEstimate {
  /** Continente estimado, ou null sem partidas informativas. */
  zone: Zone | null
  confidence: RegionConfidence
  /** Partidas com servidor e país conhecido de todos os outros jogadores. */
  usable: number
  /** Partidas em que o servidor ficou num continente sem nenhum outro jogador (contam como voto forte). */
  informative: number
  /** Votos fortes por continente. */
  votes: Partial<Record<Zone, number>>
  /** Continente da bandeira da conta. */
  flagZone: Zone | null
  /** true = a estimativa bate com a bandeira; false = não bate; null = sem estimativa ou sem bandeira. */
  consistent: boolean | null
}

/** Partidas informativas para cada nível de confiança (e a fração mínima de votos no continente vencedor). */
export const REGION_THRESHOLDS = { alta: { n: 4, share: 0.75 }, média: { n: 2, share: 0.66 }, baixa: { n: 1, share: 0 } } as const

export function estimateRegion(matches: RegionMatch[], flagCountry: string | null | undefined): RegionEstimate {
  const votes: Partial<Record<Zone, number>> = {}
  let usable = 0
  let informative = 0
  for (const m of matches) {
    const s = serverZone(m.server)
    if (!s || !m.others.length) continue
    const zones = m.others.map(countryZone)
    if (zones.some((z) => z === null)) continue
    usable++
    if (zones.includes(s)) continue
    informative++
    votes[s] = (votes[s] ?? 0) + 1
  }
  const ranked = (Object.entries(votes) as [Zone, number][]).sort((a, b) => b[1] - a[1])
  const [zone, top] = ranked[0] ?? [null, 0]
  const share = informative ? top / informative : 0
  const t = REGION_THRESHOLDS
  const confidence: RegionConfidence =
    informative >= t.alta.n && share >= t.alta.share
      ? 'alta'
      : informative >= t.média.n && share >= t.média.share
        ? 'média'
        : informative >= t.baixa.n
          ? 'baixa'
          : 'nenhuma'
  const flagZone = countryZone(flagCountry)
  return {
    zone,
    confidence,
    usable,
    informative,
    votes,
    flagZone,
    consistent: zone && flagZone ? zone === flagZone : null,
  }
}
