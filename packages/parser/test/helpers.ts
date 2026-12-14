import { deflateSync, gzipSync } from 'node:zlib'

/** Monta um nó: token (2 bytes ASCII) + uint32 LE com o tamanho + conteúdo. */
export function node(token: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(...payload)
  const out = new Uint8Array(6 + body.length)
  out.set([token.charCodeAt(0), token.charCodeAt(1)], 0)
  new DataView(out.buffer).setUint32(2, body.length, true)
  out.set(body, 6)
  return out
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

/** Empacota dados como um .mythrec: "l33t" + uint32 tamanho + zlib. */
export function toMythrec(data: Uint8Array): Uint8Array {
  const head = new Uint8Array(8)
  head.set([0x6c, 0x33, 0x33, 0x74], 0)
  new DataView(head.buffer).setUint32(4, data.length, true)
  return concat(head, new Uint8Array(deflateSync(data)))
}

export function gzip(data: Uint8Array): Uint8Array {
  return new Uint8Array(gzipSync(data))
}

export const bytes = (...b: number[]) => new Uint8Array(b)
