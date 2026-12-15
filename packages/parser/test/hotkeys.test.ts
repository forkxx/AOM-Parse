import { describe, expect, it } from 'vitest'
import { hotkeySimilarity } from '../src/index.js'

describe('hotkeySimilarity', () => {
  it('mesmas teclas = 1, teclas diferentes = 0, sem grupos = null', () => {
    const a = { cgAssignKeys: [0, 0.5, 0.5, 0, 0, 0, 0, 0, 0, 0] }
    expect(hotkeySimilarity(a, { cgAssignKeys: [0, 1, 1, 0, 0, 0, 0, 0, 0, 0] })).toBeCloseTo(1)
    expect(hotkeySimilarity(a, { cgAssignKeys: [0, 0, 0, 0, 0, 0, 0, 1, 1, 0] })).toBeCloseTo(0)
    expect(hotkeySimilarity(a, { cgAssignKeys: null })).toBeNull()
  })

  it('pula medidas que faltam de um lado e usa as outras', () => {
    const a = { cgAssignKeys: [1, 1, 0, 0, 0, 0, 0, 0, 0, 0], cgAssignPerMin: 2 }
    const b = { cgAssignKeys: [1, 1, 0, 0, 0, 0, 0, 0, 0, 0], cgAssignPerMin: 2, cgRoleKeys: new Array(20).fill(0.05), cgCommandFrac: 0.3 }
    expect(hotkeySimilarity(a, b)).toBeCloseTo(1)
    expect(hotkeySimilarity(a, { ...b, cgAssignPerMin: 8 })!).toBeLessThan(1)
  })
})
