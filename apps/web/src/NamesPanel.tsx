import { useId } from 'react'
import { nameUse, type AccountNames } from './accountNames'
import { Who } from './SmurfPairStats'

export interface NamesSide {
  list: AccountNames
  /** Nome em uso no relatório. */
  shown: string
  onPick: (name: string) => void
}

/** Todos os nomes de cada conta do par, com a escolha do que identifica a conta no relatório. Sai inteiro no PDF. */
export function NamesPanel({ sides }: { sides: [NamesSide, NamesSide] }) {
  const group = useId()
  return (
    <section className="pair-names" id="nomes">
      <h3>Nomes que cada conta já usou</h3>
      <p className="muted small names-hint">Escolha o nome que identifica cada conta neste relatório, no PDF e nas imagens. A nota não muda.</p>
      <div className="names-cols">
        {sides.map(({ list, shown, onPick }, i) => (
          <fieldset key={i}>
            <legend>
              <Who side={i as 0 | 1}>{shown}</Who>{' '}
              <span className="muted small">
                {list.names.length} {list.names.length === 1 ? 'nome' : 'nomes'}
              </span>
            </legend>
            <div className="names-list">
              {list.names.map((n) => (
                <label key={n.name} className={n.name === shown ? 'on' : undefined}>
                  <input type="radio" name={`${group}-${i}`} checked={n.name === shown} onChange={() => onPick(n.name)} />
                  <span className="names-name">
                    {n.name}
                    {n.name === list.current && <small className="names-tag">atual</small>}
                    {n.name === shown && <small className="names-tag names-used">neste relatório</small>}
                  </span>
                  <span className="muted small">{nameUse(n)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      <p className="muted small">Nomes vistos nas partidas do nosso banco e nas desta análise. Um nome usado só em partidas que não temos não aparece.</p>
    </section>
  )
}
