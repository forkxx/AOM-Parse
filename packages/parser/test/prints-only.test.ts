import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { inflateUntil } from '../src/decompress.js'
import { fingerprintReplay, readReplay } from '../src/index.js'
import { bytes } from './helpers.js'

const dir = new URL('../fixtures/', import.meta.url)
const files = readdirSync(dir).filter((f) => /\.mythrec(\.gz)?$/.test(f))

describe('leitura só para a impressão digital', () => {
  it.each(files)('dá o mesmo resultado da leitura completa: %s', async (name) => {
    const file = new Uint8Array(readFileSync(new URL(name, dir)))
    const full = await readReplay(file)
    const part = await readReplay(file, { printsOnly: true })
    expect(fingerprintReplay(part)).toEqual(fingerprintReplay(full))
    const used = (r: typeof full) => [r.map, r.build, r.seed, r.settings?.gameGuid, r.players, r.recorderPlayer, r.snapshot?.recorderLanguage]
    expect(used(part)).toEqual(used(full))
    expect(part.decompressedSize).toBeLessThanOrEqual(full.decompressedSize)
  }, 60_000)

  it('desiste (null) quando o stream está corrompido, para a leitura completa assumir', async () => {
    expect(await inflateUntil(bytes(0x78, 0x9c, 1, 2, 3, 4), 1000, () => true)).toBeNull()
  })
})
