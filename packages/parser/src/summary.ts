import { TICKS_PER_SECOND, type GameCommand } from './commands.js'
import type { Replay } from './index.js'

/**
 * Resumo legível de uma partida, no estilo das páginas de partida do aomstats: unidades mais treinadas, poderes
 * divinos, avanços de era, mercado e eAPM por minuto. Mesmas regras do restoration (parser/stats.go).
 */

export interface TimedName {
  name: string
  /** Segundos de jogo em que o comando foi dado (não quando terminou). */
  secs: number
}

export interface AgeUp extends TimedName {
  age: 'Clássica' | 'Heroica' | 'Mítica'
  /** Deus menor escolhido. */
  god: string
}

export interface PlayerSummary {
  player: number
  /** Ações efetivas por minuto na partida toda. */
  eapm: number
  /** eAPM minuto a minuto (índice 0 = primeiro minuto). */
  eapmByMinute: number[]
  /** Unidades treinadas (sem aldeões), da mais treinada para a menos. */
  units: { name: string; count: number }[]
  villagers: number
  buildings: { name: string; count: number }[]
  ageUps: AgeUp[]
  godPowers: TimedName[]
  techs: TimedName[]
  market: { bought: Record<'food' | 'wood', number>; sold: Record<'food' | 'wood', number> }
}

export interface MatchSummary {
  durationSecs: number
  /** Nome do deus maior por índice de civ (gameplayerNciv). */
  gods: string[]
  players: PlayerSummary[]
}

const AGES = [
  ['ClassicalAge', 'Clássica'],
  ['HeroicAge', 'Heroica'],
  ['MythicAge', 'Mítica'],
] as const

/** Sufixos de "<Era>Age<X>" que não são deuses menores (deuses maiores e marcadores de civilização). */
const NOT_MINOR_GOD = new Set(
  'Zeus Hades Poseidon Ra Isis Set Thor Odin Loki Freyr Kronos Oranos Gaia Demeter Fuxi Nuwa Shennong Amaterasu Tsukuyomi Susanoo Huitzilopochtli Tezcatlipoca Quetzalcoatl Greek Egyptian Norse Atlantean Chinese Japanese Aztec General'.split(
    ' ',
  ),
)

const VILLAGER = /^(Villager|Kuafu|Dwarf$|Gatherer|Laborer)/

/** "TigerCavalry" → "Tiger Cavalry". */
export function prettyName(name: string): string {
  return name
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim()
}

function i32(payload: Uint8Array, at: number): number {
  return new DataView(payload.buffer, payload.byteOffset + at, 4).getInt32(0, true)
}

function f32(payload: Uint8Array, at: number): number {
  return new DataView(payload.buffer, payload.byteOffset + at, 4).getFloat32(0, true)
}

const secsOf = (c: GameCommand) => c.tick / TICKS_PER_SECOND

function countSorted(map: Map<string, number>) {
  return [...map].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
}

export function summarizeReplay(replay: Replay): MatchSummary {
  const t = replay.tables
  const durationSecs = replay.envelope.durationSecs
  const minutes = Math.max(1, Math.ceil(durationSecs / 60))
  const at = <T>(list: T[], i: number): T | undefined => (i >= 0 && i < list.length ? list[i] : undefined)

  const players = replay.players.map((p): PlayerSummary => {
    const cmds = replay.commands.commands.filter((c) => c.player === p.id)
    const eapmByMinute = new Array<number>(minutes).fill(0)
    const units = new Map<string, number>()
    const buildings = new Map<string, number>()
    const godPowers: TimedName[] = []
    const techs: TimedName[] = []
    const ageUps: AgeUp[] = []
    const market = { bought: { food: 0, wood: 0 }, sold: { food: 0, wood: 0 } }
    let villagers = 0
    let eapmTotal = 0

    for (const c of cmds) {
      const secs = secsOf(c)
      if (c.eapm) {
        eapmTotal++
        const m = Math.min(minutes - 1, Math.floor(secs / 60))
        eapmByMinute[m] = (eapmByMinute[m] ?? 0) + 1
      }
      switch (c.name) {
        case 'train': {
          const name = at(t.protos, i32(c.payload, 8))
          if (!name) break
          const n = c.payload.byteOffset + 18 < c.payload.buffer.byteLength ? new Uint8Array(c.payload.buffer, c.payload.byteOffset + 18, 1)[0] ?? 1 : 1
          const count = n > 0 && n < 50 ? n : 1
          if (VILLAGER.test(name)) villagers += count
          else units.set(name, (units.get(name) ?? 0) + count)
          break
        }
        case 'build': {
          const name = at(t.protos, i32(c.payload, 8))
          if (name) buildings.set(name, (buildings.get(name) ?? 0) + 1)
          break
        }
        case 'useProtoPower': {
          const power = at(t.powers, i32(c.payload, 52))
          if (power?.godPower) godPowers.push({ name: power.name, secs })
          break
        }
        case 'marketBuySell': {
          const res = i32(c.payload, 8) === 1 ? 'wood' : i32(c.payload, 8) === 2 ? 'food' : null
          const q = f32(c.payload, 16)
          if (res && Number.isFinite(q)) {
            if (q < 0) market.sold[res] += -q
            else market.bought[res] += q
          }
          break
        }
        case 'research':
        case 'prequeueTech': {
          // prequeueTech tem 8 bytes 0xff antes do id; research tem o id em +8. Os dois ficam no mesmo lugar.
          const name = at(t.techs, i32(c.payload, 8))
          if (!name) break
          const age = AGES.find(([prefix]) => name.startsWith(prefix))
          if (age) {
            const god = name.slice(age[0].length)
            if (!NOT_MINOR_GOD.has(god)) {
              // Vale a última escolha de cada era (o jogador pode trocar antes de confirmar).
              const i = ageUps.findIndex((a) => a.age === age[1])
              const entry: AgeUp = { age: age[1], god, name, secs: i >= 0 ? (ageUps[i]?.secs ?? secs) : secs }
              if (i >= 0) ageUps[i] = entry
              else ageUps.push(entry)
            }
          } else if (c.name === 'research' && !techs.some((x) => x.name === name)) {
            techs.push({ name, secs })
          }
          break
        }
      }
    }

    return {
      player: p.id,
      eapm: durationSecs > 0 ? eapmTotal / (durationSecs / 60) : 0,
      eapmByMinute,
      units: countSorted(units),
      villagers,
      buildings: countSorted(buildings),
      ageUps,
      godPowers,
      techs,
      market,
    }
  })

  return { durationSecs, gods: t.gods, players }
}
