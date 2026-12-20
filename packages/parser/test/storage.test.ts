import { describe, expect, it } from 'vitest'
import { decodeFingerprint, encodeFingerprint, type ReplayFingerprint } from '../src/index.js'

const fp = {
  profileId: 7,
  name: 'x',
  civId: 2,
  map: 'm',
  minutes: 12.3456789,
  commandCount: 100,
  counts: { cgAssign: 4, cgUse: 10, actions: 100 },
  features: {
    bigrams: Array.from({ length: 169 }, (_, i) => (i === 5 ? 0.123456789 : i === 40 ? 0.876543211 : 0)),
    mix: [0.5, 0.25, 0.25],
    cgAssignKeys: null,
    eapm: 55.55555,
  },
} as unknown as ReplayFingerprint

describe('formato compacto das impressões digitais', () => {
  it('fica menor e volta igual (com 4 casas)', () => {
    const text = encodeFingerprint(fp)
    expect(text.length).toBeLessThan(JSON.stringify(fp).length / 2)
    const back = decodeFingerprint(text)
    expect(back.features.bigrams).toHaveLength(169)
    expect(back.features.bigrams![5]).toBe(0.1235)
    expect(back.features.bigrams![6]).toBe(0)
    expect(back.features.eapm).toBe(55.5556)
    expect(back.minutes).toBe(12.3457)
    expect(back.counts).toEqual(fp.counts)
  })
  it('lê o formato antigo (JSON comum)', () => {
    expect(decodeFingerprint(JSON.stringify(fp))).toEqual(JSON.parse(JSON.stringify(fp)))
  })
})
