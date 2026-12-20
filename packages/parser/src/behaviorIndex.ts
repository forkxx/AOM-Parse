/**
 * Índice de comportamento em binário: a impressão digital agregada de cada conta comparável, que o Smurf Detector baixa
 * para comparar uma análise ao vivo com o banco inteiro. Em JSON eram ~5,9 MB (3.598 contas em 19/12/2026); aqui cada
 * número vira 2 bytes (quantizado na faixa daquele campo) e as listas quase vazias vão esparsas.
 *
 * Formato: u32 (tamanho do cabeçalho) + cabeçalho JSON + corpo. O cabeçalho traz os campos (nome, tipo, faixa) e, por
 * conta, [id, nome, replays, país]; o corpo traz os campos de cada conta, na ordem do cabeçalho:
 * - número: u16 (65535 = null);
 * - lista: u8 com o tamanho (255 = null) e os valores em u16; lista esparsa: u8 com quantos não são zero e pares
 *   (u8 posição, u16 valor).
 * O gerador fica no cálculo diário (collector/src/similar-main.ts) e o leitor no site. O arredondamento é menor que o
 * do JSON antigo (faixa ÷ 65.534).
 */
import type { Features } from './fingerprint.js'

type Kind = 'n' | 'a' | 's' | 'o'
/** [campo, tipo, mínimo, máximo]. 'o' = objeto pequeno guardado como JSON no cabeçalho (ex.: events). */
type FieldSpec = [string, Kind, number, number]

export interface BehaviorEntry {
  profileId: number
  name: string
  replays: number
  country: string | null
  features: Features
}

interface Header {
  v: 1
  computedAt: number | null
  fields: FieldSpec[]
  accounts: [number, string, number, string | null][]
  /** Campos 'o' por conta (na mesma ordem). */
  objects: Record<string, unknown[]>
}

const NULL16 = 65535
const NULL8 = 255
const SPARSE_MIN = 20

export function encodeBehaviorIndex(entries: BehaviorEntry[], computedAt: number | null): Uint8Array {
  // Campos e faixas a partir dos dados.
  const kinds = new Map<string, { kind: Kind; min: number; max: number; zeros: number; total: number }>()
  for (const e of entries)
    for (const [k, v] of Object.entries(e.features)) {
      let f = kinds.get(k)
      const kind: Kind = Array.isArray(v) ? 'a' : typeof v === 'number' ? 'n' : v && typeof v === 'object' ? 'o' : (f?.kind ?? 'n')
      if (!f) kinds.set(k, (f = { kind, min: Infinity, max: -Infinity, zeros: 0, total: 0 }))
      if (v === null || v === undefined) continue
      f.kind = kind
      const xs = Array.isArray(v) ? (v as number[]) : typeof v === 'number' ? [v] : []
      for (const x of xs) {
        if (x < f.min) f.min = x
        if (x > f.max) f.max = x
        if (x === 0) f.zeros++
        f.total++
      }
      if (Array.isArray(v) && v.length >= SPARSE_MIN) f.kind = 'a'
    }
  const fields: FieldSpec[] = [...kinds].map(([k, f]) => {
    const sparse = f.kind === 'a' && f.total > 0 && f.zeros * 2 > f.total && entries.some((e) => ((e.features as unknown as Record<string, unknown[]>)[k]?.length ?? 0) >= SPARSE_MIN)
    const min = Number.isFinite(f.min) ? f.min : 0
    const max = Number.isFinite(f.max) && f.max > min ? f.max : min + 1
    return [k, sparse ? 's' : f.kind, min, max]
  })
  const objects: Record<string, unknown[]> = {}
  for (const [k, kind] of fields) if (kind === 'o') objects[k] = entries.map((e) => (e.features as unknown as Record<string, unknown>)[k] ?? null)
  const header: Header = {
    v: 1,
    computedAt,
    fields,
    accounts: entries.map((e) => [e.profileId, e.name, e.replays, e.country]),
    objects,
  }
  const head = new TextEncoder().encode(JSON.stringify(header))
  const bytes: number[] = []
  const u8 = (x: number) => bytes.push(x & 255)
  const u16 = (x: number) => bytes.push(x & 255, (x >> 8) & 255)
  for (const e of entries) {
    const feats = e.features as unknown as Record<string, unknown>
    for (const [k, kind, min, max] of fields) {
      const q = (x: number) => Math.max(0, Math.min(65534, Math.round(((x - min) / (max - min)) * 65534)))
      const v = feats[k]
      if (kind === 'o') continue
      if (kind === 'n') u16(typeof v === 'number' ? q(v) : NULL16)
      else if (!Array.isArray(v)) u8(NULL8)
      else if (kind === 'a') {
        const xs = v.slice(0, 254) as number[]
        u8(xs.length)
        for (const x of xs) u16(q(x))
      } else {
        const xs = v as number[]
        const nz = xs.map((x, i) => [i, x] as const).filter(([, x]) => x !== 0).slice(0, 254)
        u8(xs.length > 254 ? 254 : xs.length)
        u8(nz.length)
        for (const [i, x] of nz) (u8(i), u16(q(x)))
      }
    }
  }
  const out = new Uint8Array(4 + head.length + bytes.length)
  new DataView(out.buffer).setUint32(0, head.length, true)
  out.set(head, 4)
  out.set(bytes, 4 + head.length)
  return out
}

export function decodeBehaviorIndex(buf: Uint8Array): { entries: BehaviorEntry[]; computedAt: number | null } {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const headLen = dv.getUint32(0, true)
  const header = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + headLen))) as Header
  let at = 4 + headLen
  const u8 = () => buf[at++]!
  const u16 = () => {
    const x = dv.getUint16(at, true)
    at += 2
    return x
  }
  const entries: BehaviorEntry[] = header.accounts.map(([profileId, name, replays, country], idx) => {
    const features: Record<string, unknown> = {}
    for (const [k, kind, min, max] of header.fields) {
      const dq = (x: number) => min + (x / 65534) * (max - min)
      if (kind === 'o') {
        const v = header.objects[k]?.[idx]
        if (v != null) features[k] = v
      } else if (kind === 'n') {
        const x = u16()
        features[k] = x === NULL16 ? null : dq(x)
      } else {
        const len = u8()
        if (len === NULL8) {
          features[k] = null
          continue
        }
        if (kind === 'a') features[k] = Array.from({ length: len }, () => dq(u16()))
        else {
          const arr = new Array<number>(len).fill(0)
          const n = u8()
          for (let j = 0; j < n; j++) {
            const i = u8()
            arr[i] = dq(u16())
          }
          features[k] = arr
        }
      }
    }
    return { profileId, name, replays, country, features: features as unknown as Features }
  })
  return { entries, computedAt: header.computedAt }
}
