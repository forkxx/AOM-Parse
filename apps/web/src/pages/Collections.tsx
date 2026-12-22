import { useEffect, useState } from 'react'
import { AOMSTATS, BASE } from '../aomstats'
import { HealthPanel } from '../HealthPanel'
import { SuspiciousPairs } from '../SuspiciousPairs'

/**
 * Aba "Coletas": situação do coletor que guarda o histórico dos jogadores (docs/historico.md). Lê
 * GET /history/collector no Worker e atualiza a cada minuto.
 */

interface Run {
  id: number
  started_at: number
  finished_at: number | null
  status: 'running' | 'ok' | 'error'
  profiles: number | null
  parsed: number | null
  fingerprints: number | null
  no_replay: number | null
  errors: number | null
  opponents_added: number | null
  pending: number | null
  country: string | null
  db_bytes: number | null
  run_url: string | null
  error_log: string | null
}

interface CollectorStatus {
  now: number
  totals: {
    replays: number
    no_replay: number
    errors: number
    fingerprints: number
    players: number
    reports: number
    oldest_match: number | null
    newest_match: number | null
  }
  sources: { source: string; accounts: number; checked: number; with_data: number }[]
  runs: Run[]
  errors: { match_id: number; start: number; map: string; error: string; collected_at: number }[]
  /** Linhas lidas e escritas hoje no D1 (medido pelo coletor no começo da última execução). */
  usage?: { rowsWritten: number; rowsRead: number; at: number } | null
  /** Replays lidos e com erro por versão do jogo nos últimos 7 dias (cálculo diário; alarme de patch novo). */
  builds?: {
    computedAt: number
    builds: { build: number; total: number; errors: number }[]
    alarms: { build: number; total: number; errors: number; firstError: string | null; examples: number[] }[]
  } | null
}

/** Cota diária do D1 grátis (zera à meia-noite UTC). */
const WRITE_LIMIT = 100_000
const READ_LIMIT = 5_000_000

const REPO = 'https://github.com/forkxx/aom-parse'
/** Limite de armazenamento do D1 grátis. */
/** O plano grátis do D1 dá 5 GB no total, mas só 500 MB por banco. */
const DB_LIMIT = 500_000_000
/** Replays baixados por execução (collector/src/collect.ts). */
const REPLAYS_PER_RUN = 300

const SOURCE_LABEL: Record<string, string> = {
  seed: 'Contas fixas (lista do projeto)',
  site: 'Analisadas no site',
  country: 'Brasileiros ativos (30 dias)',
  opponent: 'Adversários e aliados',
}

const n = (x: number | null | undefined) => (x == null ? '—' : x.toLocaleString('pt-BR'))
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0)
const dateTime = (unix: number) =>
  new Date(unix * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const date = (unix: number) => new Date(unix * 1000).toLocaleDateString('pt-BR')
const mb = (bytes: number) => `${(bytes / 1024 ** 2).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`

function ago(unix: number, now: number) {
  const s = Math.max(0, now - unix)
  if (s < 90) return 'agora há pouco'
  if (s < 3600) return `há ${Math.round(s / 60)} min`
  if (s < 86400) return `há ${Math.round(s / 3600)} h`
  return `há ${Math.round(s / 86400)} dias`
}

function lasted(r: Run) {
  if (!r.finished_at) return '—'
  const m = Math.round((r.finished_at - r.started_at) / 60)
  return m < 1 ? '<1 min' : `${m} min`
}

/**
 * Próxima coleta: cada execução agenda a seguinte para 1 hora depois do próprio início (.github/workflows/collector.yml).
 * Se já passou da hora, ela está na fila do GitHub e começa em instantes.
 */
export function nextRun(nowMs: number, lastStartSec: number | null): Date | null {
  if (lastStartSec == null) return null
  const at = (lastStartSec + 3600) * 1000
  return at > nowMs ? new Date(at) : null
}

const STATUS_LABEL: Record<Run['status'], string> = { running: 'Rodando', ok: 'Concluída', error: 'Falhou' }

function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  return (
    <div className="meter">
      <div className="meter-head">
        <span>{label}</span>
        <strong>{pct(value, max)}%</strong>
      </div>
      <div className="progress">
        <i style={{ width: `${Math.min(100, pct(value, max))}%` }} />
      </div>
    </div>
  )
}

