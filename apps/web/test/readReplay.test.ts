import { expect, test } from 'vitest'
import { poolSize } from '../src/readReplay'

test('leitores conforme o aparelho', () => {
  expect(poolSize(8, 8)).toBe(4)
  expect(poolSize(8, 4)).toBe(2)
  expect(poolSize(8, 2)).toBe(1)
  // iPhone: tela de toque que não informa a memória.
  expect(poolSize(6, undefined, true)).toBe(2)
  expect(poolSize(8, undefined)).toBe(4)
})
