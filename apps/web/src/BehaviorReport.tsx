import { useEffect, useMemo, useState } from 'react'
import { compareProfiles, scoreProfiles, hotkeyFeatures, hotkeySimilarity, type GroupResult, type ProfileFingerprint } from '@aom-parse/parser'
import { MODERATE, SHORT_LABEL, STRONG, godLabel, plural } from './smurfInsights'
import { fetchBehaviorIndex, fetchHotkeyIndex, similarInDb } from './aomstats'
import { KeysCard } from './SmurfVisuals'
import { HabitBars } from './Habits'
import { ShareReport } from './share/ShareReport'
import { HABITS } from './habits'
import type { ReportDrawer } from './share/ShareReport'
import { prettyMap } from './share/names'
import { duration } from './duration'
import { GodPortrait } from './ui/gods'
import { godImage } from './ui/gameArt'
import { useWeightProfile } from './weightProfile'

const dayFmt = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' })

/**
 * Padrão de comportamento de uma conta, sem comparar com ninguém: números, teclas de grupo de controle (soma e por
 * replay), hábitos de comando e o cartão em PNG. Usado na página Perfil e no Smurf Detector com uma conta só.
 */
/** Os 3 deuses mais jogados (as imagens são carregadas antes de desenhar o cartão). */
function topGodNames(p: { civs: Map<number, number> }, godName: (civ: number) => string): string[] {
  return [...p.civs]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([civ]) => godName(civ))
}

