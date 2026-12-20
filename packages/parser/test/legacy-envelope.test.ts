import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { auditReplay, fingerprintReplay, payloadSizesFor, readReplay, readReplayOverview } from '../src/index.js'

const load = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)))

// Replays antigos baixados da World's Edge na análise ao vivo (dez/2026). Antes desta correção:
// - envelope 6 (2025): "índice de lote fora de ordem: 0, esperava 1" já no 1º lote (rodapé com 8 bytes a mais);
// - envelope 5 (2024): 'Esperado nó raiz "BG", encontrado ""' (o arquivo inteiro é um bloco l33t).
describe('replays de envelopes antigos', () => {
  it('envelope 6, build 523280: lê o log inteiro com o rodapé antigo e os tamanhos do build', async () => {
    const r = await readReplay(load('oasis-3v3-build523280-envelope6.mythrec.gz'))
    expect(r.envelope.version).toBe(6)
    expect(r.build?.number).toBe(523280)
    expect(r.players.length).toBe(6)
    expect(r.commands.error).toBeNull()
    expect(r.commands.batches.length).toBe(r.envelope.ticks)
    expect(r.commands.batches[0]!.tick).toBe(1)
    expect(r.commands.end).toBe(r.envelope.commandLogEnd)
    expect(auditReplay(r).commandLogComplete).toBe(true)
    // seekShelter (71) e finishUnitTransform (23) tinham 8 e 14 bytes antes do build 557606.
    expect(r.commands.commands.find((c) => c.type === 71)!.payload.length).toBe(8)
    expect(r.commands.commands.find((c) => c.type === 23)!.payload.length).toBe(14)
    expect(fingerprintReplay(r).length).toBe(6)
  })

  it('envelope 5, build 490745: descompacta o arquivo inteiro e lê o log até o fim dos dados', async () => {
    const overview = await readReplayOverview(load('marsh-1v1-build490745-envelope5.mythrec.gz'))
    expect(overview.envelope.version).toBe(5)
    expect(overview.header.token).toBe('BG')
    expect(overview.build?.number).toBe(490745)
    expect(overview.players.map((p) => p.name)).toEqual(['Persian', 'RuinedKing'])
    expect(overview.recorderPlayer).toBe(2)

    const r = await readReplay(load('marsh-1v1-build490745-envelope5.mythrec.gz'))
    expect(r.commands.error).toBeNull()
    expect(r.commands.batches.length).toBe(11843)
    expect(r.envelope.ticks).toBe(11843)
    expect(r.envelope.durationSecs).toBeCloseTo(592.15)
    expect(r.commands.end).toBe(r.envelope.commandLogEnd)
    expect(r.commands.commands.find((c) => c.type === 4)!.payload.length).toBe(28)
    expect(fingerprintReplay(r).length).toBe(2)
  })

  it('envelope 6, build 534149: finishUnitTransform já tem 18 bytes e seekShelter 12', async () => {
    const r = await readReplay(load('alfheim-3v3-build534149-envelope6.mythrec.gz'))
    expect(r.build?.number).toBe(534149)
    expect(r.commands.error).toBeNull()
    expect(r.commands.batches.length).toBe(r.envelope.ticks)
    expect(r.commands.end).toBe(r.envelope.commandLogEnd)
    expect(r.commands.commands.find((c) => c.type === 23)!.payload.length).toBe(18)
    expect(r.commands.commands.find((c) => c.type === 71)!.payload.length).toBe(12)
  })

  it('arquivo vazio da fonte: diz que está vazio', async () => {
    const { gzipSync } = await import('node:zlib')
    await expect(readReplay(new Uint8Array(gzipSync(Buffer.from([0x15, 0x37, 0x7b, 0xd8]))))).rejects.toThrow(/vazio ou corrompido/)
  })

  it('tamanhos por build', () => {
    expect(payloadSizesFor(490745)[4]).toBe(28)
    expect(payloadSizesFor(502628)[4]).toBe(32)
    expect(payloadSizesFor(523280)).toMatchObject({ 23: 14, 41: 41, 71: 8, 72: 13 })
    expect(payloadSizesFor(534149)).toMatchObject({ 23: 18, 41: 45, 71: 12, 72: 13 })
    // Partida 15476765 (build 533324): o finishUnitTransform já tinha 18 bytes; com 14 parava no lote 8184 de 30072.
    expect(payloadSizesFor(533324)).toMatchObject({ 23: 18, 41: 41, 71: 8, 72: 13 })
  })
})