export function Collections() {
  const [status, setStatus] = useState<CollectorStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** Quando o Worker serve a última situação boa (banco fora do ar ou sem cota): a data dessa cópia (unix). */
  const [staleAt, setStaleAt] = useState<number | null>(null)

  useEffect(() => {
    let alive = true
    async function load() {
      if (BASE === AOMSTATS) {
        setError('O site está sem o servidor do histórico.')
        return
      }
      try {
        const res = await fetch(`${BASE}/history/collector`)
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string }
          throw new Error(body.error ? `${body.error} (erro ${res.status}).` : `O servidor respondeu ${res.status}.`)
        }
        const data = (await res.json()) as CollectorStatus
        if (alive) {
          setStatus(data)
          setStaleAt(Number(res.headers.get('X-Last-Good')) || null)
          setError(null)
        }
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err))
      }
    }
    void load()
    const timer = setInterval(load, 60_000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])


  return (
    <>
      <h1>Coletas</h1>
      <p>
        O aomstats apaga os replays a cada patch do jogo (e as partidas Custom em cerca de 1 dia). Por isso o AOM Parse
        passa pelas partidas a cada hora, baixa os replays da API oficial do jogo (World's Edge, a mesma do aom.gg) ou,
        quando ela não tem, do aomstats, roda o parser e guarda o resumo e a impressão digital de hábitos de cada jogador no nosso banco. É desse banco que o
        Smurf Detector compara contas depois que os replays somem. <a href={`${REPO}/blob/main/docs/historico.md`}>Como funciona</a>
      </p>

      {error && <p className="notice error">Não deu para ler a situação das coletas: {error}</p>}
      {!status && !error && <p className="muted">Carregando…</p>}
      {status && staleAt && (
        <p className="notice">
          O banco não respondeu agora (provavelmente a cota de leituras do dia acabou; ela volta às 21h de Brasília). Mostrando a
          última situação salva, de {dateTime(staleAt)}.
        </p>
      )}

      {status && <CollectionsBody status={status} />}
      <SuspiciousPairs />
      <HealthPanel />
    </>
  )
}

