import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  FINGERPRINT_VERSION,
  GROUP_SPECS,
  KNOWN_CIVS,
  accountSignals,
  comparePairHistory,
  compareSetup,
  type AccountSignals,
  type HistoryMatch,
  compareProfiles,
  groupByProfile,
  rankAgainst,
  type Comparison,
  type CompareOptions,
  type Level,
  type ProfileFingerprint,
  type ReplayFingerprint,
} from '@aom-parse/parser'
import { parseProfileId } from '../profileId'
import { GodPortrait } from '../ui/gods'
import { ShareReport, type ReportDrawer, type ReportPage } from '../share/ShareReport'
import { drawSmurfDetails, drawSmurfGodEapm, drawSmurfSignature, type SmurfPairExtras } from '../share/smurfPairPages'
import { drawSmurfPair, drawSmurfSummary, type SmurfPairData, type SmurfSummaryData } from '../share/smurfReport'
import {
  BlockedError,
  downloadReplay,
  downloadWorldsEdgeReplay,
  worldsEdgeAvailable,
  fetchAllMatchRows,
  fetchMatchRows,
  fetchWorldsEdgeRows,
  fetchStoredHistory,
  groupMatches,
  trackProfile,
  type Match,
  type RegionInfo,
  type StoredFingerprint,
} from '../aomstats'
import { GodEapmChart, PairGauge, PairKeys, PairRadar, godEapmData, radarData } from '../SmurfVisuals'
import { useSaveReport, type SaveState } from '../reports'
import { SavedReportLink } from '../SavedReportLink'
import { SmurfDbSearch } from '../SmurfDbSearch'
import { regionRow } from '../RegionEvidence'
import { BehaviorReport, SimilarAccounts } from '../BehaviorReport'
import { savePrints } from '../savePrints'
import { readReplayLite } from '../readReplay'
import { prefetchInOrder } from '../prefetch'

/** Impressão digital de um jogador em um replay, com a origem para não contar o mesmo replay duas vezes. */
export type Entry = ReplayFingerprint & { source: string }

type Status = { kind: 'info' | 'error'; text: string }

const LEVEL_LABEL: Record<Level, string> = {
  direto: 'medido',
  inferido: 'inferido',
  cabeçalho: 'cabeçalho',
}

/** "Todos" no seletor de replays por conta. */
const ALL = 0
const PER_PROFILE = [3, 5, 8, 12, 20, 30, 50, 100, ALL]

const pct = (x: number | null | undefined) => (x == null ? '—' : `${Math.round(x * 100)}%`)

/**
 * Limiares da calibração de dez/2026 com 40 replays reais (veja "Como ler o resultado" e docs/smurf-detector.md):
 * só 1 dos 2.077 pares de pessoas diferentes passou de 70% (72%), e 95% ficaram abaixo de 60%.
 */
const STRONG = 0.7
const MODERATE = 0.6

/**
 * O resultado do Smurf Detector já calculado (impressões digitais de cada replay, histórico e escolhas da tela): é o
 * que fica salvo no link permanente #/relatorio/<id>, e abre de novo sem baixar nenhum replay.
 */
export interface SmurfReportData {
  kind: 'smurf'
  v: 1
  inputs: string[]
  perProfile: number
  entries: Entry[]
  suspects: string[]
  civNames: Record<number, string>
  histories: Record<string, HistoryMatch[]>
  countries: Record<string, string>
  regions?: Record<string, RegionInfo | null>
  /** Id do relatório salvo que esta análise continuou (mais contas ou mais replays), se houver. */
  parent?: string
}

export function smurfReportTitle(d: SmurfReportData): string {
  const names = d.suspects.map((key) => {
    const e = d.entries.find((x) => (x.profileId != null ? String(x.profileId) : `nome:${x.name}`) === key)
    return e?.name ?? key
  })
  const list = names.length ? names : [...new Set(d.entries.map((e) => e.name))].slice(0, 4)
  return `Smurf Detector · ${list.join(', ')}`
}

