import type { ProfileValue } from './metadata.js'
import type { ProfileFingerprint } from './fingerprint.js'

/**
 * Conexão e configuração gravadas no cabeçalho do replay. O replay não grava ping, IP, hardware nem idioma
 * (o campo gamelatency vem 0 e gameregion/gamelanguage vêm vazios), mas grava:
 * - a região do servidor da partida (relay do PlayFab Party, dentro de gameplayfabpartyaddress);
 * - por jogador: pacote de texturas HD, "treino militar automático" e uso de controle.
 */
export interface PlayerSetup {
  /** Região do servidor da partida, ex. "brazilsouth". É da partida, não do jogador. */
  server: string | null
  assetPack: boolean | null
  autoTrain: boolean | null
  gamepad: boolean | null
  /**
   * Idioma do jogo, só quando esta conta gravou o replay (vem do nome traduzido da natureza no snapshot, ex. "pt").
   * É da instalação de quem gravou; dos outros jogadores o replay não diz nada.
   */
  language?: string | null
}

/** Extrai a região do servidor do endereço do PlayFab Party (base64 com o host "*.<região>.cloudapp.azure.com"). */
export function serverRegion(address: ProfileValue | undefined): string | null {
  if (typeof address !== 'string' || !address) return null
  let text: string
  try {
    text = atob(address)
  } catch {
    return null
  }
  return /\.([a-z0-9]+)\.cloudapp\.azure\.com/.exec(text)?.[1] ?? null
}

const flag = (v: ProfileValue | undefined): boolean | null => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : null)

export function playerSetup(keys: Map<string, ProfileValue>, playerId: number): PlayerSetup {
  return {
    server: serverRegion(keys.get('gameplayfabpartyaddress')),
    assetPack: flag(keys.get(`gameplayer${playerId}assetpack`)),
    autoTrain: flag(keys.get(`gameplayer${playerId}allowmilitaryautotrain`)),
    gamepad: flag(keys.get(`gameplayer${playerId}gamepad`)),
  }
}

/** Nomes legíveis das regiões do Azure que aparecem nos replays. */
export const SERVER_NAMES: Readonly<Record<string, string>> = {
  brazilsouth: 'Brasil (São Paulo)',
  southcentralus: 'EUA Centro-Sul',
  northcentralus: 'EUA Centro-Norte',
  centralus: 'EUA Central',
  eastus: 'EUA Leste',
  eastus2: 'EUA Leste 2',
  westus: 'EUA Oeste',
  westus2: 'EUA Oeste 2',
  westeurope: 'Europa Ocidental',
  northeurope: 'Europa Norte',
  uksouth: 'Reino Unido',
  francecentral: 'França',
  germanywestcentral: 'Alemanha',
  southeastasia: 'Sudeste Asiático',
  eastasia: 'Ásia Oriental',
  japaneast: 'Japão',
  koreacentral: 'Coreia',
  australiaeast: 'Austrália',
}

export interface SetupRow {
  label: string
  a: string
  b: string
  /** true = bate, false = não bate, null = sem dado. */
  match: boolean | null
}

type SetupKey = 'assetPack' | 'autoTrain' | 'gamepad'

/** Nomes dos idiomas deduzidos do snapshot. */
export const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  pt: 'português',
  en: 'inglês',
  es: 'espanhol',
  fr: 'francês',
  de: 'alemão',
  it: 'italiano',
  pl: 'polonês',
  ru: 'russo',
  tr: 'turco',
  zh: 'chinês',
  ja: 'japonês',
  ko: 'coreano',
}

export function languageCounts(p: ProfileFingerprint): Map<string, number> {
  const out = new Map<string, number>()
  for (const r of p.replays) if (r.setup?.language) out.set(r.setup.language, (out.get(r.setup.language) ?? 0) + 1)
  return out
}

function majority(p: ProfileFingerprint, key: SetupKey): { value: boolean | null; text: string } {
  const vals = p.replays.map((r) => r.setup?.[key]).filter((v): v is boolean => typeof v === 'boolean')
  if (!vals.length) return { value: null, text: '—' }
  const yes = vals.filter(Boolean).length
  const value = yes * 2 >= vals.length
  return { value, text: yes === 0 ? 'não' : yes === vals.length ? 'sim' : `sim em ${yes} de ${vals.length}` }
}

export function serverCounts(p: ProfileFingerprint): Map<string, number> {
  const out = new Map<string, number>()
  for (const r of p.replays) if (r.setup?.server) out.set(r.setup.server, (out.get(r.setup.server) ?? 0) + 1)
  return out
}

const total = (m: Map<string, number>) => [...m.values()].reduce((x, y) => x + y, 0)
const top = (m: Map<string, number>) => [...m].sort((x, y) => y[1] - x[1])[0]?.[0]

const serverText = (m: Map<string, number>) =>
  [...m]
    .sort((x, y) => y[1] - x[1])
    .map(([s, n]) => `${SERVER_NAMES[s] ?? s} ×${n}`)
    .join(', ') || '—'

/** Compara conexão e configuração de dois perfis. Indício à parte: não entra na nota. */
export function compareSetup(a: ProfileFingerprint, b: ProfileFingerprint): SetupRow[] {
  const rows: SetupRow[] = []
  const sa = serverCounts(a)
  const sb = serverCounts(b)
  rows.push({
    label: 'Servidores das partidas',
    a: serverText(sa),
    b: serverText(sb),
    // Com poucas partidas (ou partidas jogadas uma contra a outra) o servidor em comum não diz nada. Compara a região
    // mais frequente só quando cada conta tem pelo menos 3 partidas.
    match: total(sa) >= 3 && total(sb) >= 3 ? top(sa) === top(sb) : null,
  })
  const la = languageCounts(a)
  const lb = languageCounts(b)
  const langText = (m: Map<string, number>) =>
    [...m]
      .sort((x, y) => y[1] - x[1])
      .map(([l, n]) => `${LANGUAGE_NAMES[l] ?? l} ×${n}`)
      .join(', ') || 'sem replay gravado pela conta'
  rows.push({
    label: 'Idioma do jogo (replays gravados pela conta)',
    a: langText(la),
    b: langText(lb),
    // Idioma é traço fraco (muita gente no mesmo país), mas um idioma diferente em todas as gravações pesa contra.
    match: total(la) && total(lb) ? top(la) === top(lb) : null,
  })
  const labels: [SetupKey, string][] = [
    ['assetPack', 'Pacote de texturas HD'],
    ['autoTrain', 'Treino militar automático'],
    ['gamepad', 'Joga com controle'],
  ]
  for (const [key, label] of labels) {
    const x = majority(a, key)
    const y = majority(b, key)
    rows.push({ label, a: x.text, b: y.text, match: x.value === null || y.value === null ? null : x.value === y.value })
  }
  return rows
}
