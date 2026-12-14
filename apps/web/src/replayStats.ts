import { prettyName, TICKS_PER_SECOND, type Replay } from '@aom-parse/parser'

/**
 * Números para os gráficos da análise de replay (sugestões 13 e 16), tirados direto do log de comandos.
 * Só leitura para exibição: não muda nada do Smurf Detector.
 */

export type EventKind = 'train' | 'build' | 'research' | 'power'

export interface TimelineEvent {
  kind: EventKind
  name: string
  /** Segundos de jogo da primeira ordem da janela. */
  sec: number
  /** Ordens do mesmo tipo dentro da mesma janela de BUCKET_SECS. */
  count: number
  /** Nome e quantidade de cada item da janela, para a dica ao passar o mouse. */
  items: { name: string; count: number }[]
}

export interface PlayerStats {
  id: number
  /** Ctrl+N por tecla (1..9, 0): vezes que o jogador criou ou alterou cada grupo de controle. */
  groupKeys: number[]
  /** Treinos, construções, pesquisas e poderes divinos, em ordem de tempo. */
  events: TimelineEvent[]
}

export const BUCKET_SECS = 30
const AGE_TECH = /^(Classical|Heroic|Mythic)Age/
const SKIP_PROTO = /^Wall/

function i32(bytes: Uint8Array, at: number): number {
  if (at < 0 || at + 4 > bytes.length) return -1
  return new DataView(bytes.buffer, bytes.byteOffset + at, 4).getInt32(0, true)
}

function groupKey(payload: Uint8Array): number {
  const n = i32(payload, 9)
  if (n >= 1 && n <= 9) return n - 1
  if (n === 0 || n === 10) return 9
  return -1
}

export function replayStats(replay: Replay): PlayerStats[] {
  const t = replay.tables
  const pick = <T>(list: T[], i: number): T | undefined => (i >= 0 && i < list.length ? list[i] : undefined)

  return replay.players.map((p) => {
    const groupKeys = new Array<number>(10).fill(0)
    const buckets = new Map<string, TimelineEvent>()
    let lastAssign = ''
    const add = (kind: EventKind, name: string, sec: number) => {
      const k = `${kind}:${Math.floor(sec / BUCKET_SECS)}`
      const pretty = prettyName(name)
      let ev = buckets.get(k)
      if (!ev) buckets.set(k, (ev = { kind, name: pretty, sec, count: 0, items: [] }))
      ev.count++
      const item = ev.items.find((x) => x.name === pretty)
      if (item) item.count++
      else ev.items.push({ name: pretty, count: 1 })
    }
    for (const c of replay.commands.commands) {
      if (c.player !== p.id) continue
      const sec = c.tick / TICKS_PER_SECOND
      switch (c.type) {
        case 37: {
          if (c.payload[8] !== 1) break
          const key = groupKey(c.payload)
          const id = `${c.tick}:${key}`
          if (key >= 0 && id !== lastAssign) {
            groupKeys[key]!++
            lastAssign = id
          }
          break
        }
        case 2: {
          const name = pick(t.protos, i32(c.payload, 8))
          if (name) add('train', name, sec)
          break
        }
        case 3: {
          const name = pick(t.protos, i32(c.payload, 8))
          if (name && !SKIP_PROTO.test(name)) add('build', name, sec)
          break
        }
        case 1: {
          const name = pick(t.techs, i32(c.payload, 8))
          // As eras já aparecem marcadas no topo da linha do tempo.
          if (name && !AGE_TECH.test(name)) add('research', name, sec)
          break
        }
        case 12: {
          const power = pick(t.powers, i32(c.payload, 52))
          if (power?.godPower) add('power', power.name, sec)
          break
        }
      }
    }
    return { id: p.id, groupKeys, events: [...buckets.values()].sort((a, b) => a.sec - b.sec) }
  })
}