export function SmurfDetector({ saved, savedId }: { saved?: SmurfReportData; savedId?: string } = {}) {
  const [inputs, setInputs] = useState<string[]>(saved?.inputs ?? ['', ''])
  const [perProfile, setPerProfile] = useState(saved?.perProfile ?? 8)
  const [entries, setEntries] = useState<Entry[]>(saved?.entries ?? [])
  const [suspects, setSuspects] = useState<string[]>(saved?.suspects ?? [])
  const [civNames, setCivNames] = useState<Record<number, string>>(saved?.civNames ?? {})
  /** Histórico do aomstats de cada conta buscada (por profileId). */
  const [histories, setHistories] = useState<Record<string, HistoryMatch[]>>(saved?.histories ?? {})
  /** País do perfil, quando o aomstats manda o campo (vem da API da Relic). */
  const [countries, setCountries] = useState<Record<string, string>>(saved?.countries ?? {})
  /** Região estimada pelo servidor de cada conta (do banco), por profileId. */
  const [regions, setRegions] = useState<Record<string, RegionInfo | null>>(saved?.regions ?? {})
  /** Pede para salvar o resultado assim que a análise terminar e o estado estiver atualizado. */
  const [pendingSave, setPendingSave] = useState(false)
  const [toSave, setToSave] = useState<SmurfReportData | null>(null)
  const [log, setLog] = useState<Status[]>([])
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [pair, setPair] = useState<[string, string] | null>(null)
  /** Andamento da análise ao vivo (some no fim). */
  const [progress, setProgress] = useState<{ text: string; done: number; total: number } | null>(null)
  const cancelRef = useRef(false)

  const idsFromInputs = [...new Set(inputs.flatMap(idsIn))]
  const ids = idsFromInputs

  /** Cada link ou número colado, com o que foi reconhecido (para mostrar abaixo do campo). */
  const accountTokens = useMemo(() => {
    const seen = new Map<number, number>()
    return inputs
      .flatMap((line) => line.split(/[\s,;]+/))
      .filter(Boolean)
      .map((text, i) => {
        const id = parseProfileId(text)
        if (id == null)
          return {
            text,
            status: 'error',
            label: /aom\.gg\/.*(replay|match)/i.test(text) ? `${i + 1}. link de partida, cole o do perfil` : `${i + 1}. não reconhecido`,
          }
        const first = seen.get(id)
        if (first != null) return { text, status: 'warn', label: `${i + 1}. mesma conta do ${first}` }
        seen.set(id, i + 1)
        return { text, status: 'ok', label: `${i + 1}. perfil ${id}` }
      })
  }, [inputs])

  const civName = (id: number) => civNames[id] ?? KNOWN_CIVS[id] ?? `deus #${id}`

  const profiles = useMemo(() => groupByProfile(entries), [entries])
  const byKey = useMemo(() => new Map(profiles.map((p) => [p.key, p])), [profiles])
  const targets = (suspects.length ? suspects : profiles.filter((p) => p.replays.length >= 1).map((p) => p.key))
    .map((k) => byKey.get(k))
    .filter((p): p is ProfileFingerprint => p !== undefined)

  const say = (s: Status) => setLog((l) => [...l, s])

  /** Uma conta só pedida: mostra o padrão de comportamento dela e as contas do banco mais parecidas. */
  const soloKeys = suspects.filter((k) => /^\d+$/.test(k))
  const solo = soloKeys.length === 1 ? (byKey.get(soloKeys[0]!) ?? null) : null
  const soloStarts = useMemo(() => new Map<string, number>((histories[soloKeys[0] ?? ''] ?? []).map((h) => [`match:${h.matchId}`, h.start])), [histories, soloKeys[0]]) // eslint-disable-line react-hooks/exhaustive-deps
  const soloRecord = { wins: 0, losses: 0 }
  for (const h of histories[soloKeys[0] ?? ''] ?? []) {
    if (h.win === true) soloRecord.wins++
    else if (h.win === false) soloRecord.losses++
  }

  useEffect(() => {
    if (!pendingSave || busy) return
    setPendingSave(false)
    // Sem replays de alguma conta pedida, o relatório ficaria incompleto: espera o jogador enviar replays dela.
    if (entries.length && !missing.length)
      setToSave({ kind: 'smurf', v: 1, inputs, perProfile, entries, suspects, civNames, histories, countries, regions, ...(parentId ? { parent: parentId } : {}) })
  }, [pendingSave, busy, entries, inputs, perProfile, suspects, civNames, histories, countries, regions]) // eslint-disable-line react-hooks/exhaustive-deps
  const saveState = useSaveReport(toSave, smurfReportTitle)
  /** O relatório aberto (se veio de um link) vira o "anterior" de uma continuação. */
  const parentId = savedId ?? saved?.parent
  /** Contas pedidas que ainda não têm nenhum replay analisado. */
  const missing = suspects.filter((key) => /^\d+$/.test(key) && !entries.some((e) => String(e.profileId) === key))
  const linkState: SaveState = toSave ? saveState : savedId ? { status: 'saved', id: savedId } : { status: 'idle' }

  function addEntries(next: Entry[]) {
    setEntries((old) => {
      const seen = new Set(old.map((e) => `${e.source}|${e.profileId ?? e.name}`))
      return [...old, ...next.filter((e) => !seen.has(`${e.source}|${e.profileId ?? e.name}`))]
    })
  }

  async function analyzeProfiles(only?: number[]) {
    const ids = only ?? idsFromInputs
    if (!ids.length) return
    setBusy(true)
    setLog([])
    setSuspects((s) => [...new Set([...s, ...ids.map(String)])])
    const seenMatches = new Set(entries.map((e) => e.source))
    cancelRef.current = false
    const want = perProfile === ALL ? Number.POSITIVE_INFINITY : perProfile
    for (const id of ids) {
      if (cancelRef.current) break
      try {
        say({ kind: 'info', text: `Perfil ${id}: buscando partidas…` })
        setProgress({ text: `Perfil ${id}: buscando partidas…`, done: 0, total: 0 })
        trackProfile(id)
        // O histórico guardado pelo coletor tem as partidas cujo replay o aomstats já apagou (depois de um patch). A
        // World's Edge (a lista do aom.gg) acrescenta as partidas recentes que o aomstats não registrou.
        const aomRows =
          perProfile === ALL
            ? fetchAllMatchRows(id, {
                cancelled: () => cancelRef.current,
                onPage: (n) => setProgress({ text: `Perfil ${id}: ${n} partidas encontradas no aomstats…`, done: 0, total: 0 }),
              })
            : fetchMatchRows(id)
        const [fetched, weRows, stored] = await Promise.all([
          aomRows.then(
            (rows) => ({ rows, error: null as unknown }),
            (error: unknown) => ({ rows: [] as Awaited<ReturnType<typeof fetchMatchRows>>, error }),
          ),
          fetchWorldsEdgeRows(id).catch(() => [] as Awaited<ReturnType<typeof fetchWorldsEdgeRows>>),
          fetchStoredHistory(id, perProfile === ALL ? 1000 : Math.max(perProfile, 20)),
        ])
        if (stored) setRegions((r) => ({ ...r, [String(id)]: stored.region ?? null }))
        if (fetched.error && !stored?.fingerprints.length && !weRows.length) throw fetched.error
        if (fetched.error) say({ kind: 'error', text: `Perfil ${id}: ${describe(fetched.error)} Usando só o histórico guardado e a World's Edge.` })
        const rows = [...fetched.rows, ...weRows]
        const country = rows.find((r) => r.profile_id === id && typeof r.country === 'string' && r.country)?.country
        if (typeof country === 'string') setCountries((c) => ({ ...c, [String(id)]: country.toUpperCase() }))
        const all = groupMatches(rows)
        setHistories((h) => ({
          ...h,
          [String(id)]: all.map((m) => ({
            matchId: m.id,
            start: m.start,
            duration: m.duration,
            win: m.players.find((p) => p.profileId === id)?.win ?? null,
            players: m.players.map((p) => p.profileId),
          })),
        }))
        const storedPrints = new Map<number, StoredFingerprint[]>()
        const learnedFromDb: Record<number, string> = {}
        for (const f of stored?.fingerprints ?? []) {
          if (f.god && !/^\d+$/.test(f.god)) learnedFromDb[f.civ_id] = f.god
          if (f.version !== FINGERPRINT_VERSION) continue
          storedPrints.set(f.match_id, [...(storedPrints.get(f.match_id) ?? []), f])
        }
        setCivNames((c) => ({ ...learnedFromDb, ...c }))
        type Candidate = {
          id: number
          start: number
          replay?: string
          stored?: StoredFingerprint[]
          players?: Match['players']
          /** Tem replay na World's Edge (API oficial do jogo, a mesma do aom.gg). */
          we?: boolean
        }
        const candidates = new Map<number, Candidate>()
        // Também as partidas sem replay no aomstats: a World's Edge guarda por meses, inclusive Custom e acima de 10 MB.
        for (const m of all) candidates.set(m.id, { id: m.id, start: m.start, replay: m.replays[0], players: m.players })
        for (const m of stored?.matches ?? []) {
          const prints = storedPrints.get(m.match_id)
          if (!prints) continue
          candidates.set(m.match_id, { ...candidates.get(m.match_id), id: m.match_id, start: m.start, stored: prints })
        }
        const sorted = [...candidates.values()].sort((a, b) => b.start - a.start)
        // As partidas que já estão no banco usam a impressão digital guardada: nada a baixar nem ler de novo.
        const inDb = sorted.filter((c) => c.stored).length
        if (inDb) say({ kind: 'info', text: `Perfil ${id}: ${inDb} partida${inDb === 1 ? '' : 's'} já no nosso banco (sem baixar de novo).` })
        const chosen: Candidate[] = []
        const weChecked = new Set<number>()
        let weFails = 0
        let weSkipped = 0
        for (const c of sorted) {
          if (chosen.length >= want || cancelRef.current) break
          if (c.replay || c.stored) {
            chosen.push(c)
            continue
          }
          // No máximo 60 partidas procuradas na World's Edge por conta, de 10 em 10 (sem limite em "Todos").
          if (weFails >= 3 || (perProfile !== ALL && weChecked.size >= 60)) continue
          if (!weChecked.has(c.id)) {
            const batch = sorted.filter((x) => !x.replay && !x.stored && !weChecked.has(x.id)).slice(0, 10)
            setProgress({ text: `Perfil ${id}: procurando replays na World's Edge (${weChecked.size + batch.length} partidas fora do banco)…`, done: 0, total: 0 })
            batch.forEach((x) => weChecked.add(x.id))
            try {
              const available = await worldsEdgeAvailable(batch.map((x) => x.id))
              for (const x of batch) if (available.has(x.id)) x.we = true
              weFails = 0
            } catch (err) {
              // Falha passageira: pula este lote e segue; só desiste depois de 3 lotes seguidos sem resposta.
              weFails++
              weSkipped += batch.length
              if (weFails >= 3) say({ kind: 'error', text: `Perfil ${id}: ${describe(err)} (parei de procurar lá)` })
            }
          }
          if (c.we) chosen.push(c)
        }
        if (weSkipped && weFails < 3) {
          say({ kind: 'info', text: `Perfil ${id}: a World's Edge não respondeu para ${weSkipped} partidas; segui com as outras.` })
        }
        if (!chosen.length) {
          say({ kind: 'error', text: `Perfil ${id}: nenhuma partida com replay no aomstats, na World's Edge nem no histórico guardado.` })
          continue
        }
        let ok = 0
        let fromDb = 0
        let fromWe = 0
        /** Baixa o replay (nada para as partidas que já vieram do banco ou de outra conta). */
        const download = async (m: Candidate): Promise<{ bytes: Uint8Array; we: boolean } | null> => {
          if (m.stored || seenMatches.has(`match:${m.id}`)) return null
          if (!m.replay) return { bytes: await downloadWorldsEdgeReplay(m.id), we: true }
          try {
            return { bytes: await downloadReplay(m.replay), we: false }
          } catch (err) {
            // O aomstats pode ter apagado o arquivo: tenta a World's Edge.
            if (err instanceof BlockedError) throw err
            return { bytes: await downloadWorldsEdgeReplay(m.id), we: true }
          }
        }
        let i = 0
        // Os próximos 2 replays já baixam enquanto o atual é lido no Web Worker.
        for await (const { item: m, result, error } of prefetchInOrder(chosen, download, { stop: () => cancelRef.current })) {
          if (cancelRef.current) {
            say({ kind: 'info', text: `Perfil ${id}: parado a pedido, com ${ok} de ${chosen.length} replays.` })
            break
          }
          setProgress({ text: `Perfil ${id}: lendo replays`, done: i++, total: chosen.length })
          const source = `match:${m.id}`
          if (seenMatches.has(source)) {
            ok++
            continue
          }
          seenMatches.add(source)
          if (m.stored) {
            addEntries(m.stored.map((f) => ({ ...f.data, source })))
            ok++
            fromDb++
            continue
          }
          try {
            if (error) throw error
            if (result!.we) fromWe++
            const replay = await readReplayLite(result!.bytes)
            // Aprende os nomes dos deuses: o aomstats diz o nome, o replay diz o id.
            const learned: Record<number, string> = {}
            for (const p of replay.players) {
              const god = m.players?.find((x) => x.profileId === p.profileId && x.fromAomstats !== false)?.god
              if (god && !/^\d+$/.test(god)) learned[p.civId] = god
            }
            setCivNames((c) => ({ ...c, ...learned }))
            const prints = replay.prints
            addEntries(prints.map((f) => ({ ...f, source })))
            // O replay veio da internet: as impressões digitais entram no banco também.
            void savePrints(replay, m.start, m.id, prints)
            if (replay.commandsError) say({ kind: 'error', text: `Partida ${m.id}: comandos lidos só em parte (${replay.commandsError}).` })
            ok++
          } catch (err) {
            say({ kind: 'error', text: `Partida ${m.id}: ${describe(err)}` })
            if (err instanceof BlockedError) break
          }
        }
        say({
          kind: 'info',
          text: `Perfil ${id}: ${ok} de ${chosen.length} replays analisados${
            [fromDb ? `${fromDb} do histórico guardado` : '', fromWe ? `${fromWe} da World's Edge` : ''].filter(Boolean).join(', ').replace(/^(.+)$/, ' ($1)')
          }.`,
        })
      } catch (err) {
        say({ kind: 'error', text: `Perfil ${id}: ${describe(err)}` })
      }
    }
    setProgress(null)
    setBusy(false)
    setPendingSave(true)
  }

  // #/smurf-detector?contas=1,2 (link "comparar" da busca por padrão de hotkeys): já preenche e analisa.
  useEffect(() => {
    if (saved) return
    const param = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('contas')
    const list = (param ?? '').split(',').map(Number).filter((n) => Number.isSafeInteger(n) && n > 0)
    if (!list.length) return
    history.replaceState(null, '', '#/smurf-detector')
    compareFromDb(list)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /** Vindo da busca no banco: põe as contas nos campos e analisa (o banco é usado primeiro, o aomstats completa). */
  function compareFromDb(list: number[]) {
    setInputs(list.map(String))
    setPair(null)
    void analyzeProfiles(list).then(() => {
      if (list.length === 2) setPair([String(list[0]), String(list[1])])
    })
  }

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return
    setBusy(true)
    setLog([])
    const next: Entry[] = []
    let uploaded = 0
    let alreadyIn = 0
    for (const file of Array.from(files)) {
      try {
        const replay = await readReplayLite(new Uint8Array(await file.arrayBuffer()))
        const source = `file:${replay.seed ?? ''}:${replay.envelope.ticks}:${replay.map}`
        const prints = replay.prints
        next.push(...prints.map((f) => ({ ...f, source })))
        // Bônus: as impressões digitais (não o arquivo) entram no banco e ajudam as próximas análises.
        const sent = await savePrints(replay, undefined, undefined, prints)
        if (sent === 'saved' || sent === 'replaced') uploaded++
        else if (sent === 'exists') alreadyIn++
        if (replay.commandsError) say({ kind: 'error', text: `${file.name}: comandos lidos só em parte (${replay.commandsError}).` })
      } catch (err) {
        say({ kind: 'error', text: `${file.name}: ${describe(err)}` })
      }
    }
    addEntries(next)
    say({
      kind: 'info',
      text:
        `${files.length} arquivo(s) lido(s).` +
        (uploaded ? ` ${uploaded} partida(s) nova(s) entraram no banco.` : '') +
        (alreadyIn ? ` ${alreadyIn} já estavam no banco.` : ''),
    })
    setBusy(false)
    setPendingSave(true)
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    void handleFiles(e.dataTransfer.files)
  }

  function reset() {
    setEntries([])
    setHistories({})
    setCountries({})
    setRegions({})
    setSuspects([])
    setLog([])
    setPair(null)
    setToSave(null)
  }

  const pairA = pair && byKey.get(pair[0])
  const pairB = pair && byKey.get(pair[1])

  return (
    <>
      <h1>Smurf Detector</h1>
      <p>
        Cruza perfis diferentes e compara os <strong>hábitos</strong> de cada jogador nos replays: quais teclas de
        grupo de controle ele usa, quanto usa Shift, o ritmo de ações, o tipo de comando que mais dá, como clica. Quanto
        mais os hábitos baterem, maior a chance de as contas serem da mesma pessoa.
      </p>

      <section className="notice smurf-caveat">
        <strong>Uma semelhança é um indício, não uma prova.</strong> O replay não grava as teclas apertadas, só os
        comandos que chegam ao jogo. Algumas métricas são medidas de verdade (o Ctrl+N e o Shift aparecem no comando),
        outras são deduzidas a partir de padrões. Jogadores do mesmo nível, que copiam a mesma build, podem parecer
        parecidos. Use o resultado para investigar, nunca para acusar sozinho.
      </section>

      <SmurfDbSearch onCompare={compareFromDb} onLive={(id) => compareFromDb([id])} busy={busy} />

      <h2>
        Comparar contas específicas <span className="muted">(opcional)</span>
      </h2>
      <p className="muted">
        Cole os links do aomstats.io ou do aom.gg (ou os números de perfil) das contas suspeitas, quantas quiser, uma por
        linha (vírgula ou espaço também separam). Os dois sites usam o mesmo número de perfil, então links dos dois para a
        mesma conta contam como uma conta só. O site baixa as últimas partidas de cada uma, e os adversários dessas
        partidas também entram na análise, como base de comparação.
      </p>
      <div className="account-list">
        <textarea
          className="text account-text"
          rows={Math.min(Math.max(inputs.length, 3), 12)}
          placeholder={'https://aomstats.io/profile/1077740313\nhttps://www.aom.gg/profile/1076507196\n1077683099'}
          value={inputs.join('\n')}
          onChange={(e) => setInputs(e.target.value.split('\n'))}
          aria-label="Contas para comparar, uma por linha"
        />
        {accountTokens.length > 0 && (
          <ol className="account-chips">
            {accountTokens.map((t, i) => (
              <li key={i} className={t.status} title={t.text}>
                {t.label}
              </li>
            ))}
          </ol>
        )}
        {accountTokens.some((t) => t.status === 'warn') && (
          <p className="notice">
            A mesma conta aparece mais de uma vez (o aomstats.io e o aom.gg usam o mesmo número de perfil). Ela entra uma vez só
            na análise.
          </p>
        )}
      </div>
      <div className="row smurf-controls">
        <label className="muted">
          Replays por conta{' '}
          <select value={perProfile} onChange={(e) => setPerProfile(Number(e.target.value))}>
            {PER_PROFILE.map((n) => (
              <option key={n} value={n}>
                {n === ALL ? 'Todos' : n}
              </option>
            ))}
          </select>
        </label>
        <button className={`button${busy ? ' loading' : ''}`} disabled={!ids.length || busy} onClick={() => void analyzeProfiles()}>
          {busy ? 'Analisando…' : ids.length > 1 ? `Cruzar ${ids.length} contas` : ids.length === 1 ? 'Analisar 1 conta' : 'Cole pelo menos um link'}
        </button>
        {busy && (
          <button className="button secondary" onClick={() => (cancelRef.current = true)}>
            Parar
          </button>
        )}
        {entries.length > 0 && (
          <button className="button secondary" disabled={busy} onClick={reset}>
            Limpar tudo
          </button>
        )}
      </div>

      <label
        className={`dropzone${dragging ? ' active' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <input type="file" accept=".mythrec,.gz" multiple onChange={(e) => void handleFiles(e.target.files)} />
        {busy
          ? 'Lendo…'
          : 'Bônus: envie replays (.mythrec / .mythrec.gz). Cada jogador vira um perfil, e as impressões digitais (não o arquivo) entram no banco para ajudar as próximas análises.'}
      </label>

      {progress && (
        <div className="smurf-progress">
          <p className="muted">
            {progress.text}
            {progress.total > 0 ? `: ${progress.done} de ${progress.total}…` : ''}
          </p>
          <div className={`progress${progress.total ? '' : ' indeterminate'}`}>
            <i style={progress.total ? { width: `${(progress.done / progress.total) * 100}%` } : undefined} />
          </div>
        </div>
      )}
      {perProfile === ALL && !busy && !entries.length && (
        <p className="muted small">
          "Todos" lê todas as partidas da conta que tiverem replay (banco, aomstats e World's Edge). Pode levar vários minutos e
          baixar centenas de MB; dá para parar a qualquer momento.
        </p>
      )}

      {log.length > 0 && (
        <ul className="smurf-log">
          {log.map((s, i) => (
            <li key={i} className={s.kind === 'error' ? 'error' : 'muted'}>
              {s.text}
            </li>
          ))}
        </ul>
      )}

      {missing.length > 0 && !busy && (
        <section className="notice warning no-replays">
          <strong>
            {missing.length === 1 ? `A conta ${missing[0]} não tem` : `As contas ${missing.join(', ')} não têm`}{' '}
            replays para analisar
          </strong>{' '}
          (nem no nosso banco, nem no aomstats, nem na World's Edge). Envie alguns replays dela no campo acima e o relatório é gerado e salvo
          em seguida. Sem isso, ela fica de fora da comparação.
        </section>
      )}

      {saved && !toSave && (
        <p className="muted continue-hint">
          Dá para continuar esta análise: cole mais contas ou envie mais replays. Um novo relatório é salvo com outro link,
          e este continua valendo.
        </p>
      )}
      {toSave?.parent && <p className="muted continue-hint">Continuação do relatório <a href={`#/relatorio/${toSave.parent}`}>{toSave.parent}</a>.</p>}
      {saved?.parent && !toSave && (
        <p className="muted continue-hint">
          Continuação do relatório <a href={`#/relatorio/${saved.parent}`}>{saved.parent}</a>.
        </p>
      )}

      {profiles.length > 0 && !missing.length && <SavedReportLink state={linkState} />}

      {profiles.length > 0 && (
        <>
          <h2>Contas analisadas</h2>
          <ProfilesTable profiles={profiles} suspects={suspects} civName={civName} histories={histories} />

          {solo && !busy && (
            <section className="card player-profile solo-profile">
              <h2>Padrão de comportamento de {solo.name}</h2>
              <p className="muted">
                Só esta conta, sem comparar com ninguém: {solo.replays.length} replay{solo.replays.length === 1 ? '' : 's'} analisado
                {solo.replays.length === 1 ? '' : 's'}.
              </p>
              <BehaviorReport
                profile={solo}
                profileId={Number(solo.key)}
                name={solo.name}
                wins={soloRecord.wins}
                losses={soloRecord.losses}
                godName={civName}
                starts={solo.replays.map((r) => soloStarts.get((r as Entry).source) ?? null)}
              />
              <SimilarAccounts
                profileId={Number(solo.key)}
                profile={solo}
                onCompare={compareFromDb}
                country={countries[solo.key] ?? regions[solo.key]?.country ?? null}
              />
            </section>
          )}

          {targets.length >= 2 && (
            <>
              <h2>Quem se parece com quem</h2>
              <p className="muted">Clique em um par para ver o que bateu e o que não bateu.</p>
              <Matrix targets={targets} civName={civName} onPick={(a, b) => setPair([a, b])} selected={pair} />
              <SummaryShare targets={targets} civName={civName} replays={new Set(entries.map((e) => e.source)).size} />
            </>
          )}

          <h2>Mais parecidos com cada conta</h2>
          <p className="muted">
            Comparação com todos os jogadores já carregados, inclusive os adversários. A linha "ele mesmo" mostra quanto
            os replays da própria conta se parecem entre si: é a referência do que é "mesma pessoa".
          </p>
          <div className="smurf-rankings">
            {(suspects.length ? targets : targets.slice(0, 6)).map((t) => (
              <RankingCard key={t.key} target={t} profiles={profiles} civName={civName} onPick={(b) => setPair([t.key, b])} />
            ))}
          </div>

          {pairA && pairB && (
            <PairDetail
              a={pairA}
              b={pairB}
              profiles={profiles}
              civName={civName}
              histories={histories}
              countries={countries}
              regions={regions}
            />
          )}
        </>
      )}

      <WhatIsMeasured />
    </>
  )
}

/** Ids de perfil em um texto (aceita vários links separados por espaço, vírgula ou quebra de linha). */
function idsIn(text: string): number[] {
  return text
    .split(/[\s,;]+/)
    .map(parseProfileId)
    .filter((x): x is number => x !== null)
}

function describe(err: unknown): string {
  if (err instanceof BlockedError)
    return 'o navegador não conseguiu falar com o aomstats.io (CORS ou rede). Baixe os replays e arraste aqui.'
  return err instanceof Error ? err.message : String(err)
}

function profileLabel(p: ProfileFingerprint) {
  return p.name
}

function ProfilesTable({
  profiles,
  suspects,
  civName,
  histories,
}: {
  profiles: ProfileFingerprint[]
  suspects: string[]
  civName: (id: number) => string
  histories: Record<string, HistoryMatch[]>
}) {
  const [showAll, setShowAll] = useState(false)
  const hasHistory = Object.keys(histories).length > 0
  const sorted = [...profiles].sort(
    (a, b) => Number(suspects.includes(b.key)) - Number(suspects.includes(a.key)) || b.replays.length - a.replays.length,
  )
  const shown = showAll ? sorted : sorted.slice(0, TABLE_MAX)
  return (
    <>
      <table className="players">
        <thead>
          <tr>
            <th>Conta</th>
            <th>Replays</th>
            <th>Deuses</th>
            <th>eAPM</th>
            <th>Ctrl+N/min</th>
            {hasHistory && <th title="Partidas de até 6 min perdidas, no histórico do aomstats">Derrotas curtas</th>}
          </tr>
        </thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.key}>
              <td>
                {suspects.includes(p.key) && <span className="badge">suspeita</span>}{' '}
                {p.profileId ? <a href={`https://aomstats.io/profile/${p.profileId}`}>{p.name}</a> : p.name}
              </td>
              <td>{p.replays.length}</td>
              <td>
                <GodList civs={p.civs} civName={civName} />
              </td>
              <td>{Math.round(p.features.eapm)}</td>
              <td>{p.features.cgAssignPerMin.toFixed(1).replace('.', ',')}</td>
              {hasHistory && <td>{shortLosses(histories[p.key])}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {sorted.length > TABLE_MAX && (
        <button type="button" className="linklike" onClick={() => setShowAll((v) => !v)}>
          {showAll ? `Mostrar só as ${TABLE_MAX} primeiras` : `Mostrar todas (${sorted.length})`}
        </button>
      )}
    </>
  )
}

/** No máximo 10 contas e 10 deuses por conta na tabela; o resto abre num botão. */
const TABLE_MAX = 10

function GodList({ civs, civName }: { civs: ProfileFingerprint['civs']; civName: (id: number) => string }) {
  const [open, setOpen] = useState(false)
  const sorted = [...civs].sort((a, b) => b[1] - a[1])
  const shown = open ? sorted : sorted.slice(0, TABLE_MAX)
  return (
    <span className="god-list">
      {shown.map(([id, n]) => (
        <span key={id} className="god-chip">
          <GodPortrait god={civName(id)} small />
          {civName(id)}
          {n > 1 ? ` ×${n}` : ''}
        </span>
      ))}
      {sorted.length > TABLE_MAX && (
        <button type="button" className="linklike" onClick={() => setOpen((v) => !v)}>
          {open ? 'ver menos' : `+${sorted.length - TABLE_MAX} ver todos`}
        </button>
      )}
    </span>
  )
}

function shortLosses(matches: HistoryMatch[] | undefined) {
  if (!matches) return ''
  const s = accountSignals(matches)
  if (s.shortLossFrac === null) return '—'
  const flag = s.shortLossFrac > 0.2 && (s.longWinRate ?? 0) > 0.6
  return (
    <span title={`Vitórias em partidas longas: ${pct(s.longWinRate)}`} className={flag ? 'error' : undefined}>
      {pct(s.shortLossFrac)}
      {flag && ' ⚠'}
    </span>
  )
}

function scoreClass(s: number) {
  return s >= STRONG ? 'strong' : s >= MODERATE ? 'moderate' : 'weak'
}

function Matrix({
  targets,
  civName,
  onPick,
  selected,
}: {
  targets: ProfileFingerprint[]
  civName: (id: number) => string
  onPick: (a: string, b: string) => void
  selected: [string, string] | null
}) {
  return (
    <div className="matrix-wrap">
      <table className="matrix">
        <thead>
          <tr>
            <th />
            {targets.map((t) => (
              <th key={t.key}>{profileLabel(t)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {targets.map((a) => (
            <tr key={a.key}>
              <th>{profileLabel(a)}</th>
              {targets.map((b) => {
                if (a.key === b.key) return <td key={b.key} className="diag">—</td>
                const s = compareProfiles(a, b, civName).score
                const isSel = selected && selected[0] === a.key && selected[1] === b.key
                return (
                  <td key={b.key}>
                    <button className={`cell ${scoreClass(s)}${isSel ? ' selected' : ''}`} onClick={() => onPick(a.key, b.key)}>
                      {pct(s)}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function RankingCard({
  target,
  profiles,
  civName,
  onPick,
}: {
  target: ProfileFingerprint
  profiles: ProfileFingerprint[]
  civName: (id: number) => string
  onPick: (key: string) => void
}) {
  const { ranked, selfScore } = rankAgainst(target, profiles, civName)
  const rows: { key: string; label: string; score: number; self?: boolean }[] = ranked
    .slice(0, 5)
    .map((r) => ({ key: r.profile.key, label: `${r.profile.name} (${r.profile.replays.length})`, score: r.score }))
  if (selfScore !== null) rows.push({ key: target.key, label: 'ele mesmo', score: selfScore, self: true })
  rows.sort((x, y) => y.score - x.score)
  return (
    <article className="card">
      <h3>
        {target.name} <span className="muted">· {target.replays.length} replay(s)</span>
      </h3>
      {rows.length === 0 && <p className="muted">Ainda não há outros jogadores para comparar.</p>}
      <ul className="bars">
        {rows.map((r) => (
          <li key={r.key + (r.self ? '-self' : '')}>
            {r.self ? (
              <span className="bar-label muted">{r.label}</span>
            ) : (
              <button className="linklike bar-label" onClick={() => onPick(r.key)}>
                {r.label}
              </button>
            )}
            <span className="bar">
              <span className={`fill ${r.self ? 'self' : scoreClass(r.score)}`} style={{ width: pct(r.score) }} />
            </span>
            <span className="bar-value">{pct(r.score)}</span>
          </li>
        ))}
      </ul>
    </article>
  )
}

function verdict(
  c: Comparison,
  a: ProfileFingerprint,
  b: ProfileFingerprint,
  profiles: ProfileFingerprint[],
  civName: (id: number) => string,
  opts: CompareOptions = {},
) {
  const ra = rankAgainst(a, profiles, civName, opts)
  const rb = rankAgainst(b, profiles, civName, opts)
  const topA = ra.ranked[0]?.profile.key === b.key
  const topB = rb.ranked[0]?.profile.key === a.key
  const selfRefs = [ra.selfScore, rb.selfScore].filter((x): x is number => x !== null)
  const selfRef = selfRefs.length ? selfRefs.reduce((x, y) => x + y, 0) / selfRefs.length : null
  const fewReplays = a.replays.length < 3 || b.replays.length < 3
  const fewPeople = profiles.length < 6

  let title: string
  let cls: string
  if (c.score >= STRONG && (topA || topB)) {
    title = 'Hábitos muito parecidos'
    cls = 'strong'
  } else if (c.score >= MODERATE) {
    title = 'Hábitos parecidos em parte'
    cls = 'moderate'
  } else {
    title = 'Hábitos diferentes'
    cls = 'weak'
  }
  const notes: string[] = []
  if (opts.behaviorOnly) {
    // Só dois perfis na tela: "o mais parecido" não diz nada.
  } else if (topA && topB) notes.push(`Um é o jogador mais parecido com o outro entre os ${profiles.length} carregados.`)
  else if (topA) notes.push(`${b.name} é quem mais se parece com ${a.name} entre os ${profiles.length} carregados.`)
  else if (topB) notes.push(`${a.name} é quem mais se parece com ${b.name} entre os ${profiles.length} carregados.`)
  if (selfRef !== null)
    notes.push(
      `Para comparar: os replays de uma mesma conta se parecem ${pct(selfRef)} entre si${
        c.score >= selfRef ? ', e este par chega a esse nível.' : '.'
      }`,
    )
  if (opts.behaviorOnly) {
    notes.push('Só padrões de comportamento: teclas de grupo de controle, mix de comandos, ritmo (APM), Shift e filas, cliques e abertura. Deuses, servidor e conexão ficam de fora.')
    if (a.replays.length === 1 || b.replays.length === 1)
      notes.push('Um replay só de um dos lados: um jogo isolado varia mais que a média de vários, então leia a nota com folga.')
  } else if (fewReplays) notes.push('Poucos replays em pelo menos uma das contas: o resultado é instável. Use 5 ou mais por conta.')
  if (fewPeople && !opts.behaviorOnly) notes.push('Poucos jogadores carregados para comparar. Com mais contas a base de referência fica melhor.')
  return { title, cls, notes }
}

export function PairDetail({
  a,
  b,
  profiles,
  civName,
  histories,
  countries,
  regions,
  behaviorOnly = false,
}: {
  a: ProfileFingerprint
  b: ProfileFingerprint
  profiles: ProfileFingerprint[]
  civName: (id: number) => string
  histories: Record<string, HistoryMatch[]>
  countries: Record<string, string>
  regions: Record<string, RegionInfo | null>
  /** Só padrões de comportamento: sem deuses, conexão, região e histórico de partidas. */
  behaviorOnly?: boolean
}) {
  const opts: CompareOptions = { behaviorOnly }
  const c = compareProfiles(a, b, civName, opts)
  const v = verdict(c, a, b, profiles, civName, opts)
  const groups = [...c.groups].sort((x, y) => (y.similarity ?? -1) - (x.similarity ?? -1))
  return (
    <section className="card pair">
      <h2>
        {a.name} × {b.name}
      </h2>
      <PairGauge score={c.score} title={v.title} cls={v.cls} moderate={MODERATE} strong={STRONG} />
      <ul className="muted">
        {v.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <PairRadar a={a} b={b} profiles={profiles} civName={civName} />
      <PairKeys a={a} b={b} />
      <GodEapmChart a={a} b={b} civName={civName} />

      {groups.map((g) => (
        <details key={g.id} className="group">
          <summary>
            <span className="bar-label">
              {g.label} <span className={`badge level-${g.level}`}>{LEVEL_LABEL[g.level]}</span>
            </span>
            <span className="bar">
              <span className="fill group-fill" style={{ width: pct(g.similarity) }} />
            </span>
            <span className="bar-value">{pct(g.similarity)}</span>
          </summary>
          <p className="muted">
            {g.description} Peso {g.weight}.
          </p>
          <table className="players compact">
            <thead>
              <tr>
                <th>Métrica</th>
                <th>{a.name}</th>
                <th>{b.name}</th>
                <th>Bate</th>
              </tr>
            </thead>
            <tbody>
              {g.components.map((x) => (
                <tr key={x.label} className={x.weight === 0 ? 'muted' : undefined}>
                  <td>
                    {x.label}
                    {x.weight === 0 && ' (só informativo, não entra na nota)'}
                  </td>
                  <td>{x.a}</td>
                  <td>{x.b}</td>
                  <td>{pct(x.similarity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ))}

      {!behaviorOnly && <SetupEvidence a={a} b={b} countries={countries} regions={regions} />}
      {!behaviorOnly && <HistoryEvidence a={a} b={b} histories={histories} />}
      <PairShare
        a={a}
        b={b}
        score={c.score}
        title={v.title}
        strength={v.cls}
        notes={v.notes}
        groups={groups}
        profiles={profiles}
        countries={countries}
        civName={civName}
        behaviorOnly={behaviorOnly}
      />
    </section>
  )
}

/**
 * Imagens para redes sociais do par aberto, em sequência: 1) nota e veredito, 2) impressão digital (medidor,
 * faixas e radar), 3) teclas de grupo, nota por hábito e conexão. Só desenha o que a página já calculou.
 */
function PairShare({
  a,
  b,
  score,
  title,
  strength,
  notes,
  groups,
  profiles,
  countries,
  civName,
  behaviorOnly = false,
}: {
  a: ProfileFingerprint
  b: ProfileFingerprint
  civName: (id: number) => string
  score: number
  title: string
  strength: string
  notes: string[]
  groups: { label: string; similarity: number | null; level: Level }[]
  profiles: ProfileFingerprint[]
  countries: Record<string, string>
  behaviorOnly?: boolean
}) {
  const radar = radarData(a, b, profiles)
  const setup = behaviorOnly ? [] : compareSetup(a, b)
  const ca = countries[a.key]
  const cb = countries[b.key]
  if (!behaviorOnly && (ca || cb)) setup.unshift({ label: 'País do perfil', a: ca ?? '—', b: cb ?? '—', match: ca && cb ? ca === cb : null })
  const godEapm = godEapmData(a, b, civName).slice(0, 8)
  const key = JSON.stringify([a.key, b.key, a.replays.length, b.replays.length, score, title, notes, groups.map((g) => [g.label, g.similarity, g.level]), radar, setup, godEapm])
  const pages = useMemo<ReportPage[]>(
    () => {
      const data: SmurfPairData = {
        a: a.name,
        b: b.name,
        replaysA: a.replays.length,
        replaysB: b.replays.length,
        score,
        title,
        strength,
        notes,
        groups: groups.map((g) => ({ label: g.label, similarity: g.similarity })),
      }
      const extras: SmurfPairExtras = {
        moderate: MODERATE,
        strong: STRONG,
        radar: { axes: radar.axes, a: radar.va, b: radar.vb, similar: radar.similar, different: radar.different },
        keys: { a: a.features.cgAssignKeys, b: b.features.cgAssignKeys },
        levels: groups.map((g) => ({ label: g.label, similarity: g.similarity, level: LEVEL_LABEL[g.level] })),
        setup,
        godEapm,
      }
      const n = godEapm.length ? 4 : 3
      const draw1: ReportDrawer = (ctx, f, assets) => drawSmurfPair(ctx, f, data, assets, `1/${n}`)
      const draw2: ReportDrawer = (ctx, f, assets) => drawSmurfSignature(ctx, f, data, extras, assets, `2/${n}`)
      const draw3: ReportDrawer = (ctx, f, assets) => drawSmurfDetails(ctx, f, data, extras, assets, `3/${n}`)
      const draw4: ReportDrawer = (ctx, f, assets) => drawSmurfGodEapm(ctx, f, data, extras, assets, `4/${n}`)
      return [
        { label: 'nota e veredito', draw: draw1 },
        { label: 'impressão digital lado a lado', draw: draw2 },
        { label: behaviorOnly ? 'teclas e hábitos' : 'teclas, hábitos e conexão', draw: draw3 },
        ...(godEapm.length ? [{ label: 'eAPM por deus', draw: draw4 }] : []),
      ]
    },
    [key, behaviorOnly],
  )
  return <ShareReport pages={pages} fileName={`smurf-${a.name}-x-${b.name}`} />
}

/** Imagens para redes sociais com os pares mais parecidos entre as contas analisadas. */
function SummaryShare({ targets, civName, replays }: { targets: ProfileFingerprint[]; civName: (id: number) => string; replays: number }) {
  const pairs: SmurfSummaryData['pairs'] = []
  for (let i = 0; i < targets.length; i++)
    for (let j = i + 1; j < targets.length; j++) {
      const score = compareProfiles(targets[i]!, targets[j]!, civName).score
      pairs.push({ a: targets[i]!.name, b: targets[j]!.name, score, strength: scoreClass(score) })
    }
  pairs.sort((x, y) => y.score - x.score)
  const key = JSON.stringify([replays, pairs])
  const data = useMemo<SmurfSummaryData>(
    () => ({ accounts: targets.length, replays, pairs }),
    [key],
  )
  const draw = useCallback<ReportDrawer>((ctx, f, assets) => drawSmurfSummary(ctx, f, data, assets), [data])
  return <ShareReport draw={draw} fileName="smurf-resumo" label="Gerar imagens do resumo para compartilhar" />
}

/** Conexão e configuração gravadas no replay (e país, se o aomstats mandar). Fora da nota. */
function SetupEvidence({
  a,
  b,
  countries,
  regions,
}: {
  a: ProfileFingerprint
  b: ProfileFingerprint
  countries: Record<string, string>
  regions: Record<string, RegionInfo | null>
}) {
  const rows = compareSetup(a, b)
  const ra = regions[a.key]
  const rb = regions[b.key]
  const ca = countries[a.key] ?? ra?.country?.toUpperCase()
  const cb = countries[b.key] ?? rb?.country?.toUpperCase()
  if (ra !== undefined || rb !== undefined) rows.splice(1, 0, regionRow(ra, rb))
  if (ca || cb) rows.unshift({ label: 'País do perfil', a: ca ?? '—', b: cb ?? '—', match: ca && cb ? ca === cb : null })
  const mark = (m: boolean | null) => (m === null ? '—' : m ? 'bate' : 'não bate')
  return (
    <div className="history">
      <h3>Conexão e configuração</h3>
      <p className="muted">
        Do cabeçalho do replay. Não existe ping, IP nem hardware no replay. O servidor é escolhido para os dois jogadores
        da partida, então só pesa em muitas partidas. A "região estimada pelo servidor" cruza o servidor de cada partida
        com o país dos outros jogadores (veja <a href="https://github.com/forkxx/aom-parse/blob/main/docs/regiao-pelo-servidor.md">como funciona</a>).
        O idioma do jogo só aparece nos replays que a própria conta gravou. Não entra na nota.
      </p>
      <table className="players compact">
        <thead>
          <tr>
            <th />
            <th>{a.name}</th>
            <th>{b.name}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td>{r.label}</td>
              <td>{r.a}</td>
              <td>{r.b}</td>
              <td className={r.match === false ? 'error' : undefined}>{mark(r.match)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const fmtDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

/** Indícios do histórico do aomstats: não entram na nota, porque vêm de outra fonte e têm outro peso. */
function HistoryEvidence({
  a,
  b,
  histories,
}: {
  a: ProfileFingerprint
  b: ProfileFingerprint
  histories: Record<string, HistoryMatch[]>
}) {
  const ha = histories[a.key]
  const hb = histories[b.key]
  if (!ha || !hb || a.profileId == null || b.profileId == null) {
    return (
      <p className="muted history">
        Busque as duas contas pelo link do aomstats para ver também os indícios do histórico de partidas (horários e
        partidas simultâneas).
      </p>
    )
  }
  const sa: AccountSignals = accountSignals(ha)
  const sb: AccountSignals = accountSignals(hb)
  const r = comparePairHistory({ profileId: a.profileId, matches: ha, signals: sa }, { profileId: b.profileId, matches: hb, signals: sb })
  return (
    <div className="history">
      <h3>Histórico de partidas (aomstats)</h3>
      <p className="muted">Estes indícios não entram na nota acima; servem para confirmar ou descartar.</p>
      <ul>
        <li>
          {r.overlapping.length > 0 ? (
            <>
              <strong className="error">{r.overlapping.length} partida(s) ao mesmo tempo.</strong> Exemplo:{' '}
              {fmtDate.format(new Date(r.overlapping[0]![0].start * 1000))}. Uma pessoa não joga duas partidas de uma vez,
              então isso pesa contra serem a mesma pessoa (a não ser que a conta seja compartilhada).
            </>
          ) : (
            <>Nenhuma partida simultânea entre as {ha.length} e {hb.length} partidas listadas. É o esperado se forem a mesma pessoa, mas acontece também por acaso.</>
          )}
        </li>
        {r.together.length > 0 && (
          <li>
            As duas contas estiveram na mesma partida {r.together.length} vez(es). Smurfs às vezes jogam contra a própria
            conta para manipular o rating; também pode ser só coincidência de fila.
          </li>
        )}
        <li>
          Horário em que jogam:{' '}
          {r.hourSimilarity === null
            ? 'poucas partidas para comparar (mínimo de 5 em cada conta).'
            : `${pct(r.hourSimilarity)} parecido (distribuição pelas 24 horas do dia, no seu fuso).`}
        </li>
      </ul>
    </div>
  )
}

function WhatIsMeasured() {
  return (
    <section className="card measured">
      <h2>Como funciona</h2>
      <p>
        Para cada jogador de cada replay o site extrai uma "impressão digital" de hábitos e junta os replays da mesma
        conta. Dois perfis são comparados grupo a grupo; cada grupo vira uma nota de 0% a 100% e a nota final é a média
        ponderada.
      </p>
      <ul>
        {GROUP_SPECS.map((g) => (
          <li key={g.id}>
            <strong>{g.label}</strong> <span className={`badge level-${g.level}`}>{LEVEL_LABEL[g.level]}</span> (peso{' '}
            {g.weight}): {g.description}
          </li>
        ))}
        <li>
          <strong>Deuses escolhidos</strong> <span className="badge level-cabeçalho">cabeçalho</span> (peso 1): deuses
          maiores jogados. Muitos jogadores usam os deuses do momento, então pesa pouco.
        </li>
      </ul>
      <h3>Como ler o resultado</h3>
      <p>
        Na calibração com 40 replays reais (65 contas, de 1v1 a 4v4), os três pares confirmados de contas da mesma
        pessoa ficaram 84%, 75% e 68% parecidos, e em todos cada conta era a mais parecida da outra. Os 2.077 pares de
        pessoas diferentes ficaram em média 42%, 95% deles abaixo de 60% e só um acima de 70% (72%). Por isso o site
        chama de "muito parecido" a partir de {pct(STRONG)} (quando o par também é o mais parecido um do outro) e de
        "parecido em parte" a partir de {pct(MODERATE)}. Um smurf de verdade pode ficar só em "parecido em parte": a nota
        é um indício, não uma prova.
      </p>
      <h3>O que o replay não mostra</h3>
      <p>
        Teclas remapeadas, movimento de câmera e cliques que não viram comando não ficam no replay. A seleção só fica
        gravada para quem gravou o replay: só dele dá para deduzir quando ele chamou um grupo (grupo "Seleção"). Dos
        outros jogadores, o "uso dos grupos" é deduzido de ordens dadas às unidades de um grupo salvo.
      </p>
      <p>
        O algoritmo passou por 20 ciclos de auditoria e por uma calibração com smurfs reais. O relatório, com a pesquisa sobre como se identificam smurfs e
        jogadores e o que mudou em cada ciclo, está em{' '}
        <a href="https://github.com/forkxx/aom-parse/blob/main/docs/smurf-detector.md">docs/smurf-detector.md</a>.
      </p>
    </section>
  )
}
