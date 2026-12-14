import { BinaryReader } from './binary.js'
import { findNode, type HeaderNode } from './header.js'

/**
 * Linha de geração do mapa (nó BG/J1/RN), achada na calibração de dez/2026 com 21 replays de 2 a 6 jogadores.
 *
 * Formato: duas strings do replay (u32 tamanho + UTF-16): o nome do mapa e a linha `0/<mapa>.xs/<semente>/<n>/` seguida de `<time>/<civ>/<cor>` para cada um dos
 * n jogadores, na ordem dos ids, e alguns números de opções no fim. O time aqui é o time real da partida (1, 2...), mesmo
 * quando o lobby grava `gameplayerNteamid = -1` (times sorteados ou lobby sem trava de times).
 */
export interface MapScriptPlayer {
  /** Id do jogador (1..n), pela posição na lista. */
  id: number
  /** Time real, base 0 (o RN grava base 1). */
  team: number
  civId: number
  color: number
}

export interface MapScript {
  /** Arquivo do script do mapa, ex. "oasis.xs". */
  script: string
  seed: number
  players: MapScriptPlayer[]
  /** Texto cru, para estudo. */
  raw: string
}

export function parseMapScriptLine(raw: string): MapScript | null {
  const parts = raw.split('/')
  const at = parts.findIndex((p) => p.endsWith('.xs'))
  if (at < 0 || at + 2 >= parts.length) return null
  const nums = parts.slice(at + 1).map((p) => (/^-?\d+$/.test(p) ? Number(p) : NaN))
  const [seed, n] = nums
  if (seed === undefined || n === undefined || !Number.isInteger(n) || n < 1 || n > 12 || nums.length < 2 + 3 * n) return null
  const players: MapScriptPlayer[] = []
  for (let i = 0; i < n; i++) {
    const [team, civId, color] = nums.slice(2 + 3 * i, 5 + 3 * i)
    if (![team, civId, color].every((x) => Number.isInteger(x))) return null
    players.push({ id: i + 1, team: team! - 1, civId: civId!, color: color! })
  }
  return { script: parts[at]!, seed, players, raw }
}

/** Lê o nó BG/J1/RN. Retorna null se não existir ou não tiver o formato esperado. */
export function readMapScript(data: Uint8Array, root: HeaderNode): MapScript | null {
  const rn = findNode(root, 'BG/J1/RN')
  if (!rn || rn.length < 8) return null
  const r = new BinaryReader(data)
  const end = rn.offset + 6 + rn.length
  const name = r.recString(rn.offset + 6)
  if (name.end + 4 > end) return null
  const line = r.recString(name.end)
  return line.end <= end ? parseMapScriptLine(line.value) : null
}
