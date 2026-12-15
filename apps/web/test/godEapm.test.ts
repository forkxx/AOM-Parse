import { describe, expect, it } from 'vitest'
import type { ProfileFingerprint } from '@aom-parse/parser'
import { godEapmData } from '../src/SmurfVisuals'

const prof = (replays: [number, number, number][]) =>
  ({ replays: replays.map(([civId, eapm, minutes]) => ({ civId, minutes, features: { eapm } })) }) as unknown as ProfileFingerprint
const names: Record<number, string> = { 1: 'zeus', 2: 'isis', 3: 'thor', 4: 'zeus' }

describe('godEapmData', () => {
  it('faz a média ponderada pelos minutos, junta ids com o mesmo nome e põe os deuses em comum primeiro', () => {
    const a = prof([
      [1, 100, 10],
      [4, 40, 30],
      [2, 80, 10],
      [2, 80, 10],
      [2, 80, 10],
    ])
    const b = prof([
      [1, 90, 20],
      [3, 60, 10],
    ])
    const rows = godEapmData(a, b, (id) => names[id]!)
    expect(rows.map((r) => r.god)).toEqual(['zeus', 'isis', 'thor'])
    expect(rows[0]).toMatchObject({ a: 55, b: 90, na: 2, nb: 1, both: true })
    expect(rows[1]).toMatchObject({ a: 80, b: null, na: 3, nb: 0, both: false })
    expect(rows[2]).toMatchObject({ a: null, b: 60 })
  })
})
