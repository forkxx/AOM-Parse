import { lazy, useEffect, useState } from 'react'
import type { ReplayReportData } from '../MatchReport'
import { listReports, loadReport, localReports, type ReportMeta, type SavedReport } from '../reports'
import { SavedReportLink } from '../SavedReportLink'
import { loadConstancyModel } from '../constancyModel'
import type { SmurfReportData } from './SmurfDetector'

// Só quem abre um relatório baixa o que o desenha; a lista fica leve.
const MatchReport = lazy(() => import('../MatchReport').then((m) => ({ default: m.MatchReport })))
const SmurfDetector = lazy(() => Promise.all([import('./SmurfDetector'), loadConstancyModel()]).then(([m]) => ({ default: m.SmurfDetector })))

const KIND_LABEL: Record<ReportMeta['kind'], string> = { replay: 'Partida', smurf: 'Smurf Detector' }
const when = (unix: number) =>
  new Date(unix * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

function ReportList({ reports }: { reports: ReportMeta[] }) {
  return (
    <ul className="report-list">
      {reports.map((r) => (
        <li key={r.id}>
          <a href={`#/relatorio/${r.id}`}>{r.title}</a>
          <span className="muted">
            {KIND_LABEL[r.kind]} · {when(r.created_at)}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Lista dos relatórios salvos: os deste aparelho e os mais recentes de todo mundo. */
export function Reports() {
  const [mine] = useState(localReports)
  const [all, setAll] = useState<ReportMeta[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(true)

  async function load(before?: number) {
    try {
      const page = await listReports(before)
      setAll((old) => [...(before ? (old ?? []) : []), ...page])
      setMore(page.length >= 50)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  useEffect(() => {
    void load()
  }, [])

  return (
    <>
      <h1>Relatórios salvos</h1>
      <p>
        Toda análise de replay e todo resultado do Smurf Detector ficam salvos já calculados, com um link permanente.
        O link continua abrindo mesmo depois que o aomstats apagar o replay.
      </p>

      <h2>Salvos neste aparelho</h2>
      {mine.length ? <ReportList reports={mine} /> : <p className="muted">Nenhum ainda. Analise um replay ou rode o Smurf Detector.</p>}

      <h2>Mais recentes</h2>
      {error && <p className="notice error">Não deu para carregar a lista: {error}</p>}
      {!all && !error && <p className="muted">Carregando…</p>}
      {all && (all.length ? <ReportList reports={all} /> : <p className="muted">Nenhum relatório salvo ainda.</p>)}
      {all && more && all.length > 0 && (
        <button className="button secondary" onClick={() => void load(all[all.length - 1]!.created_at)}>
          Carregar mais
        </button>
      )}
    </>
  )
}

/** Um relatório salvo (#/relatorio/<id>). */
export function ReportView({ id }: { id: string }) {
  const [report, setReport] = useState<SavedReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setReport(null)
    setError(null)
    loadReport(id).then(setReport, (err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [id])

  if (error)
    return (
      <>
        <h1>Relatório</h1>
        <p className="notice error">{error}</p>
        <a href="#/relatorios">Ver relatórios salvos</a>
      </>
    )
  if (!report) return <p className="muted">Carregando o relatório…</p>

  // O relatório do Smurf Detector monta o próprio cabeçalho (título, data, link e PDF) antes do resultado.
  if (report.kind === 'smurf') return <SmurfDetector saved={report.data as SmurfReportData} savedId={report.id} savedAt={report.created_at} />
  return (
    <>
      <p className="muted report-meta">
        <a href="#/relatorios">Relatórios salvos</a> · {KIND_LABEL[report.kind]} · salvo em {when(report.created_at)}
      </p>
      {report.kind === 'replay' ? (
        <>
          <h1>{report.title}</h1>
          <SavedReportLink state={{ status: 'saved', id: report.id }} />
          <MatchReport saved={report.data as ReplayReportData} />
        </>
      ) : (
        <SmurfDetector saved={report.data as SmurfReportData} savedId={report.id} />
      )}
    </>
  )
}
