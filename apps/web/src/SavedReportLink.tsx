import { reportUrl, type SaveState } from './reports'
import { useToast } from './ui/Toast'

/** Linha "Criar link" / "Salvo: link permanente" mostrada acima de cada relatório gerado. */
export function SavedReportLink({ state }: { state: SaveState }) {
  const toast = useToast()
  if (state.status === 'idle') return null
  if (state.status === 'ready')
    return (
      <p className="saved-link muted">
        Relatório pronto neste aparelho.{' '}
        <button className="linklike" onClick={state.save}>
          Criar link permanente para compartilhar
        </button>
      </p>
    )
  if (state.status === 'saving') return <p className="saved-link muted">Salvando o relatório…</p>
  if (state.status === 'error') return <p className="saved-link muted">Não deu para salvar o link permanente ({state.message}).</p>
  const url = reportUrl(state.id)
  return (
    <p className="saved-link">
      <span>Salvo. Link permanente:</span> <a href={url}>abrir relatório</a> <span className="muted">(só com a senha)</span>{' '}
      <button
        className="linklike"
        onClick={() =>
          void navigator.clipboard.writeText(url).then(
            () => toast('success', 'Link copiado'),
            () => toast('error', 'Não deu para copiar'),
          )
        }
      >
        Copiar
      </button>{' '}
      <a href="#/relatorios">Ver todos</a>
    </p>
  )
}