export function BehaviorReport({
  profile,
  profileId,
  name,
  wins,
  losses,
  godName,
  starts,
  showShare = true,
}: {
  profile: ProfileFingerprint
  profileId: number
  name: string
  wins: number
  losses: number
  godName: (civ: number) => string
  /** Data (unix) de cada replay de `profile.replays`, na mesma ordem, quando se sabe. */
  starts?: (number | null)[]
  showShare?: boolean
}) {
  // O cartão (dados e desenho) vem de um import() só quando a pessoa pede as imagens.
  const load = useMemo(
    () => () =>
      import('./share/profileCard').then((m) => {
        const card = m.profileCardData(profile, { profileId, name, wins, losses, godName })
        return [{ label: '', draw: ((ctx, f, assets) => m.drawProfileCard(ctx, f, card, assets)) as ReportDrawer }]
      }),
    [profile, profileId, name, wins, losses], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const art = useMemo(() => topGodNames(profile, godName).map((g) => godImage(g)), [profile]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <dl className="stats">
        <div>
          <dt>eAPM</dt>
          <dd>{Math.round(profile.features.eapm)}</dd>
        </div>
        <div>
          <dt>Ctrl+N por minuto</dt>
          <dd>{profile.features.cgAssignPerMin.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</dd>
        </div>
        <div>
          <dt>Primeiro Ctrl+N</dt>
          <dd>{profile.features.cgFirstSec == null ? '—' : duration(profile.features.cgFirstSec)}</dd>
        </div>
        <div>
          <dt>Ações no 1º minuto</dt>
          <dd>{profile.features.firstMinuteActions == null ? '—' : Math.round(profile.features.firstMinuteActions)}</dd>
        </div>
        <div>
          <dt>Mais jogados</dt>
          <dd className="god-list">
            {[...profile.civs]
              .sort((a, b) => b[1] - a[1])
              .slice(0, 3)
              .map(([c, n]) => (
                <span key={c} className="god-chip">
                  <GodPortrait god={godName(c)} small />
                  {godLabel(godName(c))} ({n})
                </span>
              ))}
          </dd>
        </div>
      </dl>
      <KeysCard
        profiles={[profile]}
        replayLabel={(r, i) => {
          const s = starts?.[i]
          return `${s ? `${dayFmt.format(new Date(s * 1000))} · ` : ''}${prettyMap(r.map)} · ${godName(r.civId)} · ${Math.round(r.minutes)} min`
        }}
      />
      <div className="pair-viz">
        <h3>Hábitos de comando</h3>
        <p className="muted">A mesma impressão digital que o Smurf Detector compara, somando os replays analisados.</p>
        <HabitBars values={HABITS.map((h) => h.get(profile.features))} />
      </div>
      {showShare && <ShareReport load={load} fileName={`perfil-${name}`} label="Gerar cartão do perfil (stories, 1:1 e 16:9)" art={art} />}
    </>
  )
}

/** Contas mostradas na lista de parecidos, e até quantas o botão abre. */
const TOP = 25
const TOP_MAX = 50
/** Abaixo disto a nota da conta do banco é pouco confiável (fica em cinza). */
const FEW = 3
/** Filtro "5+ replays". */
const ENOUGH = 5

type Similar = { id: number; name: string; replays: number | null; score: number; country?: string | null; why?: string; other?: ProfileFingerprint }
type CountryFilter = 'all' | 'same' | 'other'
type Source = 'behavior' | 'db' | 'hotkeys'
const cc = (c: string | null | undefined) => (c ? c.toUpperCase() : null)
const scoreCls = (s: number, replays: number | null) => (replays != null && replays < FEW ? 'few' : s >= STRONG ? 'strong' : s >= MODERATE ? 'moderate' : 'weak')

/** Em que a conta mais se parece: os dois hábitos com maior semelhança. */
function whyAlike(groups: GroupResult[]) {
  const top = groups
    .filter((g) => g.similarity != null && g.similarity >= 0.75)
    .sort((x, y) => (y.similarity ?? 0) - (x.similarity ?? 0))
    .slice(0, 2)
    .map((g) => (SHORT_LABEL[g.id] ?? g.label).toLowerCase())
  return top.length ? `parecido em ${top.join(' e ')}` : undefined
}

/** Mensagem em linguagem comum para uma falha do banco. */
function friendlyError(message: string) {
  if (/limite de (leituras|gravações)/.test(message))
    return 'O banco de contas atingiu o limite grátis de hoje e volta às 21h (Brasília). Os dados não foram perdidos.'
  if (/\b5\d\d\b/.test(message)) return 'O banco de contas não respondeu agora.'
  if (/fetch|network|rede|cors/i.test(message)) return 'Não deu para falar com o banco de contas (rede).'
  return `Não deu para procurar no banco: ${message}.`
}

/**
 * As 25 contas do banco (até 50 com o botão) com o padrão mais parecido com os replays desta análise. Compara a impressão digital completa de
 * comportamento (sem os deuses) com a de todas as contas do banco, no navegador. Se essa lista ainda não existir no
 * servidor, usa o cálculo diário do banco e, por último, só o padrão de grupos de controle.
 */
export function SimilarAccounts({
  profileId,
  profile,
  onCompare,
  country,
}: {
  profileId: number
  profile: ProfileFingerprint
  onCompare?: (ids: number[]) => void
  /** País da conta analisada (código de duas letras), se a página já souber. */
  country?: string | null
}) {
  const [state, setState] = useState<
    | { status: 'loading'; done: number; total: number }
    | { status: 'error'; message: string }
    /** As listas do banco estão vazias: o cálculo diário está sendo refeito no servidor. */
    | { status: 'rebuilding' }
    | { status: 'done'; list: Similar[]; source: Source; total: number | null; computedAt: number | null; own: string | null }
  >({ status: 'loading', done: 0, total: 0 })
  /** Muda para buscar de novo ("Tentar de novo"). */
  const [attempt, setAttempt] = useState(0)
  /** Só o padrão de grupos de controle, quando a lista completa falhou. */
  const [hotkeysOnly, setHotkeysOnly] = useState(false)
  const query = useMemo(() => hotkeyFeatures(profile.features), [profile])
  const weights = useWeightProfile()
  useEffect(() => {
    let alive = true
    setState({ status: 'loading', done: 0, total: 0 })
    const byHotkeys = async () => {
      const { accounts, computedAt } = await fetchHotkeyIndex()
      if (!accounts.length) return { status: 'rebuilding' as const }
      if (!query.cgAssignKeys) throw new Error('a conta não usa grupos de controle, e ainda não entrou no cálculo diário do banco')
      const list: Similar[] = []
      for (const [id, accName, replays, data] of accounts) {
        if (id === profileId) continue
        const score = hotkeySimilarity(query, data)
        if (score != null) list.push({ id, name: accName, replays, score, why: 'parecido nas teclas de grupo' })
      }
      list.sort((a, b) => b.score - a.score)
      return { status: 'done' as const, list, source: 'hotkeys' as const, total: accounts.length, computedAt, own: null }
    }
    ;(async () => {
      if (hotkeysOnly) return byHotkeys()
      const behavior = await fetchBehaviorIndex().catch(() => null)
      if (behavior && behavior.accounts.length) {
        const list: Similar[] = []
        let own: string | null = null
        let n = 0
        const total = behavior.accounts.length
        for (const [id, accName, replays, features, c] of behavior.accounts) {
          // Em pedaços de 300 contas, devolvendo a vez à página: com o banco crescendo, a comparação não trava a tela.
          if (++n % 300 === 0) {
            if (!alive) return null
            setState({ status: 'loading', done: n, total })
            await new Promise((r) => setTimeout(r, 0))
          }
          if (id === profileId) {
            own = cc(c)
            continue
          }
          const other: ProfileFingerprint = { key: String(id), profileId: id, name: accName, replays: [], civs: new Map(), features }
          // Só a nota aqui (~3x mais rápido); o motivo é calculado para as contas que aparecem.
          list.push({ id, name: accName, replays, country: cc(c), score: scoreProfiles(profile, other, { behaviorOnly: true, profile: weights }), other })
        }
        list.sort((a, b) => b.score - a.score)
        // A lista inteira fica guardada: os filtros escolhem as 25 (até 50) depois.
        return { status: 'done' as const, list, source: 'behavior' as const, total, computedAt: behavior.computedAt, own }
      }
      const db = await similarInDb(profileId).catch(() => null)
      if (db && db.similar.length) {
        const list = db.similar.map((s) => ({ id: s.other_id, name: s.name ?? String(s.other_id), replays: s.replays, score: s.score, country: cc(s.country) }))
        return { status: 'done' as const, list, source: 'db' as const, total: db.compared, computedAt: db.computedAt, own: cc(db.region?.country) }
      }
      return byHotkeys()
    })().then(
      (s) => alive && s && setState(s),
      (err: unknown) => alive && setState({ status: 'error', message: err instanceof Error ? err.message : String(err) }),
    )
    return () => {
      alive = false
    }
  }, [profileId, query, profile, attempt, hotkeysOnly, weights])
  const [all, setAll] = useState(false)
  const [where, setWhere] = useState<CountryFilter>('all')
  const [enough, setEnough] = useState(false)
  const own = cc(country) ?? (state.status === 'done' ? state.own : null)
  // O filtro de país só aparece quando a conta analisada tem país e a lista traz o país das outras.
  const canFilter = !!own && state.status === 'done' && state.list.some((s) => s.country)
  const filter = canFilter ? where : 'all'
  const pool =
    state.status === 'done'
      ? state.list
          .filter((s) => filter === 'all' || (filter === 'same' ? s.country === own : !!s.country && s.country !== own))
          .filter((s) => !enough || (s.replays ?? 0) >= ENOUGH)
          .slice(0, TOP_MAX)
      : []
  const shown = all ? pool : pool.slice(0, TOP)
  const whyOf = (o: ProfileFingerprint) => whyAlike(compareProfiles(profile, o, undefined, { behaviorOnly: true, profile: weights }).groups) ?? ''
  const scope = filter === 'same' ? ` de ${own}` : filter === 'other' ? ` de fora de ${own}` : ''
  return (
    <div className="pair-viz similar-accounts">
      <div className="row-between">
        <h3>Jogadores com o padrão mais parecido</h3>
        {state.status === 'done' && state.total != null && (
          <span className="muted small">
            {shown.length} de {state.total.toLocaleString('pt-BR')}
          </span>
        )}
      </div>
      {state.status === 'loading' && (
        <div className="box-soft">
          <div className="row-between small">
            <span>{state.total ? `Comparando com ${state.total.toLocaleString('pt-BR')} contas do banco…` : 'Buscando as contas do banco…'}</span>
            {state.total > 0 && (
              <span className="muted">
                {state.done.toLocaleString('pt-BR')} / {state.total.toLocaleString('pt-BR')}
              </span>
            )}
          </div>
          <div className={`progress${state.total ? '' : ' indeterminate'}`}>
            <i style={state.total ? { width: `${(state.done / state.total) * 100}%` } : undefined} />
          </div>
        </div>
      )}
      {state.status === 'rebuilding' && (
        <div className="box-soft warn-box">
          <strong>A lista de parecidos está sendo recalculada no servidor.</strong>
          <p className="muted small">
            O banco de contas está refazendo o cálculo diário de semelhanças e, enquanto isso, não há contas para comparar. O restante do
            relatório está completo. Tente de novo em alguns minutos.
          </p>
          <div className="row">
            <button type="button" className="button small-button" onClick={() => setAttempt((n) => n + 1)}>
              Tentar de novo
            </button>
          </div>
        </div>
      )}
      {state.status === 'error' && (
        <div className="box-soft warn-box">
          <strong>{friendlyError(state.message)}</strong>
          <p className="muted small">O restante do relatório está completo. A lista de parecidos é buscada à parte e costuma voltar em alguns minutos.</p>
          <div className="row">
            <button type="button" className="button small-button" onClick={() => setAttempt((n) => n + 1)}>
              Tentar de novo
            </button>
            {!hotkeysOnly && query.cgAssignKeys && (
              <button type="button" className="button secondary small-button" onClick={() => setHotkeysOnly(true)}>
                Usar só grupos de controle
              </button>
            )}
          </div>
        </div>
      )}
      {state.status === 'done' && (
        <>
          <p className="muted">
            {state.source === 'behavior'
              ? `As contas${scope} mais parecidas do banco, comparando a impressão digital de comportamento dos ${profile.replays.length} replays desta análise (grupos de controle, comandos, ritmo, filas, cliques e abertura; sem os deuses)${state.computedAt ? `, com dados de ${dayFmt.format(new Date(state.computedAt * 1000))}` : ''}.${weights ? ` Perfil de pesos: ${weights.label}.` : ''}`
              : state.source === 'db'
                ? `As contas${scope} mais parecidas do banco, pela impressão digital completa (cálculo diário${state.computedAt ? ` de ${dayFmt.format(new Date(state.computedAt * 1000))}` : ''}).${weights ? ' Esta lista usa o perfil Padrão.' : ''}`
                : `As contas${scope} do banco com o padrão de grupos de controle mais parecido com o destes replays. A lista completa ainda não está disponível, então aqui vale só o padrão de teclas.`}
          </p>
          <div className="radar-gods">
            {canFilter &&
              (
                [
                  ['all', 'Todos os países'],
                  ['same', `Mesmo país (${own})`],
                  ['other', 'Outros países'],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" className={`god-filter${filter === k ? ' on' : ''}`} onClick={() => setWhere(k)}>
                  {label}
                </button>
              ))}
            <button type="button" className={`god-filter${enough ? ' on' : ''}`} onClick={() => setEnough((v) => !v)} aria-pressed={enough}>
              {ENOUGH}+ replays
            </button>
          </div>
          {pool.length === 0 ? (
            <p className="muted">{filter === 'all' && !enough ? 'Nenhuma conta do banco para comparar.' : 'Nenhuma conta do banco nesse filtro.'}</p>
          ) : (
            <ul className="similar-list">
              {shown.map((s) => {
                const k = scoreCls(s.score, s.replays)
                return (
                  <li key={s.id} className={k === 'few' ? 'few' : undefined}>
                    <div className="sim-who">
                      <a href={`https://aomstats.io/profile/${s.id}`}>{s.name}</a>{' '}
                      <span className="muted small">
                        {s.country ? `${s.country} · ` : ''}
                        {s.replays == null ? '? replays' : plural(s.replays, 'replay')}
                      </span>
                      <div className="muted small">{k === 'few' ? `só ${plural(s.replays ?? 0, 'replay')}: nota pouco confiável` : (s.why ?? (s.other ? whyOf(s.other) : ''))}</div>
                    </div>
                    <span className="bar">
                      <span className={`fill ${k === 'few' ? 'weak' : k}`} style={{ width: `${Math.round(s.score * 100)}%` }} />
                    </span>
                    <span className={`bar-value score-text ${k === 'few' ? 'weak' : k}`}>{Math.round(s.score * 100)}%</span>
                    {onCompare ? (
                      <button type="button" className="compare-btn" onClick={() => onCompare([profileId, s.id])}>
                        Comparar
                      </button>
                    ) : (
                      <a className="compare-btn" href={`#/smurf-detector?contas=${profileId},${s.id}`}>
                        Comparar
                      </a>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {pool.length > TOP && (
            <button type="button" className="linklike" onClick={() => setAll((v) => !v)}>
              {all ? `Mostrar só as ${TOP} primeiras` : `Mostrar mais (até ${pool.length})`}
            </button>
          )}
          <p className="muted small">Hábitos parecidos são um indício, não uma prova. Use "Comparar" para ver o que bateu e o que não bateu.</p>
        </>
      )}
    </div>
  )
}
