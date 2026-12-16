import { useEffect, useMemo, useState } from 'react'
import { compareProfiles, hotkeyFeatures, hotkeySimilarity, type ProfileFingerprint } from '@aom-parse/parser'
import { fetchBehaviorIndex, fetchHotkeyIndex, similarInDb } from './aomstats'
import { KeysCard } from './SmurfVisuals'
import { HabitBars } from './Habits'
import { ShareReport } from './share/ShareReport'
import { HABITS, drawProfileCard, profileCardData } from './share/profileCard'
import { prettyMap } from './share/replayReport'
import { duration } from './pages/Analyze'
import { GodPortrait } from './ui/gods'
import { godImage } from './ui/gameArt'

const dayFmt = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' })

/**
 * Padrão de comportamento de uma conta, sem comparar com ninguém: números, teclas de grupo de controle (soma e por
 * replay), hábitos de comando e o cartão em PNG. Usado na página Perfil e no Smurf Detector com uma conta só.
 */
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
  const card = useMemo(
    () => profileCardData(profile, { profileId, name, wins, losses, godName }),
    [profile, profileId, name, wins, losses], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const draw = useMemo(
    () => (ctx: CanvasRenderingContext2D, f: Parameters<typeof drawProfileCard>[1], assets: Parameters<typeof drawProfileCard>[3]) => drawProfileCard(ctx, f, card, assets),
    [card],
  )
  const art = useMemo(() => card.gods.map((g) => godImage(g.name)), [card])
  return (
    <>
      <dl className="stats">
        <div>
          <dt>eAPM</dt>
          <dd>{Math.round(profile.features.eapm)}</dd>
        </div>
        <div>
          <dt>Ctrl+N por minuto</dt>
          <dd>{profile.features.cgAssignPerMin.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}</dd>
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
                  {godName(c)} ({n})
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
      {showShare && <ShareReport draw={draw} fileName={`perfil-${name}`} label="Gerar cartão do perfil (stories, 1:1 e 16:9)" art={art} />}
    </>
  )
}

/** Contas mostradas na lista de parecidos, e até quantas o botão abre. */
const TOP = 25
const TOP_MAX = 50

