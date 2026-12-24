import { lazy, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import type { ReplayReportData } from '../MatchReport'
import { ReportsLocked, listReports, loadReport, localReports, lockReports, reportKey, reportUrl, unlockReports, type ReportMeta, type SavedReport } from '../reports'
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
          <a href={reportUrl(r.id)}>{r.title}</a>
          <span className="muted">
            {KIND_LABEL[r.kind]} · {when(r.created_at)}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Pede a senha antes de mostrar os relatórios. Quem confere é o servidor; aqui só fica a chave, para não pedir toda vez. */
function ReportsGate({ children }: { children: (onLocked: () => void) => ReactNode }) {
  const [open, setOpen] = useState(() => reportKey() !== null)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (open)
    return children(() => {
      lockReports()
      setOpen(false)
    })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await unlockReports(password)
      setPassword('')
      setOpen(true)
    } catch (err) {
      setError(err instanceof ReportsLocked ? err.message : `Não deu para conferir a senha: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="report-lock" onSubmit={(e) => void submit(e)}>
      <h1>Relatório privado</h1>
      <p className="muted">Digite a senha para abrir. Ela fica lembrada neste aparelho.</p>
      <label htmlFor="senha-relatorio">Senha</label>
      <input
        id="senha-relatorio"
        className="text"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        aria-invalid={error ? true : undefined}
        required
      />
      <button className="button" disabled={busy || !password.trim()}>
        {busy ? 'Conferindo…' : 'Desbloquear'}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}

export const Reports = () => <ReportsGate>{(onLocked) => <SavedReports onLocked={onLocked} />}</ReportsGate>
export const ReportView = ({ id }: { id: string }) => <ReportsGate>{(onLocked) => <OneReport id={id} onLocked={onLocked} />}</ReportsGate>

/** Lista dos relatórios salvos: os deste aparelho e os mais recentes de todo mundo. */
function SavedReports({ onLocked }: { onLocked: () => void }) {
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
      if (err instanceof ReportsLocked) return onLocked()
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
        Os relatórios com link permanente ficam aqui, já calculados. O link continua abrindo mesmo depois que o aomstats
        apagar o replay, e só abre com a senha.{' '}
        <button className="linklike" onClick={onLocked}>
          Bloquear neste aparelho
        </button>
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
function OneReport({ id, onLocked }: { id: string; onLocked: () => void }) {
  const [report, setReport] = useState<SavedReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setReport(null)
    setError(null)
    loadReport(id).then(setReport, (err: unknown) => {
      if (err instanceof ReportsLocked) onLocked()
      else setError(err instanceof Error ? err.message : String(err))
    })
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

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
