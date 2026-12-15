import { useState } from 'react'
import { hotkeySimilarity, type HotkeyFeatures } from '@aom-parse/parser'
import { fetchHotkeyIndex } from './aomstats'

const TOP = 5

interface Match {
  id: number
  name: string
  replays: number
  score: number
}

/**
 * Botão "buscar no banco" embaixo do teclado de grupos de controle de um jogador: as 5 contas do nosso banco com o
 * padrão de hotkeys mais parecido (mesmas medidas do grupo "Grupos de controle" do Smurf Detector), sem a própria conta.
 */
export function HotkeyMatches({ query, profileId, name }: { query: HotkeyFeatures | null; profileId: number | null; name: string }) {
  const [state, setState] = useState<
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'done'; matches: Match[]; total: number; ownReplays: number | null }
  >({ status: 'idle' })
  if (!query?.cgAssignKeys) return null

  async function search() {
    setState({ status: 'loading' })
    try {
      const { accounts } = await fetchHotkeyIndex()
      // Conta já no banco: o padrão dela em todas as partidas guardadas é mais firme que o de uma partida só.
      const own = profileId != null ? accounts.find((a) => a[0] === profileId) : undefined
      const base = own ? own[3] : query!
      const matches: Match[] = []
      for (const [id, accName, replays, data] of accounts) {
        if (id === profileId) continue
        const score = hotkeySimilarity(base, data)
        if (score != null) matches.push({ id, name: accName, replays, score })
      }
      matches.sort((a, b) => b.score - a.score)
      setState({ status: 'done', matches: matches.slice(0, TOP), total: accounts.length, ownReplays: own ? own[2] : null })
    } catch (err) {
      setState({ status: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }

  if (state.status === 'idle' || state.status === 'loading')
    return (
      <button className={`linklike hotkey-search${state.status === 'loading' ? ' loading' : ''}`} onClick={() => void search()} disabled={state.status === 'loading'}>
        {state.status === 'loading' ? 'Buscando no banco…' : `Buscar no banco os ${TOP} padrões mais parecidos`}
      </button>
    )
  if (state.status === 'error') return <p className="hotkey-matches error">Não deu para buscar no banco: {state.message}</p>
  return (
    <div className="hotkey-matches">
      <p className="muted">
        Contas com o padrão de hotkeys mais parecido com o de {name}
        {state.ownReplays ? ` (nos ${state.ownReplays} replays dele guardados no banco)` : ' (nesta partida)'}, entre{' '}
        {state.total.toLocaleString('pt-BR')} contas do banco que usam grupos de controle:
      </p>
      {state.matches.length === 0 ? (
        <p className="muted">Nenhuma conta do banco para comparar.</p>
      ) : (
        <ol>
          {state.matches.map((m) => (
            <li key={m.id}>
              <a href={`https://aomstats.io/profile/${m.id}`}>{m.name}</a>{' '}
              <strong>{Math.round(m.score * 100)}%</strong>{' '}
              <span className="muted">({m.replays} replays)</span>{' '}
              {profileId != null && (
                <a className="compare" href={`#/smurf-detector?contas=${profileId},${m.id}`}>
                  comparar
                </a>
              )}
            </li>
          ))}
        </ol>
      )}
      <p className="muted small">
        Só o padrão de grupos de controle (teclas do Ctrl+N, o que vai em cada uma, frequência e uso). Jogadores que copiam a
        mesma configuração podem parecer parecidos: use para investigar, não para acusar.
      </p>
    </div>
  )
}
