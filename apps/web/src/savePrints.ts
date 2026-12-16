import { FINGERPRINT_VERSION, PARSER_VERSION, type ReplayFingerprint } from '@aom-parse/parser'
import type { ReplayLite } from './replayLite'
import { uploadFingerprints } from './aomstats'

/**
 * Manda ao banco as impressões digitais (não o arquivo) de um replay que o site acabou de ler, para o banco crescer a
 * cada análise. O servidor ignora partidas que já tem (pelo GUID) e o coletor substitui o envio quando pega a partida.
 * Não espera nem falha: é um bônus. `start` e `matchId` (início em segundos e id
 * da partida no jogo) vão quando o site sabe.
 */
export function savePrints(
  replay: Pick<ReplayLite, 'settings' | 'players' | 'map' | 'envelope' | 'build' | 'prints'>,
  start?: number,
  matchId?: number,
  prints: ReplayFingerprint[] = replay.prints,
): Promise<'saved' | 'replaced' | 'exists' | null> {
  const guid = replay.settings?.gameGuid
  if (!guid || !prints.length) return Promise.resolve(null)
  const slots = prints.map((f) => replay.players.find((p) => (f.profileId != null ? p.profileId === f.profileId : p.name === f.name))?.id)
  return uploadFingerprints({
    guid,
    version: FINGERPRINT_VERSION,
    parser: PARSER_VERSION,
    map: replay.map,
    durationSecs: replay.envelope.durationSecs,
    build: replay.build?.number ?? null,
    ...(start ? { start } : {}),
    ...(matchId && matchId > 0 ? { matchId } : {}),
    fingerprints: prints.flatMap((data, i) => (slots[i] ? [{ slot: slots[i]!, data }] : [])),
  }).catch(() => null)
}
