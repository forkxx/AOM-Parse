/**
 * Calibração do Smurf Detector com replays rotulados (veja docs/smurf-detector.md, "Calibração com 21 replays").
 *
 *   npx tsx packages/parser/scripts/smurf-calibrate.mts <pasta com .mythrec> [rótulos.json]
 *
 * Os rótulos dizem quais ids de perfil são da mesma pessoa (padrão: scripts/smurf-labels.json). Toda conta fora dos
 * rótulos conta como uma pessoa diferente. Mede:
 * - replay × replay (partidas diferentes): AUC e d' entre "mesma pessoa" e "pessoas diferentes", por grupo e por métrica;
 * - deixa-um-fora: perfil com os outros replays da conta contra o replay guardado, e em que posição ele fica;
 * - conta × conta: a nota dos pares conhecidos de contas da mesma pessoa e a distribuição dos pares de pessoas diferentes
 *   (é daí que saem os limiares "muito parecido" e "parecido em parte").
 * WEIGHTS='{"grupos":3,...}' troca o peso dos grupos para testar, sem mexer no código.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  readReplay,
  fingerprintReplay,
  aggregateFingerprints,
  compareProfiles,
  GROUP_SPECS,
  type ProfileFingerprint,
  type ReplayFingerprint,
} from '../src/index.js'

const dir = process.argv[2]
if (!dir) throw new Error('uso: smurf-calibrate.mts <pasta> [rótulos.json]')
const labelsFile = process.argv[3] ?? new URL('./smurf-labels.json', import.meta.url).pathname
const labels = JSON.parse(readFileSync(labelsFile, 'utf8')) as { pessoas: Record<string, number[]>; naoConfirmados?: Record<string, number[] | string> }
const personOf = new Map<number, string>()
for (const [who, ids] of Object.entries(labels.pessoas)) for (const id of ids) personOf.set(id, who)
const unconfirmed = new Map<number, string>()
for (const [who, ids] of Object.entries(labels.naoConfirmados ?? {})) if (Array.isArray(ids)) for (const id of ids) unconfirmed.set(id, who)

if (process.env.WEIGHTS) {
  const w = JSON.parse(process.env.WEIGHTS) as Record<string, number>
  for (const g of GROUP_SPECS) if (w[g.id] !== undefined) g.weight = w[g.id]!
}

type Sample = { fp: ReplayFingerprint; p: ProfileFingerprint; account: string; game: number }
const samples: Sample[] = []
const files = readdirSync(dir).filter((f) => f.endsWith('.mythrec')).sort()
let skipped = 0
for (let g = 0; g < files.length; g++) {
  const r = await readReplay(new Uint8Array(readFileSync(join(dir, files[g]!))))
  // fingerprintReplay, como o coletor e o site: só ele preenche as passagens de era, o tamanho do time e o trecho
  // inicial. Com fingerprintPlayer a bancada media uma nota diferente da do site (auditoria de 20/12/2026).
  for (const fp of fingerprintReplay(r)) {
    // Partidas reiniciadas e quem saiu no começo não têm hábitos para comparar.
    if (fp.minutes < 3 || fp.commandCount < 100) {
      skipped++
      continue
    }
    const account = String(fp.profileId ?? `nome:${fp.name}`)
    samples.push({ fp, p: aggregateFingerprints(`${account}@${g}`, [fp]), account, game: g })
  }
}
const nameOf = new Map(samples.map((s) => [s.account, s.fp.name]))
const person = (acc: string) => personOf.get(Number(acc)) ?? `conta:${acc}`
const isUnconfirmed = (a: string, b: string) => unconfirmed.has(Number(a)) || unconfirmed.has(Number(b))

const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / (x.length || 1)
const sd = (x: number[]) => Math.sqrt(mean(x.map((v) => (v - mean(x)) ** 2)))
const auc = (pos: number[], neg: number[]) => {
  let s = 0
  for (const a of pos) for (const b of neg) s += a > b ? 1 : a === b ? 0.5 : 0
  return pos.length && neg.length ? s / (pos.length * neg.length) : NaN
}
const dprime = (pos: number[], neg: number[]) => (mean(pos) - mean(neg)) / Math.sqrt((sd(pos) ** 2 + sd(neg) ** 2) / 2 || 1e-9)
const pctl = (x: number[], q: number) => [...x].sort((a, b) => a - b)[Math.min(x.length - 1, Math.floor(q * x.length))]!
const f2 = (n: number) => n.toFixed(2)
const f3 = (n: number) => n.toFixed(3)

// 1. Replay × replay
const same: number[] = [], diff: number[] = [], crossSame: number[] = []
const byGroup: Record<string, [number[], number[]]> = {}
const byComp: Record<string, [number[], number[]]> = {}
for (let i = 0; i < samples.length; i++)
  for (let j = i + 1; j < samples.length; j++) {
    const a = samples[i]!, b = samples[j]!
    if (a.game === b.game || isUnconfirmed(a.account, b.account)) continue
    const c = compareProfiles(a.p, b.p)
    const s = person(a.account) === person(b.account)
    ;(s ? same : diff).push(c.score)
    if (s && a.account !== b.account) crossSame.push(c.score)
    for (const g of c.groups) {
      if (g.similarity !== null) (byGroup[g.id] ??= [[], []])[s ? 0 : 1].push(g.similarity)
      for (const x of g.components) if (x.similarity !== null) (byComp[`${g.id}/${x.label}`] ??= [[], []])[s ? 0 : 1].push(x.similarity)
    }
  }
console.log(`${samples.length} amostras (jogador × replay) de ${files.length} replays, ${nameOf.size} contas; ${skipped} ignoradas (< 3 min ou < 100 ações)`)
console.log(`REPLAY×REPLAY  AUC=${f3(auc(same, diff))} d'=${f2(dprime(same, diff))}  mesma pessoa ${same.length} pares (média ${f3(mean(same))}), diferentes ${diff.length} (média ${f3(mean(diff))}, p95 ${f3(pctl(diff, 0.95))}, máx ${f3(Math.max(...diff))})`)
if (crossSame.length) console.log(`  contas diferentes da mesma pessoa: ${crossSame.length} pares, AUC contra diferentes=${f3(auc(crossSame, diff))}, média ${f3(mean(crossSame))}`)
if (process.env.DETAIL) {
  for (const [k, [s, d]] of Object.entries(byGroup)) console.log(`  grupo ${k.padEnd(12)} AUC ${f2(auc(s, d))} (n=${s.length}/${d.length})`)
  for (const [k, [s, d]] of Object.entries(byComp)) console.log(`    ${k.padEnd(48)} AUC ${f2(auc(s, d))} (n=${s.length}/${d.length})`)
}

// 2. Deixa-um-fora por conta
const accounts = [...new Set(samples.map((s) => s.account))]
const profileOf = (acc: string, except?: Sample) =>
  aggregateFingerprints(acc, samples.filter((s) => s.account === acc && s !== except).map((s) => s.fp))
const fullProfiles = new Map(accounts.map((a) => [a, profileOf(a)]))
let looHit = 0, looTot = 0
const looRanks: string[] = []
for (const acc of accounts) {
  const mine = samples.filter((s) => s.account === acc)
  if (mine.length < 2) continue
  for (const held of mine) {
    const prof = profileOf(acc, held)
    const others = samples.filter((s) => s.account !== acc && s.game !== held.game && !isUnconfirmed(acc, s.account) && person(s.account) !== person(acc))
    const sSelf = compareProfiles(prof, held.p).score
    const rank = 1 + others.filter((o) => compareProfiles(prof, o.p).score > sSelf).length
    looTot++
    if (rank === 1) looHit++
    looRanks.push(`${nameOf.get(acc)}:${rank}`)
  }
}
console.log(`DEIXA-UM-FORA  o replay guardado é o mais parecido com o resto da conta em ${looHit} de ${looTot} (posições: ${looRanks.join(' ')})`)

// 3. Conta × conta
const accDiff: number[] = []
const accDiffTop: { tag: string; s: number }[] = []
const known: string[] = []
for (let i = 0; i < accounts.length; i++)
  for (let j = i + 1; j < accounts.length; j++) {
    const a = accounts[i]!, b = accounts[j]!
    const s = compareProfiles(fullProfiles.get(a)!, fullProfiles.get(b)!).score
    const tag = `${nameOf.get(a)} × ${nameOf.get(b)}`
    if (isUnconfirmed(a, b)) {
      if (unconfirmed.has(Number(a)) || unconfirmed.has(Number(b))) {
        const other = unconfirmed.has(Number(a)) ? b : a
        const susp = unconfirmed.get(Number(unconfirmed.has(Number(a)) ? a : b))!
        if (susp.replace('?', '') === person(other)) known.push(`  [não confirmado] ${tag}: ${f3(s)}`)
      }
      continue
    }
    if (person(a) === person(b)) known.push(`  [mesma pessoa] ${tag}: ${f3(s)}`)
    else {
      accDiff.push(s)
      accDiffTop.push({ tag, s })
    }
  }
for (const acc of accounts) {
  if (!personOf.has(Number(acc)) && !unconfirmed.has(Number(acc))) continue
  const ranked = accounts
    .filter((b) => b !== acc)
    .map((b) => ({ b, s: compareProfiles(fullProfiles.get(acc)!, fullProfiles.get(b)!).score }))
    .sort((x, y) => y.s - x.s)
  known.push(`  ${nameOf.get(acc)} (${samples.filter((s) => s.account === acc).length} replays): ${ranked.slice(0, 4).map((r) => `${nameOf.get(r.b)} ${f3(r.s)}`).join(', ')}`)
}
console.log(`CONTA×CONTA  pessoas diferentes: ${accDiff.length} pares, média ${f3(mean(accDiff))}, p90 ${f3(pctl(accDiff, 0.9))}, p95 ${f3(pctl(accDiff, 0.95))}, p99 ${f3(pctl(accDiff, 0.99))}, máx ${f3(Math.max(...accDiff))}`)
console.log(known.join('\n'))
console.log('  pares de pessoas diferentes mais parecidos: ' + accDiffTop.sort((x, y) => y.s - x.s).slice(0, 5).map((x) => `${x.tag} ${f3(x.s)}`).join(', '))

// 4. Regra da tela: "muito parecido" = nota ≥ limiar e cada conta é a mais parecida da outra.
const best = new Map(accounts.map((a) => [a, accounts.filter((b) => b !== a).map((b) => ({ b, s: compareProfiles(fullProfiles.get(a)!, fullProfiles.get(b)!).score })).sort((x, y) => y.s - x.s)[0]!]))
const mutual: { tag: string; s: number; same: boolean }[] = []
for (const a of accounts) {
  const m = best.get(a)!
  if (a < m.b && best.get(m.b)!.b === a) mutual.push({ tag: `${nameOf.get(a)} × ${nameOf.get(m.b)}`, s: m.s, same: person(a) === person(m.b) })
}
console.log('PARES MÚTUOS (cada um é o mais parecido do outro): ' + mutual.sort((x, y) => y.s - x.s).map((m) => `${m.same ? '✔' : '✘'} ${m.tag} ${f3(m.s)}`).join(', '))