function CollectionsBody({ status }: { status: CollectorStatus }) {
  const { totals, sources, runs, errors, now } = status
  const last = runs[0]
  const next = nextRun(now * 1000, last?.started_at ?? null)
  const running = runs.find((r) => r.status === 'running')
  const lastDone = runs.find((r) => r.status !== 'running')
  const dbBytes = runs.find((r) => r.db_bytes != null)?.db_bytes ?? null
  const br = sources.find((s) => s.source === 'country')
  const pendingNow = lastDone?.pending ?? 0
  const accounts = sources.reduce((a, s) => a + s.accounts, 0)
  const usage = status.usage ?? null

  return (
    <>
      <section className={`notice ${running ? 'info' : last?.status === 'error' ? 'error' : 'info'} collect-now`}>
        {running ? (
          <>
            <strong>Coleta rodando agora</strong>, começou {ago(running.started_at, now)}.{' '}
            {running.run_url && <a href={running.run_url}>Acompanhar no GitHub</a>}
          </>
        ) : last ? (
          <>
            <strong>Última coleta {STATUS_LABEL[last.status].toLowerCase()}</strong> {ago(last.finished_at ?? last.started_at, now)}:{' '}
            {n(last.parsed)} replays guardados, {n(last.profiles)} contas verificadas
            {last.errors ? `, ${n(last.errors)} erros` : ''}.{' '}
            {last.run_url && <a href={last.run_url}>Ver no GitHub</a>}
          </>
        ) : (
          <strong>Nenhuma coleta registrada ainda.</strong>
        )}{' '}
        {usage && usage.rowsWritten >= WRITE_LIMIT * 0.95 && (
          <>
            <strong>O banco está perto do limite de gravações de hoje</strong>: as coletas ficam pausadas até as 21h (Brasília).{' '}
          </>
        )}
        {next ? `Próxima: ${next.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.` : 'Próxima: em instantes.'}
      </section>

      <dl className="stats">
        <div>
          <dt>Partidas guardadas</dt>
          <dd>{n(totals.replays)}</dd>
        </div>
        <div>
          <dt>Jogadores com impressão digital</dt>
          <dd>{n(totals.players)}</dd>
        </div>
        <div>
          <dt>Impressões digitais</dt>
          <dd>{n(totals.fingerprints)}</dd>
        </div>
        <div>
          <dt>Contas acompanhadas</dt>
          <dd>{n(accounts)}</dd>
        </div>
        <div>
          <dt>Relatórios salvos</dt>
          <dd>{n(totals.reports)}</dd>
        </div>
        <div>
          <dt>Período coberto</dt>
          <dd>{totals.oldest_match && totals.newest_match ? `${date(totals.oldest_match)} a ${date(totals.newest_match)}` : '—'}</dd>
        </div>
      </dl>

      <h2>Cobertura</h2>
      <div className="meters">
        {br && (
          <>
            <Meter label={`Brasileiros ativos já verificados (${n(br.checked)} de ${n(br.accounts)})`} value={br.checked} max={br.accounts} />
            <Meter label={`Brasileiros ativos com partidas no banco (${n(br.with_data)} de ${n(br.accounts)})`} value={br.with_data} max={br.accounts} />
          </>
        )}
        {dbBytes != null && <Meter label={`Uso do banco grátis (${mb(dbBytes)} de 500 MB)`} value={dbBytes} max={DB_LIMIT} />}
        {usage && new Date(usage.at * 1000).toISOString().slice(0, 10) === new Date(now * 1000).toISOString().slice(0, 10) && (
          <>
            <Meter label={`Gravações de hoje (${n(usage.rowsWritten)} de ${n(WRITE_LIMIT)} linhas; zera às 21h)`} value={usage.rowsWritten} max={WRITE_LIMIT} />
            <Meter label={`Leituras de hoje (${n(usage.rowsRead)} de ${n(READ_LIMIT)} linhas)`} value={usage.rowsRead} max={READ_LIMIT} />
          </>
        )}
      </div>
      {pendingNow > 0 && (
        <p className="muted">
          Fila: {n(pendingNow)} replays novos esperando (cada coleta baixa até {REPLAYS_PER_RUN}, com as partidas 1v1, ranqueadas ou Custom,
          primeiro).
        </p>
      )}

      <table className="players collect-sources">
        <thead>
          <tr>
            <th>Origem</th>
            <th>Contas</th>
            <th>Verificadas</th>
            <th>Com partidas no banco</th>
          </tr>
        </thead>
        <tbody>
          {sources.map((s) => (
            <tr key={s.source}>
              <td>{SOURCE_LABEL[s.source] ?? s.source}</td>
              <td>{n(s.accounts)}</td>
              <td>{n(s.checked)}</td>
              <td>{n(s.with_data)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Execuções recentes</h2>
      {runs.length === 0 ? (
        <p className="muted">Nenhuma ainda.</p>
      ) : (
        <div className="table-scroll">
          <table className="players collect-runs">
            <thead>
              <tr>
                <th>Início</th>
                <th>Situação</th>
                <th>Duração</th>
                <th>Contas</th>
                <th>Replays</th>
                <th>Sem replay</th>
                <th>Fila</th>
                <th>Erros</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id}>
                  <td>{r.run_url ? <a href={r.run_url}>{dateTime(r.started_at)}</a> : dateTime(r.started_at)}</td>
                  <td className={`run-${r.status}`}>{STATUS_LABEL[r.status]}</td>
                  <td>{lasted(r)}</td>
                  <td>{n(r.profiles)}</td>
                  <td>{n(r.parsed)}</td>
                  <td>{n(r.no_replay)}</td>
                  <td>{n(r.pending)}</td>
                  <td title={r.error_log ?? undefined}>{n(r.errors)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {last?.country && <p className="muted">{last.country}.</p>}

      {status.builds && status.builds.builds.length > 0 && <BuildsTable builds={status.builds} />}

      <h2>Erros recentes</h2>
      {errors.length === 0 && !runs.some((r) => r.error_log) ? (
        <p className="muted">Nenhum.</p>
      ) : (
        <ul className="collect-errors">
          {runs
            .filter((r) => r.status === 'error' && r.error_log)
            .slice(0, 3)
            .map((r) => (
              <li key={`run-${r.id}`}>
                <span className="muted">{dateTime(r.started_at)}</span> Execução falhou: {r.error_log!.split('\n')[0]}
              </li>
            ))}
          {errors.map((e) => (
            <li key={e.match_id}>
              <span className="muted">{dateTime(e.collected_at)}</span> Partida{' '}
              <a href={`https://aomstats.io/match/${e.match_id}`}>{e.match_id}</a> ({e.map}): {e.error}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/**
 * Leitura por versão do jogo: um patch que muda o formato dos comandos faz o parser falhar em quase todos os replays
 * do build novo. Com mais de 20% de erros em 10 replays ou mais, o cálculo diário também abre uma issue.
 */
function BuildsTable({ builds }: { builds: NonNullable<CollectorStatus['builds']> }) {
  const alarm = new Map(builds.alarms.map((a) => [a.build, a]))
  return (
    <>
      <h2>Leitura por versão do jogo</h2>
      <p className="muted">Últimos 7 dias, calculado em {dateTime(builds.computedAt)}.</p>
      <div className="table-scroll">
        <table className="players">
          <thead>
            <tr>
              <th>Build</th>
              <th>Replays</th>
              <th>Lidos</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {builds.builds.map((b) => {
              const a = alarm.get(b.build)
              return (
                <tr key={b.build}>
                  <td>{b.build}</td>
                  <td>{n(b.total)}</td>
                  <td>{pct(b.total - b.errors, b.total)}%</td>
                  <td className={a ? 'bad' : 'ok'}>{a ? `patch novo? ${a.firstError ?? ''}` : 'normal'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
