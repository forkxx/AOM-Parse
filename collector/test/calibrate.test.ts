import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { applyCalibration, CALIBRATION, fingerprintReplay, readReplay, type ReplayFingerprint } from '@aom-parse/parser'
import { auc, calibrate, calibrationSource, civFactors, fitLogistic } from '../src/calibrate.js'
import type { StoredRow } from '../src/similarity.js'

const dir = new URL('../../packages/parser/fixtures/', import.meta.url)

describe('calibração com o banco', async () => {
  const prints: ReplayFingerprint[] = []
  for (const f of readdirSync(dir)) prints.push(...fingerprintReplay(await readReplay(new Uint8Array(readFileSync(new URL(f, dir))))))

  it('AUC e curva logística', () => {
    expect(auc([3, 4, 5], [0, 1, 2])).toBe(1)
    expect(auc([0, 1], [2, 3])).toBe(0)
    expect(auc([1, 1], [1, 1])).toBe(0.5)
    const l = fitLogistic([0.8, 0.85, 0.9, 0.7], [0.3, 0.4, 0.45, 0.5])
    expect(l.a).toBeGreaterThan(0)
    expect(1 / (1 + Math.exp(-(l.a * 0.9 + l.b)))).toBeGreaterThan(0.5)
    expect(1 / (1 + Math.exp(-(l.a * 0.3 + l.b)))).toBeLessThan(0.5)
  })

  it('fator por deus leva a mediana do deus à da base', () => {
    const fake = (civId: number, eapm: number) => ({ ...prints[0]!, civId, features: { ...prints[0]!.features, eapm } })
    const list = [...Array.from({ length: 120 }, () => fake(1, 60)), ...Array.from({ length: 120 }, () => fake(2, 90))]
    const f = civFactors(list)
    expect(f[1]!.eapm! * 60).toBeCloseTo(f[2]!.eapm! * 90, 0)
  })

  it('calibra contas sintéticas e só grava pesos que melhoram nos pares de teste', () => {
    const rows: StoredRow[] = []
    for (let id = 1; id <= 200; id++)
      for (let k = 0; k < 8; k++) {
        const base = prints[id % prints.length]!
        rows.push({ match_id: k * 1000 + Math.floor(id / 2), profile_id: id, start: k, upload: false, data: { ...base, profileId: id } })
      }
    const r = calibrate(rows)
    expect(r.positives).toBe(200)
    expect(r.negatives).toBeGreaterThan(0)
    if (r.accepted) expect(r.aucLearned).toBeGreaterThanOrEqual(r.aucFixed + 0.005)
    else expect(r.calibration.groupWeights).toBeUndefined()
    applyCalibration({})
    expect(CALIBRATION).toEqual({})
  })

  it('regrava só o objeto no arquivo de calibração', () => {
    const src = readFileSync(new URL('../../packages/parser/src/calibration.ts', import.meta.url), 'utf8')
    const out = calibrationSource(src, { computedAt: '2026-12-20', logistic: { a: 9, b: -6 } })
    expect(out).toContain('"computedAt": "2026-12-20"')
    expect(out).toContain('export function applyCalibration')
    expect(out).toContain('export interface Calibration')
  })
})
