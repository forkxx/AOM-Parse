import { describe, expect, it } from 'vitest'
import { countryZone, estimateRegion, serverZone } from '../src/region.js'

describe('região pelo servidor', () => {
  it('classifica servidores e países', () => {
    expect(serverZone('brazilsouth')).toBe('SA')
    expect(serverZone('southcentralus')).toBe('NA')
    expect(serverZone('eastus2')).toBe('NA')
    expect(serverZone('westeurope')).toBe('EU')
    expect(serverZone('uksouth')).toBe('EU')
    expect(serverZone('southeastasia')).toBe('ASIA')
    expect(serverZone('australiaeast')).toBe('OCE')
    expect(serverZone('desconhecido')).toBeNull()
    expect(countryZone('BR')).toBe('SA')
    expect(countryZone('mx')).toBe('NA')
    expect(countryZone('xx')).toBeNull()
  })

  it('servidor no Brasil contra europeus é voto forte para a América do Sul', () => {
    const m = { server: 'brazilsouth', others: ['de'] }
    const r = estimateRegion([m, m, m, m], 'br')
    expect(r).toMatchObject({ zone: 'SA', confidence: 'alta', informative: 4, consistent: true })
  })

  it('partida em que o servidor é do continente do adversário não conta como voto', () => {
    const r = estimateRegion([{ server: 'westeurope', others: ['fr'] }, { server: 'brazilsouth', others: ['br'] }], 'br')
    expect(r).toMatchObject({ zone: null, confidence: 'nenhuma', usable: 2, informative: 0, consistent: null })
  })

  it('conta com bandeira do Brasil jogando em servidor europeu contra americanos não bate', () => {
    const r = estimateRegion(
      [
        { server: 'westeurope', others: ['us'] },
        { server: 'northeurope', others: ['ca', 'us'] },
        { server: 'westeurope', others: ['br'] },
      ],
      'br',
    )
    expect(r).toMatchObject({ zone: 'EU', confidence: 'média', informative: 3, flagZone: 'SA', consistent: false })
  })

  it('ignora partidas com país desconhecido', () => {
    expect(estimateRegion([{ server: 'brazilsouth', others: [null] }], 'br').usable).toBe(0)
  })
})
