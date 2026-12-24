import { ZONE_NAMES, type Zone } from '@aom-parse/parser'
import type { RegionInfo } from './aomstats'
import './smurf.css'

/**
 * Região estimada pelo servidor das partidas (docs/regiao-pelo-servidor.md). Indício separado da nota de hábitos:
 * mostra o continente, a confiança, quantas partidas informativas sustentam e se bate com a bandeira da conta.
 */

const zone = (z: Zone | null | undefined) => (z ? ZONE_NAMES[z] : '—')

export function regionText(r: RegionInfo | null | undefined): string {
  if (!r) return 'sem cálculo ainda'
  if (!r.zone) return r.usable ? `sem partidas informativas (${r.usable} com país conhecido)` : 'sem partidas com país conhecido'
  const votes = Object.entries(r.votes)
    .sort((a, b) => b[1] - a[1])
    .map(([z, n]) => `${ZONE_NAMES[z as Zone]} ${n}`)
    .join(', ')
  return `${zone(r.zone)} · confiança ${r.confidence} (${r.informative} partida(s) informativa(s): ${votes})`
}

export function RegionLine({ r }: { r: RegionInfo | null | undefined }) {
  return (
    <p className="region-line">
      <strong>Região estimada pelo servidor:</strong> {regionText(r)}
      {r?.country && (
        <>
          {' '}
          · bandeira {r.country.toUpperCase()} ({zone(r.flag_zone)})
        </>
      )}
      {r?.consistent === true && <span className="region-ok"> · bate</span>}
      {r?.consistent === false && <span className="region-bad"> · não bate com a bandeira</span>}
    </p>
  )
}

/** Linha da tabela "Conexão e configuração" para duas contas. */
export function regionRow(a: RegionInfo | null | undefined, b: RegionInfo | null | undefined) {
  const short = (r: RegionInfo | null | undefined) =>
    !r ? '—' : r.zone ? `${zone(r.zone)} (${r.confidence}, ${r.informative} inf.)${r.consistent === false ? ' ≠ bandeira' : ''}` : 'sem estimativa'
  const ok = (r: RegionInfo | null | undefined) => !!r?.zone && r.confidence !== 'baixa'
  return {
    label: 'Região estimada pelo servidor',
    a: short(a),
    b: short(b),
    match: ok(a) && ok(b) ? a!.zone === b!.zone : null,
  }
}
