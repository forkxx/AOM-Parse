/**
 * Bancada de testes do Smurf Detector (veja docs/smurf-detector.md). Roda com: npx tsx packages/parser/scripts/smurf-audit.mts <rótulo>
 * Mede, nos replays de packages/parser/fixtures, o quanto a nota separa "mesma pessoa" de "pessoas diferentes" em
 * partidas inteiras, em metades de partida e nos 6 primeiros minutos. COMPS=1 mostra cada métrica; AUDIT_LOG=arquivo grava.
 */
import { readFileSync, appendFileSync } from 'node:fs'
import { readReplay, fingerprintPlayer, aggregateFingerprints, compareProfiles, type ProfileFingerprint } from '../src/index.js'
const dir = new URL('../fixtures/', import.meta.url).pathname
const files = ['oasis-odi-vs-fux.mythrec', 'tundra-fux-vs-tsu.mythrec', 'alfheim-fux-vs-set.mythrec']
type S = { p: ProfileFingerprint; who: string; game: number; part: string }
const full: S[] = [], halves: S[] = [], short: S[] = []
for (let g = 0; g < files.length; g++) {
  const r = await readReplay(new Uint8Array(readFileSync(dir + files[g])))
  for (const pl of r.players) {
    const last = Math.max(...r.commands.commands.filter((c) => c.player === pl.id).map((c) => c.tick))
    const f = fingerprintPlayer(r, r.commands, pl.id)!
    full.push({ p: aggregateFingerprints(`${pl.name}@${g}`, [f]), who: pl.name, game: g, part: 'full' })
    const fs6 = fingerprintPlayer(r, r.commands, pl.id, { from: 0, to: 6 * 60 * 20 })!
    short.push({ p: aggregateFingerprints(`${pl.name}@${g}s`, [fs6]), who: pl.name, game: g, part: 's' })
    const mid = Math.floor(last / 2)
    for (const [part, w] of [['h1', { from: 0, to: mid }], ['h2', { from: mid, to: last + 1 }]] as const) {
      const fw = fingerprintPlayer(r, r.commands, pl.id, w)!
      halves.push({ p: aggregateFingerprints(`${pl.name}@${g}${part}`, [fw]), who: pl.name, game: g, part })
    }
  }
}
const auc = (pos: number[], neg: number[]) => { let s = 0; for (const a of pos) for (const b of neg) s += a > b ? 1 : a === b ? 0.5 : 0; return s / (pos.length * neg.length) }
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length
const sd = (x: number[]) => Math.sqrt(mean(x.map((v) => (v - mean(x)) ** 2)))
let NOGOD = false
let LOO = ''

