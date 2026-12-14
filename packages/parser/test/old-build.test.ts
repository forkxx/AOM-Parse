import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { auditReplay, commandDetail, fingerprintPlayer, payloadSizesFor, readReplay } from '../src/index.js'

// Partida 3v3 em kii, build 595758 (março/2026), gravada pelo Afim (jogador 3). Antes do build 601511 o prequeueTech
// tinha 13 bytes; lido com 16, o log saía do alinhamento no 1º prequeueTech e a leitura parava no lote 2016 de 2473.
describe('replay de build antigo (595758)', () => {
  it('usa o layout do build e lê o log inteiro', async () => {
    expect(payloadSizesFor(595758)[72]).toBe(13)
    expect(payloadSizesFor(601511)[72]).toBe(16)
    expect(payloadSizesFor(null)[72]).toBe(16)

    const r = await readReplay(new Uint8Array(readFileSync(new URL('../fixtures/kii-afim-3v3-build595758.mythrec', import.meta.url))))
    expect(r.build?.number).toBe(595758)
    expect(r.players.length).toBe(6)
    expect(r.commands.error).toBeNull()
    expect(r.commands.batches.length).toBe(r.envelope.ticks)
    expect(r.commands.end).toBe(r.envelope.commandLogEnd)
    expect(auditReplay(r).commandLogComplete).toBe(true)

    const pq = r.commands.commands.find((c) => c.type === 72)!
    expect(pq.payload.length).toBe(13)
    expect(commandDetail(pq, r.tables)).toMatchObject({ kind: 'prequeueTech' })
    expect((commandDetail(pq, r.tables) as { tech: string | null }).tech).not.toBeNull()

    const afim = r.players.find((p) => p.name === 'Afim')!
    expect(r.recorderPlayer).toBe(afim.id)
    // Os grupos de controle dos jogadores aparecem depois do ponto onde a leitura parava.
    const groups = r.commands.commands.filter((c) => c.type === 37)
    expect(groups.length).toBeGreaterThan(100)
    expect(fingerprintPlayer(r, r.commands, afim.id)).not.toBeNull()
  })
})
