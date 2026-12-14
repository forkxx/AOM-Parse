/**
 * Auditoria de cobertura do parser nos replays de teste: quanto do arquivo, do cabeçalho e dos comandos é entendido.
 * Uso: npx tsx scripts/replay-audit.mts [arquivos .mythrec...]  (sem argumentos, usa fixtures/)
 */
import { readFileSync, readdirSync } from 'node:fs'
import { auditReplay, commandDetail, readReplay } from '../src/index.js'

const dir = new URL('../fixtures/', import.meta.url)
const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync(dir).filter((f) => f.endsWith('.mythrec')).map((f) => new URL(f, dir).pathname)

const pct = (x: number) => `${(x * 100).toFixed(1)}%`

for (const file of files) {
  const replay = await readReplay(new Uint8Array(readFileSync(file)))
  const a = auditReplay(replay)
  console.log(`\n=== ${file.split('/').pop()} (${(a.fileBytes / 1e6).toFixed(2)} MB)`)
  console.log(`arquivo: ${pct(a.fileCoverage.decodificado)} decodificado, ${pct(a.fileCoverage.estrutura)} estrutura, ${pct(a.fileCoverage.desconhecido)} desconhecido`)
  for (const r of a.regions) console.log(`  ${r.status.padEnd(13)} ${String(r.bytes).padStart(9)}  ${r.name}`)
  console.log(`cabeçalho descompactado: ${pct(a.headerCoverage.decodificado)} decodificado, ${pct(a.headerCoverage.estrutura)} estrutura, ${pct(a.headerCoverage.desconhecido)} desconhecido`)
  for (const r of a.headerRegions.slice(0, 14)) console.log(`  ${r.status.padEnd(13)} ${String(r.bytes).padStart(9)}  ${r.name}`)
  console.log(`comandos: ${replay.commands.commands.length}, ${pct(a.commandsDecoded)} com payload mapeado, ${pct(a.payloadBytesDecoded)} dos bytes de payload; log completo: ${a.commandLogComplete}`)
  for (const t of a.commandTypes) console.log(`  ${String(t.type).padStart(3)} ${t.name.padEnd(22)} ${String(t.count).padStart(5)}  payload ${pct(t.payloadDecoded)}`)
  const raw = replay.commands.commands.filter((c) => commandDetail(c, replay.tables).kind === 'raw').length
  console.log(`comandos sem leitura de campos: ${raw}`)
  const s = replay.snapshot
  if (s) {
    console.log(`mapa ${s.width}x${s.height} tiles (${s.width * s.tileSize} m), ${s.entities.length} entidades, idioma de quem gravou: ${s.recorderLanguage}`)
    for (const p of s.players) console.log(`  jogador ${p.id} ${p.name} civ ${p.civId} poder inicial ${p.startingGodPower} início ${p.start ? `${p.start.x.toFixed(0)},${p.start.z.toFixed(0)}` : '-'} p2 ${p.p2Value}`)
  }
  console.log(`gravado por: jogador ${replay.recorderPlayer}; partida ${replay.settings?.gameGuid}; tags de sincronia: ${replay.trailer?.tags.length}`)
}