type Similar = { id: number; name: string; replays: number | null; score: number; country?: string | null }
type CountryFilter = 'all' | 'same' | 'other'
const cc = (c: string | null | undefined) => (c ? c.toUpperCase() : null)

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
    { status: 'loading' } | { status: 'error'; message: string } | { status: 'done'; list: Similar[]; source: 'behavior' | 'db' | 'hotkeys'; total: number | null; computedAt: number | null; own: string | null }
  >({ status: 'loading' })
  const query = useMemo(() => hotkeyFeatures(profile.features), [profile])

  useEffect(() => {
    let alive = true
    setState({ status: 'loading' })
    ;(async () => {
      const behavior = await fetchBehaviorIndex().catch(() => null)
      if (behavior && behavior.accounts.length) {
        const list: Similar[] = []
        let own: string | null = null
        let n = 0
        for (const [id, accName, replays, features, c] of behavior.accounts) {
          // Em pedaços de 300 contas, devolvendo a vez à página: com o banco crescendo, a comparação não trava a tela.
          if (++n % 300 === 0) {
            await new Promise((r) => setTimeout(r, 0))
            if (!alive) return null
          }
          if (id === profileId) {
            own = cc(c)
            continue
          }
          const other: ProfileFingerprint = { key: String(id), profileId: id, name: accName, replays: [], civs: new Map(), features }
          list.push({ id, name: accName, replays, country: cc(c), score: compareProfiles(profile, other, undefined, { behaviorOnly: true }).score })
        }
        list.sort((a, b) => b.score - a.score)
        // A lista inteira fica guardada: o filtro de país escolhe as 25 (até 50) depois.
        return { status: 'done' as const, list, source: 'behavior' as const, total: behavior.accounts.length, computedAt: behavior.computedAt, own }
      }
      const db = await similarInDb(profileId).catch(() => null)
      if (db && db.similar.length) {
        const list = db.similar.map((s) => ({ id: s.other_id, name: s.name ?? String(s.other_id), replays: s.replays, score: s.score, country: cc(s.country) }))
        return { status: 'done' as const, list, source: 'db' as const, total: db.compared, computedAt: db.computedAt, own: cc(db.region?.country) }
      }
      if (!query.cgAssignKeys) throw new Error('a conta não usa grupos de controle, e ainda não entrou no cálculo diário do banco')
      const { accounts, computedAt } = await fetchHotkeyIndex()
      const list: Similar[] = []
      for (const [id, accName, replays, data] of accounts) {
        if (id === profileId) continue
        const score = hotkeySimilarity(query, data)
        if (score != null) list.push({ id, name: accName, replays, score })
      }
      list.sort((a, b) => b.score - a.score)
      return { status: 'done' as const, list, source: 'hotkeys' as const, total: accounts.length, computedAt, own: null }
    })().then(
      (s) => alive && s && setState(s),
      (err: unknown) => alive && setState({ status: 'error', message: err instanceof Error ? err.message : String(err) }),
    )
    return () => {
      alive = false
    }
  }, [profileId, query, profile])
  const [all, setAll] = useState(false)
  const [where, setWhere] = useState<CountryFilter>('all')
  const own = cc(country) ?? (state.status === 'done' ? state.own : null)
  // O filtro de país só aparece quando a conta analisada tem país e a lista traz o país das outras.
  const canFilter = !!own && state.status === 'done' && state.list.some((s) => s.country)
  const filter = canFilter ? where : 'all'
  const pool =
    state.status === 'done'
      ? state.list.filter((s) => filter === 'all' || (filter === 'same' ? s.country === own : !!s.country && s.country !== own)).slice(0, TOP_MAX)
      : []
  const shown = all ? pool : pool.slice(0, TOP)
  const scope = filter === 'same' ? ` de ${own}` : filter === 'other' ? ` de fora de ${own}` : ''

  return (
    <div className="pair-viz similar-accounts">
      <h3>Jogadores com o padrão mais parecido</h3>
      {state.status === 'loading' && <p className="muted">Procurando no banco…</p>}
      {state.status === 'error' && <p className="muted">Não deu para procurar no banco: {state.message}.</p>}
      {state.status === 'done' && (
        <>
          <p className="muted">
            {state.source === 'behavior'
              ? `As ${shown.length} contas${scope} mais parecidas entre ${state.total?.toLocaleString('pt-BR') ?? '?'} do banco, comparando a impressão digital completa de comportamento dos ${profile.replays.length} replays desta análise (grupos de controle, comandos, eAPM e ritmo, filas, cliques e abertura; sem os deuses) com a de cada conta${state.computedAt ? ` (cálculo de ${dayFmt.format(new Date(state.computedAt * 1000))})` : ''}.`
              : state.source === 'db'
              ? `As ${shown.length} contas${scope} mais parecidas entre ${state.total?.toLocaleString('pt-BR') ?? '?'} do banco, pela impressão digital completa (cálculo diário${state.computedAt ? ` de ${dayFmt.format(new Date(state.computedAt * 1000))}` : ''}).`
              : `As ${shown.length} contas${scope} do banco com o padrão de grupos de controle mais parecido com o destes replays, entre ${state.total?.toLocaleString('pt-BR') ?? '?'}. A lista completa do banco ainda não está disponível, então aqui vale só o padrão de hotkeys.`}
          </p>
          {canFilter && (
            <div className="radar-gods">
              {(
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
            </div>
          )}
          {pool.length === 0 ? (
            <p className="muted">{filter === 'all' ? 'Nenhuma conta do banco para comparar.' : 'Nenhuma conta do banco nesse filtro.'}</p>
          ) : (
            <ul className="bars db-bars">
              {shown.map((s) => (
                <li key={s.id}>
                  <span className="bar-label">
                    <a href={`https://aomstats.io/profile/${s.id}`}>{s.name}</a>{' '}
                    <span className="muted">
                      ({s.country ? `${s.country}, ` : ''}
                      {s.replays ?? '?'} replays)
                    </span>{' '}
                    {onCompare ? (
                      <button className="linklike" onClick={() => onCompare([profileId, s.id])}>
                        comparar
                      </button>
                    ) : (
                      <a href={`#/smurf-detector?contas=${profileId},${s.id}`}>comparar</a>
                    )}
                  </span>
                  <span className="bar">
                    <span className={`fill ${s.score >= 0.7 ? 'strong' : s.score >= 0.6 ? 'moderate' : 'weak'}`} style={{ width: `${Math.round(s.score * 100)}%` }} />
                  </span>
                  <span className="bar-value">{Math.round(s.score * 100)}%</span>
                </li>
              ))}
            </ul>
          )}
          {pool.length > TOP && (
            <button type="button" className="linklike" onClick={() => setAll((v) => !v)}>
              {all ? `Mostrar só as ${TOP} primeiras` : `Mostrar mais (até ${pool.length})`}
            </button>
          )}
          <p className="muted small">Hábitos parecidos são um indício, não uma prova. Use "comparar" para ver o que bateu e o que não bateu.</p>
        </>
      )}
    </div>
  )
}
