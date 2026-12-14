import { describe, expect, it } from 'vitest'
import { needsReparse, PARSER_VERSION } from '../src/index.js'

describe('versão do parser', () => {
  it('pede reprocessamento só para builds afetados por uma correção posterior', () => {
    expect(needsReparse(null, 595758)).toBe(true)
    expect(needsReparse(1, 592914)).toBe(true)
    expect(needsReparse(1, 601511)).toBe(false)
    expect(needsReparse(PARSER_VERSION, 595758)).toBe(false)
    expect(needsReparse(1, null)).toBe(false)
  })
})
