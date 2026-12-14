// Temporário: lê replays antigos baixados da World's Edge com o parser atual.
import { readFileSync, readdirSync } from 'node:fs'
import { readReplay, fingerprintReplay, summarizeReplay } from '@aom-parse/parser'
const dir = process.argv[2]
for (const f of readdirSync(dir)) {
  try {
    const r = await readReplay(new Uint8Array(readFileSync(`${dir}/${f}`)))
    const fp = fingerprintReplay(r)
    let sum = 'ok'
    try { summarizeReplay(r) } catch (e) { sum = 'resumo falhou: ' + e.message }
    console.log(f, 'build', r.build?.number, 'map', r.map, 'players', r.players.length, 'cmds', r.commands.commands.length, 'cmdErr', r.commands.error ?? '-', 'fps', fp.length, 'mix', fp[0]?.features.mix.length, sum, 'guid', r.settings?.gameGuid ? 'sim' : 'não')
  } catch (e) {
    console.log(f, 'FALHOU', e.message)
  }
}
