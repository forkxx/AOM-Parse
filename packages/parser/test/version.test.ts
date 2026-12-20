import { describe, expect, it } from 'vitest'
import { needsReparse, PARSER_VERSION } from '../src/index.js'

describe('versão do parser', () => {
  it('pede reprocessamento para builds afetados por uma correção posterior', () => {
    // Versão 2: só builds antigos (prequeueTech).
    expect(needsReparse(null, 595758)).toBe(true)
    expect(needsReparse(1, 592914)).toBe(true)
    // Versão 3 (novas medidas de comportamento) vale para todos os builds, inclusive sem build conhecido.
    expect(needsReparse(1, 601511)).toBe(true)
    expect(needsReparse(2, 610000)).toBe(true)
    expect(needsReparse(2, null)).toBe(true)
    // Versão 4: envelopes antigos (até o build 559086).
    expect(needsReparse(3, 559086)).toBe(true)
    // Versão 5: tamanhos dos builds 502628 a 557605.
    expect(needsReparse(4, 534149)).toBe(true)
    // Versão 6 (trecho dos 10 primeiros minutos) vale para todos os builds.
    expect(needsReparse(5, 595758)).toBe(true)
    expect(needsReparse(5, null)).toBe(true)
    expect(needsReparse(PARSER_VERSION, 595758)).toBe(false)
    expect(needsReparse(PARSER_VERSION, null)).toBe(false)
  })
})
