/**
 * Extrai o id de perfil (o mesmo id da Relic/World's Edge usado pelo aomstats.io e pelo aom.gg) de um link ou número.
 * Aceita:
 * - número direto: `1077740313`;
 * - aomstats.io: `https://aomstats.io/profile/1077740313`;
 * - aom.gg: link de perfil com o número no caminho (`/profile/1077740313`, `/player/…`, `/profiles/…/matches`) ou em
 *   `?profileId=`. Links de partida ou de download de replay do aom.gg têm o id da partida, não o do perfil: são recusados.
 */
export function parseProfileId(input: string): number | null {
  const s = input.trim()
  if (!s) return null
  if (/^\d{3,}$/.test(s)) return Number(s)

  const looksLikeUrl = /^(https?:\/\/)?([\w-]+\.)+[a-z]{2,}(\/|$|\?)/i.test(s)
  if (!looksLikeUrl) {
    const m = s.match(/(\d{3,})/)
    return m ? Number(m[1]) : null
  }
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  const segments = url.pathname.split('/').filter(Boolean).map((x) => decodeURIComponent(x))
  const digits = (x: string | null | undefined) => (x && /^\d{3,}$/.test(x) ? Number(x) : null)

  for (const key of ['profileId', 'profile_id', 'profileID', 'profile']) {
    const v = digits(url.searchParams.get(key))
    if (v) return v
  }
  const after = (names: string[]) => {
    for (let i = 0; i < segments.length - 1; i++) if (names.includes(segments[i]!.toLowerCase())) return digits(segments[i + 1])
    return null
  }
  if (host === 'aom.gg' || host.endsWith('.aom.gg')) {
    const profile = after(['profile', 'profiles', 'player', 'players', 'user', 'users', 'stats'])
    if (profile) return profile
    // Partidas e replays: o número é da partida.
    if (segments.some((x) => /^(replays?|match(es)?|games?)$/i.test(x))) return null
    return segments.map(digits).find((x) => x) ?? null
  }
  if (host === 'aomstats.io' || host.endsWith('.aomstats.io')) {
    return after(['profile', 'profiles', 'player']) ?? null
  }
  return segments.map(digits).find((x) => x) ?? null
}
