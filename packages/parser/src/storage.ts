/**
 * Formato compacto das impressões digitais guardadas no banco (coluna fingerprints.data). JSON comum com duas regras:
 *
 * - números com casas decimais vão com no máximo 4 casas;
 * - listas longas (20 ou mais números) com mais da metade em zero vão esparsas: {"$s": tamanho, "i": [posições],
 *   "v": [valores]}. A matriz de pares de comandos (169 números, quase todos zero) era 46% do tamanho.
 *
 * Em 75 jogadores de dez/2026 a linha caiu de 2,8 KB para ~1,6 KB. decodeFingerprint lê os dois formatos, então as
 * linhas antigas continuam valendo (não muda FINGERPRINT_VERSION). O Worker (proxy/aomstats-worker.js) tem uma cópia
 * destas duas funções em JavaScript.
 */
import type { ReplayFingerprint } from './fingerprint.js'

const SPARSE_MIN = 20

function compact(_key: string, v: unknown): unknown {
  if (typeof v === 'number') return Number.isInteger(v) || !Number.isFinite(v) ? v : Math.round(v * 1e4) / 1e4
  if (Array.isArray(v) && v.length >= SPARSE_MIN && v.every((x) => typeof x === 'number')) {
    const i: number[] = []
    const vals: number[] = []
    v.forEach((x: number, k) => {
      const r = Number.isInteger(x) ? x : Math.round(x * 1e4) / 1e4
      if (r !== 0) (i.push(k), vals.push(r))
    })
    if (i.length * 2 < v.length) return { $s: v.length, i, v: vals }
  }
  return v
}

function expand(_key: string, v: unknown): unknown {
  if (v && typeof v === 'object' && !Array.isArray(v) && '$s' in v) {
    const s = v as { $s: number; i: number[]; v: number[] }
    const out = new Array<number>(s.$s).fill(0)
    s.i.forEach((k, j) => (out[k] = s.v[j]!))
    return out
  }
  return v
}

export function encodeFingerprint(fp: ReplayFingerprint): string {
  return JSON.stringify(fp, compact)
}

export function decodeFingerprint(text: string): ReplayFingerprint {
  return JSON.parse(text, expand) as ReplayFingerprint
}

/** Expande as listas esparsas de um objeto já lido com JSON.parse (ex.: resposta do Worker). */
export function expandFingerprint<T>(value: T): T {
  return JSON.parse(JSON.stringify(value), expand) as T
}