function score(a: ProfileFingerprint, b: ProfileFingerprint) {
  const c0 = compareProfiles(a, b)
  if (!NOGOD) return c0.score
  const gs = c0.groups.filter((g) => g.id !== 'deuses' && g.similarity != null)
  return gs.reduce((t, g) => t + g.weight * g.similarity!, 0) / gs.reduce((t, g) => t + g.weight, 0)
}
function evalSet(ss: S[]) {
  const same: number[] = [], within: number[] = [], diff: number[] = []
  const groupSame: Record<string, number[]> = {}, groupDiff: Record<string, number[]> = {}
  const compSame: Record<string, number[]> = {}, compDiff: Record<string, number[]> = {}
  for (let i = 0; i < ss.length; i++) for (let j = i + 1; j < ss.length; j++) {
    const a = ss[i], b = ss[j]
    const c0 = compareProfiles(a.p, b.p)
    const gs = c0.groups.filter((g) => g.id !== 'deuses' && g.similarity != null)
    const c = NOGOD ? { ...c0, score: gs.reduce((t, g) => t + g.weight * g.similarity!, 0) / gs.reduce((t, g) => t + g.weight, 0) } : c0
    const bucket = a.who === b.who ? (a.game === b.game ? within : same) : diff
    bucket.push(c.score)
    if (a.who === b.who && a.game === b.game) continue
    for (const g of c.groups) if (g.similarity != null) ((a.who === b.who ? groupSame : groupDiff)[g.id] ??= []).push(g.similarity)
    for (const g of c.groups) for (const x of g.components) if (x.similarity != null) ((a.who === b.who ? compSame : compDiff)[x.label] ??= []).push(x.similarity)
  }
  // NN top-1 for Nexus samples, excluding same game
  let hit = 0, tot = 0
  for (const a of ss.filter((s) => s.who === 'Nexus')) {
    const cands = ss.filter((b) => b !== a && b.game !== a.game)
    const best = cands.map((b) => ({ b, s: score(a.p, b.p) })).sort((x, y) => y.s - x.s)[0]
    tot++; if (best.b.who === 'Nexus') hit++
  }
  const dprime = (mean(same) - mean(diff)) / Math.sqrt((sd(same) ** 2 + sd(diff) ** 2) / 2 || 1e-9)
  const groups = Object.keys(groupSame).map((k) => `${k}:${(mean(groupSame[k]) - mean(groupDiff[k] ?? [0])).toFixed(2)}`).join(' ')
  const comps = Object.keys(compSame).map((k) => `${k}: gap=${(mean(compSame[k]) - mean(compDiff[k] ?? [0])).toFixed(2)} auc=${auc(compSame[k], compDiff[k] ?? [0]).toFixed(2)}`).join('\n     ')
  return { comps, auc: auc(same, diff), dprime, sameMin: Math.min(...same), sameMean: mean(same), diffMax: Math.max(...diff), diffMean: mean(diff), within: within.length ? mean(within) : NaN, nn: `${hit}/${tot}`, groups }
}
// leave-one-out: perfil do Nexus com 2 partidas vs. a 3ª partida dele e vs. cada partida dos outros
{
  const nexusFull = full.filter((x) => x.who === 'Nexus')
  const out: string[] = []
  for (const held of nexusFull) {
    const prof = aggregateFingerprints('NexusLOO', nexusFull.filter((x) => x !== held).flatMap((x) => x.p.replays))
    const sameS = compareProfiles(prof, held.p).score
    const diffMax = Math.max(...full.filter((x) => x.who !== 'Nexus').map((x) => compareProfiles(prof, x.p).score))
    out.push(`${sameS.toFixed(3)}>${diffMax.toFixed(3)}`)
  }
  LOO = out.join(' ')
}
const F = evalSet(full), H = evalSet(halves)
NOGOD = true
const SH = evalSet(short)
NOGOD = false
NOGOD = true
const G = evalSet(full), HG = evalSet(halves)
const fmt = (n: number) => n.toFixed(3)
const line = `[${process.argv[2] ?? '?'}] FULL auc=${fmt(F.auc)} d'=${F.dprime.toFixed(2)} same=${fmt(F.sameMin)}..(${fmt(F.sameMean)}) diff=(${fmt(F.diffMean)})..${fmt(F.diffMax)} margin=${fmt(F.sameMin - F.diffMax)} nn=${F.nn} | HALVES auc=${fmt(H.auc)} d'=${H.dprime.toFixed(2)} same=${fmt(H.sameMean)} diff=${fmt(H.diffMean)} diffMax=${fmt(H.diffMax)} within=${fmt(H.within)} nn=${H.nn}\n   group gaps (halves same-diff): ${H.groups}`
const line3 = `   perfil (2 jogos) vs 3º jogo: ${LOO}\n` + `   6 primeiros min (sem deuses): auc=${fmt(SH.auc)} d'=${SH.dprime.toFixed(2)} margin=${fmt(SH.sameMin - SH.diffMax)} nn=${SH.nn}`
const line2 = `   sem deuses: FULL auc=${fmt(G.auc)} margin=${fmt(G.sameMin - G.diffMax)} same=${fmt(G.sameMean)} diff=${fmt(G.diffMean)} | HALVES auc=${fmt(HG.auc)} d'=${HG.dprime.toFixed(2)} diffMax=${fmt(HG.diffMax)} nn=${HG.nn}`
console.log(line + '\n' + line2 + '\n' + line3)
if (process.env.COMPS) console.log('  HALVES\n     ' + H.comps + '\n  FULL\n     ' + F.comps)
if (process.env.AUDIT_LOG) appendFileSync(process.env.AUDIT_LOG, line + '\n' + line2 + '\n' + line3 + '\n')
