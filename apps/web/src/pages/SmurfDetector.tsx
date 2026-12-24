import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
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
  type GroupResult,
} from '@aom-parse/parser'
import { parseProfileId } from '../profileId'
import { GodPortrait } from '../ui/gods'
import { ShareReport, type ReportDrawer, type ReportPage } from '../share/ShareReport'
import type { SmurfPairExtras } from '../share/smurfPairPages'
import type { SmurfPairData, SmurfSummaryData } from '../share/smurfReport'
import {
  BlockedError,
  downloadReplay,
  downloadWorldsEdgeReplay,
  worldsEdgeAvailable,
  fetchAllMatchRows,
  fetchMatchRows,
  fetchWorldsEdgeRows,
  fetchStoredHistory,
  cutWarning,
  groupMatches,
  trackProfile,
  type Match,
  type RegionInfo,
  type StoredFingerprint,
} from '../aomstats'
import { GodEapmChart, PairKeys, godEapmData } from '../SmurfVisuals'
import {
  ConfidenceCard,
  ConfidencePill,
  ContributionChart,
  EapmStrip,
  EvidenceColumns,
  HabitCompare,
  LevelTag,
  MethodFooter,
  PrintHeader,
  PairVerdict,
  ReplaysUsed,
  printReport,
  SectionNav,
  Term,
} from '../SmurfReportParts'
import {
  MODERATE,
  SELF_PAIRS,
  SHORT_LABEL,
  STRONG,
  STRONG_MIN_REPLAYS,
  UNRELATED_MEAN,
  UNRELATED_MEAN_BASE,
  cleanEntries,
  confidenceFor,
  contributions,
  evidenceFor,
  godLabel,
  habitRows,
  mainGap,
  plural,
  scoreClass,
  summaryText,
  verdictFor,
  type IgnoreReason,
} from '../smurfInsights'
import { reportUrl } from '../reports'
import {
  ApmCurve,
  ApmPhases,
  Bigrams,
  EraTimeline,
  Fold,
  Intervals,
  MicroDetails,
  NO_FILTER,
  OpeningRoutine,
  PairFilters,
  PairKpis,
  RareHabits,
  Who,
  filterActive,
  filterText,
  filterProfile,
  filterTest,
  type PairFilter,
} from '../SmurfPairStats'
import { useSaveReport, type SaveState } from '../reports'
import { mergeNames, nameUse, shownName, useAccountNames, type AccountNames } from '../accountNames'
import { NamesPanel, type NamesSide } from '../NamesPanel'
import { SavedReportLink } from '../SavedReportLink'
import { SmurfDbSearch } from '../SmurfDbSearch'
import { useWeightProfile, WeightProfilePicker } from '../weightProfile'
import { WatchList } from '../WatchList'
import { regionRow } from '../RegionEvidence'
import { BehaviorReport, SimilarAccounts } from '../BehaviorReport'
import { savePrints } from '../savePrints'
import { readReplayLite, readerCount, startReading } from '../readReplay'
import { scoreRangeAsync, warmBehaviorIndex } from '../compareClient'
import type { ScoreRange } from '../compareJobs'
import { DataGate, REPLAY_MB, deviceFreeDownloads } from '../dataGate'
import { track, useStages } from '../deferred'
import { useWakeLock } from '../wakeLock'
import { limiter, prefetchInOrder } from '../prefetch'
import { useToast } from '../ui/Toast'
import '../smurf.css'

/** Impressão digital de um jogador em um replay, com a origem para não contar o mesmo replay duas vezes. */
export type Entry = ReplayFingerprint & { source: string }

type Status = { kind: 'info' | 'error'; text: string }

const LEVEL_LABEL: Record<Level, string> = {
  direto: 'lido do replay',
  inferido: 'estimado',
  cabeçalho: 'dado da partida',
}

/** "Todos" no seletor de replays por conta. */
const ALL = 0
/** Contas analisadas ao mesmo tempo. */
const PARALLEL_ACCOUNTS = 4
const PER_PROFILE = [3, 5, 8, 12, 20, 30, 50, 100, ALL]

const pct = (x: number | null | undefined) => (x == null ? '—' : `${Math.round(x * 100)}%`)

// Limiares (STRONG 70%, MODERATE 60%) em smurfInsights.ts: calibração de dez/2026 com 40 replays reais, em que só 1 dos
// 2.077 pares de pessoas diferentes passou de 70% (72%) e 95% ficaram abaixo de 60% (docs/smurf-detector.md).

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
  /** Todos os nomes de cada conta (por profileId). */
  names?: Record<string, AccountNames>
  /** Nome escolhido para identificar a conta, quando não é o atual. */
  chosenNames?: Record<string, string>
  /** Id do relatório salvo que esta análise continuou (mais contas ou mais replays), se houver. */
  parent?: string
}

export function smurfReportTitle(d: SmurfReportData): string {
  const names = d.suspects.map((key) => {
    const e = d.entries.find((x) => (x.profileId != null ? String(x.profileId) : `nome:${x.name}`) === key)
    return shownName(d.names?.[key], d.chosenNames?.[key]) ?? e?.name ?? key
  })
  const list = names.length ? names : [...new Set(d.entries.map((e) => e.name))].slice(0, 4)
  return `Smurf Detector · ${list.join(', ')}`
}

export function SmurfDetector({ saved, savedId, savedAt }: { saved?: SmurfReportData; savedId?: string; savedAt?: number } = {}) {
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
  /** Contas cujos nomes são buscados: as pedidas e as do par aberto (que pode ter um adversário). */
  const [pair, setPair] = useState<[string, string] | null>(null)
  const { names: accountNames, setCurrent: setCurrentName } = useAccountNames(
    [...new Set([...suspects, ...(pair ?? [])])].filter((k) => /^\d+$/.test(k)).map(Number),
    saved?.names,
  )
  const [chosenNames, setChosenNames] = useState<Record<string, string>>(saved?.chosenNames ?? {})
  /** Pede para salvar o resultado assim que a análise terminar e o estado estiver atualizado. */
  const [pendingSave, setPendingSave] = useState(false)
  const [toSave, setToSave] = useState<SmurfReportData | null>(null)
  const [log, setLog] = useState<Status[]>([])
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  /** Andamento da análise ao vivo (some no fim). */
  const [progress, setProgress] = useState<{ text: string; done: number; total: number } | null>(null)
  /** Andamento de cada conta pedida (para o resumo com os círculos e a % geral). */
  const [accounts, setAccounts] = useState<AccountProgress[]>([])
  const setAccount = (id: number, patch: Partial<AccountProgress>) =>
    setAccounts((list) => list.map((a) => (a.id === id ? { ...a, ...patch } : a)))
  const cancelRef = useRef(false)
  /** Pergunta antes de gastar muitos dados (celular fora do Wi-Fi): quantos replays faltam baixar, ou null. */
  const [askData, setAskData] = useState<number | null>(null)
  const gate = useRef<DataGate | null>(null)
  useWakeLock(busy)
  // Saiu da página: para a análise. Antes ela seguia baixando replays (5 a 10 MB cada) sem ninguém ver.
  useEffect(
    () => () => {
      cancelRef.current = true
      gate.current?.reply(false)
    },
    [],
  )
  const toast = useToast()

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

  const civName = useCallback((id: number) => godLabel(civNames[id] ?? KNOWN_CIVS[id] ?? `deus #${id}`), [civNames])

  /** Sem replays repetidos nem partidas curtas demais (que ficam listadas em "Partidas usadas"). */
  const cleaned = useMemo(() => cleanEntries(entries), [entries])
  const grouped = useMemo(() => groupByProfile(cleaned.used), [cleaned])
  const allProfiles = useMemo(
    () =>
      grouped.map((p) => {
        const name = shownName(accountNames[p.key], chosenNames[p.key])
        return name && name !== p.name ? { ...p, name } : p
      }),
    [grouped, accountNames, chosenNames],
  )
  /** Contas com pouco dado (saíram cedo, quase sem ações) ou com um valor fora do comum. */
  const flags = useMemo(() => dataFlags(allProfiles), [allProfiles])
  const [hideWeak, setHideWeak] = useState(false)
  const weights = useWeightProfile()
  const weakCount = allProfiles.filter((p) => flags.get(p.key)?.weak && !suspects.includes(p.key)).length
  const profiles = useMemo(
    () => (hideWeak ? allProfiles.filter((p) => !flags.get(p.key)?.weak || suspects.includes(p.key)) : allProfiles),
    [allProfiles, flags, hideWeak, suspects],
  )
  const byKey = useMemo(() => new Map(profiles.map((p) => [p.key, p])), [profiles])
  const targets = (suspects.length ? suspects : profiles.filter((p) => p.replays.length >= 1).map((p) => p.key))
    .map((k) => byKey.get(k))
    .filter((p): p is ProfileFingerprint => p !== undefined)

  const targetsKey = targets.map((t) => `${t.key}:${t.replays.length}`).join()
  const say = (s: Status) => setLog((l) => [...l, s])

  /** Uma conta só pedida: mostra o padrão de comportamento dela e as contas do banco mais parecidas. */
  const soloKeys = suspects.filter((k) => /^\d+$/.test(k))
  const solo = soloKeys.length === 1 ? (byKey.get(soloKeys[0]!) ?? null) : null
  // Com a análise em andamento, a lista de parecidos fica com o primeiro resultado e só é refeita no fim.
  const similarBase = useRef<ProfileFingerprint | null>(null)
  if (!busy || similarBase.current?.key !== solo?.key) similarBase.current = solo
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
      setToSave({ kind: 'smurf', v: 1, inputs, perProfile, entries, suspects, civNames, histories, countries, regions, names: accountNames, chosenNames, ...(parentId ? { parent: parentId } : {}) })
  }, [pendingSave, busy, entries, inputs, perProfile, suspects, civNames, histories, countries, regions]) // eslint-disable-line react-hooks/exhaustive-deps
  const saveState = useSaveReport(toSave, smurfReportTitle)
  // A lista de nomes chegou depois da análise: entra no relatório que ainda não foi gravado.
  useEffect(() => {
    if (saveState.status === 'ready') setToSave((d) => (d && d.names !== accountNames ? { ...d, names: accountNames } : d))
  }, [accountNames, saveState.status])
  /** Troca o nome que identifica a conta. O link criado antes tem o nome antigo: o relatório volta a pedir um link. */
  const pickName = (key: string, name: string) => {
    const next = { ...chosenNames, [key]: name }
    setChosenNames(next)
    setToSave((d) => d && { ...d, names: accountNames, chosenNames: next })
  }
  /** O relatório aberto (se veio de um link) vira o "anterior" de uma continuação. */
  const parentId = savedId ?? saved?.parent
  /** Contas pedidas que ainda não têm nenhum replay analisado. */
  const missing = suspects.filter((key) => /^\d+$/.test(key) && !entries.some((e) => String(e.profileId) === key))
  const linkState: SaveState = toSave ? saveState : savedId ? { status: 'saved', id: savedId } : { status: 'idle' }

  function addEntries(next: Entry[]) {
    setEntries((old) => {
      const seen = new Set(old.map((e) => `${e.source}|${e.profileId ?? e.name}`))
      const added: Entry[] = []
      for (const e of next) {
        // O mesmo replay enviado duas vezes no mesmo lote também conta uma vez só.
        const k = `${e.source}|${e.profileId ?? e.name}`
        if (seen.has(k)) continue
        seen.add(k)
        added.push(e)
      }
      return [...old, ...added]
    })
  }

  async function analyzeProfiles(only?: number[]) {
    const ids = only ?? idsFromInputs
    if (!ids.length) return
    setBusy(true)
    setLog([])
    setAccounts(ids.map((id) => ({ id, phase: 'todo', db: 0, done: 0, total: 0 })))
    setSuspects((s) => [...new Set([...s, ...ids.map(String)])])
    const seenMatches = new Set(entries.map((e) => e.source))
    cancelRef.current = false
    gate.current = new DataGate(deviceFreeDownloads(), setAskData)
    const want = perProfile === ALL ? Number.POSITIVE_INFINITY : perProfile
    // Uma conta só: a lista de contas parecidas já desce enquanto os replays são buscados.
    if (ids.length === 1) warmBehaviorIndex()
    // As partidas entram na tela juntas (no fim de cada conta ou a cada 15 s): cada entrada recalcula todos os perfis e
    // notas, e fazer isso a cada partida travava a página por minutos no celular com centenas de partidas.
    const batch: Entry[] = []
    let learnedGods: Record<number, string> = {}
    let shownAt = Number.NEGATIVE_INFINITY
    /** Põe na tela o que já foi lido, se a última vez foi há mais de `gap` ms. */
    const flush = (gap = 0) => {
      if (performance.now() - shownAt < gap) return
      if (Object.keys(learnedGods).length) {
        const learned = learnedGods
        learnedGods = {}
        setCivNames((c) => ({ ...c, ...learned }))
      }
      if (!batch.length) return
      addEntries(batch.splice(0))
      shownAt = performance.now()
    }
    /** Downloads e leituras ao mesmo tempo, somando todas as contas: cada replay segura de 5 a 10 MB até ser lido. */
    const slot = limiter(readerCount() + 2)
    const claimed = new Set<number>()
    const analyzeOne = async (id: number) => {
      try {
        say({ kind: 'info', text: `Perfil ${id}: buscando partidas…` })
        setAccount(id, { phase: 'search' })
        trackProfile(id)
        // O histórico guardado pelo coletor tem as partidas cujo replay o aomstats já apagou (depois de um patch). A
        // World's Edge (a lista do aom.gg) acrescenta as partidas recentes que o aomstats não registrou.
        const storedHistory = fetchStoredHistory(id, perProfile === ALL ? 1000 : Math.max(perProfile, 20))
        // "Todos": tudo o que o banco tem entra no relatório, então ele já aparece enquanto o resto é procurado.
        if (perProfile === ALL)
          void storedHistory.then((stored) => {
            const prints = (stored?.fingerprints ?? []).filter((f) => f.version === FINGERPRINT_VERSION)
            if (!prints.length || cancelRef.current) return
            setRegions((r) => ({ ...r, [String(id)]: stored!.region ?? null }))
            for (const f of prints) {
              if (f.god && !/^\d+$/.test(f.god)) learnedGods[f.civ_id] = f.god
              batch.push({ ...f.data, source: `match:${f.match_id}` })
            }
            setAccount(id, { db: new Set(prints.map((f) => f.match_id)).size })
            flush(1500)
          })
        const aomRows =
          perProfile === ALL
            ? fetchAllMatchRows(id, {
                cancelled: () => cancelRef.current,
                onPage: (n) => setAccount(id, { note: `${n} partidas encontradas no aomstats` }),
                onCut: (l) => say({ kind: 'error', text: `Perfil ${id}: ${cutWarning(l)}` }),
              })
            : fetchMatchRows(id)
        const [fetched, weRows, stored] = await Promise.all([
          aomRows.then(
            (rows) => ({ rows, error: null as unknown }),
            (error: unknown) => ({ rows: [] as Awaited<ReturnType<typeof fetchMatchRows>>, error }),
          ),
          fetchWorldsEdgeRows(id).catch(() => [] as Awaited<ReturnType<typeof fetchWorldsEdgeRows>>),
          storedHistory,
        ])
        if (stored) setRegions((r) => ({ ...r, [String(id)]: stored.region ?? null }))
        if (fetched.error && !stored?.fingerprints.length && !weRows.length) throw fetched.error
        if (fetched.error) say({ kind: 'error', text: `Perfil ${id}: ${describe(fetched.error)} Usando só o histórico guardado e a World's Edge.` })
        const rows = [...fetched.rows, ...weRows]
        const country = rows.find((r) => r.profile_id === id && typeof r.country === 'string' && r.country)?.country
        if (typeof country === 'string') setCountries((c) => ({ ...c, [String(id)]: country.toUpperCase() }))
        const all = groupMatches(rows)
        const current = all.flatMap((m) => m.players).find((p) => p.profileId === id)?.name
        if (current && current !== String(id)) setCurrentName(id, current)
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
        /** O servidor já sabe que a World's Edge não tem o replay destas. */
        const absent = new Set(stored?.absent)
        const weSearch = (x: Candidate) => !x.replay && !x.stored && !absent.has(x.id) && !weChecked.has(x.id)
        const toSearch = Math.min(sorted.filter(weSearch).length, perProfile === ALL ? Number.POSITIVE_INFINITY : 60)
        let weFails = 0
        let weSkipped = 0
        for (const c of sorted) {
          if (chosen.length >= want || cancelRef.current) break
          if (c.replay || c.stored) {
            chosen.push(c)
            continue
          }
          // No máximo 60 partidas procuradas na World's Edge por conta, de 20 em 20 (sem limite em "Todos", de 60 em 60).
          if (weFails >= 3 || (perProfile !== ALL && weChecked.size >= 60)) continue
          if (weSearch(c)) {
            const asked = sorted.filter(weSearch).slice(0, perProfile === ALL ? 60 : 20)
            setAccount(id, { note: `replays na World's Edge, ${weChecked.size} de ${toSearch} partidas` })
            asked.forEach((x) => weChecked.add(x.id))
            try {
              const available = await worldsEdgeAvailable(asked.map((x) => x.id), (n) => (weSkipped += n), id)
              for (const x of asked) if (available.has(x.id)) x.we = true
              weFails = 0
            } catch (err) {
              // Falha passageira: pula este lote e segue; só desiste depois de 3 lotes seguidos sem resposta.
              weFails++
              weSkipped += asked.length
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
          setAccount(id, { phase: 'failed' })
          return
        }
        // As que o banco já tem entram de uma vez, sem passar pela fila de downloads.
        const fromDb = chosen.filter((m) => m.stored)
        let toRead = chosen.filter((m) => !m.stored)
        for (const m of fromDb) {
          seenMatches.add(`match:${m.id}`)
          for (const f of m.stored!) batch.push({ ...f.data, source: `match:${m.id}` })
        }
        // Antes da pergunta e dos downloads, o que o banco tem já aparece.
        if (toRead.length) flush(ids.length === 1 ? 0 : 1500)
        // Se a pergunta aparecer, o andamento mostra que a análise está parada esperando a resposta.
        setAccount(id, { phase: 'ask', db: fromDb.length })
        if (!(await gate.current!.need(toRead.length)) && !cancelRef.current) {
          say({ kind: 'info', text: `Perfil ${id}: ${plural(toRead.length, 'replay ficou', 'replays ficaram')} sem baixar, para economizar dados.` })
          toRead = []
        }
        let ok = fromDb.length
        let fromWe = 0
        /** Partidas cujo arquivo na fonte está vazio (envio do jogo que falhou): resumidas numa linha só. */
        let empty = 0
        setAccount(id, { phase: 'read', db: fromDb.length, done: 0, total: toRead.length })
        /** Baixa o replay (nada para as partidas que já vieram de outra conta). */
        const download = async (m: Candidate): Promise<{ bytes: Uint8Array; we: boolean } | null> => {
          if (cancelRef.current || seenMatches.has(`match:${m.id}`) || claimed.has(m.id)) return null
          claimed.add(m.id)
          if (!m.replay) return { bytes: await downloadWorldsEdgeReplay(m.id), we: true }
          let bytes: Uint8Array
          try {
            bytes = await downloadReplay(m.replay)
          } catch (err) {
            // O aomstats pode ter apagado o arquivo: tenta a World's Edge.
            if (err instanceof BlockedError) throw err
            return { bytes: await downloadWorldsEdgeReplay(m.id), we: true }
          }
          // Arquivo de poucos bytes no aomstats (envio que falhou): a World's Edge pode ter o replay inteiro.
          if (bytes.length < 1024) {
            const we = await downloadWorldsEdgeReplay(m.id).catch(() => null)
            if (we && we.length >= 1024) return { bytes: we, we: true }
          }
          return { bytes, we: false }
        }
        let paintedAt = 0
        let i = 0
        // Os próximos replays já baixam e são lidos (um Worker por leitor do aparelho) enquanto o atual é usado.
        const fetchAndRead = (m: Candidate) =>
          slot(async () => {
            const d = await download(m)
            if (!d) return null
            const lite = startReading(d.bytes)
            // Só libera a vez depois de lido; um erro de leitura aparece quando a partida for usada.
            await lite.catch(() => {})
            return { we: d.we, lite }
          })
        for await (const { item: m, result, error } of prefetchInOrder(toRead, fetchAndRead, { ahead: readerCount() + 1, stop: () => cancelRef.current })) {
          if (cancelRef.current) {
            say({ kind: 'info', text: `Perfil ${id}: parado a pedido, com ${ok} de ${chosen.length} replays.` })
            break
          }
          // Downloads demorados: mostra o que já foi lido a cada 15 s.
          flush(15_000)
          // Atualiza o andamento no máximo 5 vezes por segundo e devolve a vez à tela.
          if (performance.now() - paintedAt > 200) {
            paintedAt = performance.now()
            setAccount(id, { done: i })
            await new Promise((next) => setTimeout(next, 0))
          }
          i++
          const source = `match:${m.id}`
          if (seenMatches.has(source)) {
            ok++
            continue
          }
          // Outra conta desta análise já está baixando a mesma partida.
          if (!error && !result) {
            ok++
            continue
          }
          seenMatches.add(source)
          try {
            if (error) throw error
            if (result!.we) fromWe++
            const replay = await result!.lite
            // Aprende os nomes dos deuses: o aomstats diz o nome, o replay diz o id.
            const learned: Record<number, string> = {}
            for (const p of replay.players) {
              const god = m.players?.find((x) => x.profileId === p.profileId && x.fromAomstats !== false)?.god
              if (god && !/^\d+$/.test(god)) learned[p.civId] = god
            }
            learnedGods = { ...learnedGods, ...learned }
            const prints = replay.prints
            for (const f of prints) batch.push({ ...f, source })
            // O replay veio da internet: as impressões digitais entram no banco também.
            void savePrints(replay, m.start, m.id, prints)
            if (replay.commandsError) say({ kind: 'error', text: `Partida ${m.id}: comandos lidos só em parte (${replay.commandsError}).` })
            ok++
          } catch (err) {
            // O erro volta do Web Worker só como texto.
            if (err instanceof Error && /^Arquivo vazio/.test(err.message)) empty++
            else say({ kind: 'error', text: `Partida ${m.id}: ${describe(err)}` })
            if (err instanceof BlockedError) break
          }
        }
        flush(1500)
        if (empty)
          say({
            kind: 'info',
            text: `Perfil ${id}: ${empty} partida${empty === 1 ? '' : 's'} sem replay de verdade na fonte (o jogo enviou um arquivo vazio); ficaram de fora.`,
          })
        setAccount(id, { phase: ok ? 'done' : 'failed', done: toRead.length })
        say({
          kind: 'info',
          text: `Perfil ${id}: ${ok} de ${chosen.length} replays analisados${
            [fromDb.length ? `${fromDb.length} do nosso banco` : '', fromWe ? `${fromWe} da World's Edge` : ''].filter(Boolean).join(', ').replace(/^(.+)$/, ' ($1)')
          }.`,
        })
      } catch (err) {
        say({ kind: 'error', text: `Perfil ${id}: ${describe(err)}` })
        setAccount(id, { phase: 'failed' })
      }
    }
    const queue = [...ids]
    await Promise.all(
      Array.from({ length: PARALLEL_ACCOUNTS }, async () => {
        for (let id = queue.shift(); id !== undefined && !cancelRef.current; id = queue.shift()) await analyzeOne(id)
      }),
    )
    flush()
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
    setAccounts([])
    const next: Entry[] = []
    let uploaded = 0
    let alreadyIn = 0
    let read = 0
    for (const file of Array.from(files)) {
      setProgress({ text: 'Lendo replays', done: read++, total: files.length })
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
    setProgress(null)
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
    setAccounts([])
    setPair(null)
    setToSave(null)
  }

  /** Nota de cada par entre as contas pedidas, do mais parecido para o menos. */
  const pairScores = useMemo(() => {
    const out: { a: ProfileFingerprint; b: ProfileFingerprint; score: number }[] = []
    for (let i = 0; i < targets.length; i++)
      for (let j = i + 1; j < targets.length; j++) out.push({ a: targets[i]!, b: targets[j]!, score: compareProfiles(targets[i]!, targets[j]!, civName, { profile: weights }).score })
    return out.sort((x, y) => y.score - x.score)
  }, [targets.map((t) => `${t.key}:${t.replays.length}`).join(), civNames, weights]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Sem par escolhido, o relatório já abre o par mais parecido. */
  const shownPair: [string, string] | null = pair ?? (pairScores[0] ? [pairScores[0].a.key, pairScores[0].b.key] : null)
  const pairA = shownPair && byKey.get(shownPair[0])
  const pairB = shownPair && byKey.get(shownPair[1])
  const pick = (a: string, b: string) => {
    setPair([a, b])
    requestAnimationFrame(() => document.getElementById('par')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  /** Data (unix) de cada partida, pelo histórico das contas buscadas. */
  const starts = useMemo(() => {
    const m = new Map<string, number>()
    for (const list of Object.values(histories)) for (const h of list) m.set(`match:${h.matchId}`, h.start)
    return m
  }, [histories])
  const startOf = (r: ReplayFingerprint & { source?: string }) => (r.source ? (starts.get(r.source) ?? null) : null)
  /** Quantos jogadores tinha cada partida (2 = 1v1), pelos jogadores lidos do mesmo replay. */
  const playersBySource = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const e of entries) {
      const set = m.get(e.source) ?? new Set<string>()
      set.add(entryKey(e))
      m.set(e.source, set)
    }
    return new Map([...m].map(([k, v]) => [k, v.size]))
  }, [entries])
  const playersOf = (r: ReplayFingerprint & { source?: string }) => (r.source ? (playersBySource.get(r.source) ?? null) : null)
  /** Todos os nomes da conta para o par aberto: os do banco e os das partidas desta análise. */
  const namesSide = (p: ProfileFingerprint): NamesSide => ({
    list: mergeNames(accountNames[p.key], entries.filter((e) => entryKey(e) === p.key).map((e) => ({ name: e.name, start: startOf(e) }))),
    shown: p.name,
    onPick: (name) => pickName(p.key, name),
  })
  /** Anterior e próximo par na ordem da nota. */
  const pairIndex = shownPair ? pairScores.findIndex((x) => (x.a.key === shownPair[0] && x.b.key === shownPair[1]) || (x.a.key === shownPair[1] && x.b.key === shownPair[0])) : -1
  const pairLabel = (i: number) => (pairScores[i] ? `${pairScores[i].a.name} × ${pairScores[i].b.name}, ${pct(pairScores[i].score)}` : undefined)
  const pairNav =
    pairIndex >= 0 && pairScores.length > 1
      ? {
          index: pairIndex,
          total: pairScores.length,
          prev: pairIndex > 0 ? () => pick(pairScores[pairIndex - 1]!.a.key, pairScores[pairIndex - 1]!.b.key) : undefined,
          next: pairIndex < pairScores.length - 1 ? () => pick(pairScores[pairIndex + 1]!.a.key, pairScores[pairIndex + 1]!.b.key) : undefined,
          prevLabel: pairLabel(pairIndex - 1),
          nextLabel: pairLabel(pairIndex + 1),
        }
      : undefined
  const reportId = linkState.status === 'saved' ? linkState.id : null
  const reportDate = fmtDate.format(savedAt ? new Date(savedAt * 1000) : new Date())
  const reportDay = fmtDay.format(savedAt ? new Date(savedAt * 1000) : new Date())
  const replayCount = new Set(cleaned.used.map((e) => e.source)).size
  const best = pairScores[0]
  const bestInsights = useMemo(() => (best ? pairInsights(best.a, best.b, profiles, civName, { profile: weights }, cleaned.ignored) : null), [best, profiles, civNames, weights, cleaned]) // eslint-disable-line react-hooks/exhaustive-deps
  /** O PDF sai com o que está aberto na tela: o par escolhido na matriz (ou o mais parecido) ou a conta analisada sozinha. */
  const printShown = () => {
    if (pairA && pairB) void printReport('#par', `AOM Parse · Smurf Detector · ${pairA.name} × ${pairB.name} (${reportDay})`)
    else if (solo) void printReport('.solo-profile', `AOM Parse · Smurf Detector · ${solo.name} (${reportDay})`)
    else void printReport()
  }

  const formBlock = (
    <div className="smurf-form">

      <WatchList onCompare={compareFromDb} busy={busy} />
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
          <button className="button secondary" onClick={() => {
              cancelRef.current = true
              gate.current?.reply(false)
            }}
          >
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

      {(busy || log.length > 0) && (
        <AnalysisPanel
          busy={busy}
          progress={progress}
          accounts={accounts}
          log={log}
          saveStatus={linkState.status}
          question={
            askData === null ? null : <DataQuestion downloads={askData} partial={entries.length > 0} onReply={(ok) => gate.current?.reply(ok)} />
          }
        />
      )}
      {perProfile === ALL && !busy && !entries.length && (
        <p className="muted small">
          "Todos" lê todas as partidas da conta que tiverem replay (banco, aomstats e World's Edge). Pode levar vários minutos e
          baixar centenas de MB; dá para parar a qualquer momento.
        </p>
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


    </div>
  )

  const resultsBlock = useMemo(() => (
    <>
      {busy && profiles.length === 0 && <ResultsSkeleton />}
      {profiles.length > 0 && !missing.length && !saved && <SavedReportLink state={linkState} />}

      {profiles.length > 0 && (
        <>
          <WeightProfilePicker />
          {best && bestInsights && targets.length >= 2 && (
            <div className="report-summary">
              <button type="button" className="sum-card" onClick={() => pick(best.a.key, best.b.key)}>
                <span className="lbl">Par mais parecido</span>
                <strong>
                  {best.a.name} × {best.b.name} <span className={`score-text ${bestInsights.verdict.cls}`}>{pct(best.score)}</span>
                </strong>
                <span className={`score-text ${bestInsights.verdict.cls}`}>{bestInsights.verdict.short}</span>
              </button>
              <a
                className="sum-card"
                href="#quem-com-quem"
                onClick={(e) => {
                  e.preventDefault()
                  document.getElementById('quem-com-quem')?.scrollIntoView({ behavior: 'smooth' })
                }}
              >
                <span className="lbl">Pares com indícios fortes</span>
                <strong>
                  {pairScores.filter((x) => x.score >= STRONG && Math.min(x.a.replays.length, x.b.replays.length) >= STRONG_MIN_REPLAYS).length} de {pairScores.length}
                </strong>
                <span className="muted">ver a matriz</span>
              </a>
              <div className="sum-card">
                <span className="lbl">Confiança do par mais parecido</span>
                <strong>
                  <ConfidencePill level={bestInsights.confidence.level} />
                </strong>
                <span className="muted">{mainGap(bestInsights.confidence)?.text ?? 'dados suficientes'}</span>
              </div>
            </div>
          )}

          {/* A matriz fica no topo da análise: é o mapa de todas as contas antes do detalhe de um par. */}
          {targets.length >= 2 && (
            <>
              <h2 id="quem-com-quem">Quem se parece com quem</h2>
              <p className="muted">Toque num par para ver o que bateu e o que não bateu.</p>
              <Matrix targets={targets} civName={civName} onPick={pick} selected={shownPair} suspects={suspects} profiles={profiles} />
              <SummaryShare pairScores={pairScores} accounts={targets.length} replays={replayCount} day={reportDay} />
            </>
          )}

          {solo && (
            <section className="card player-profile solo-profile">
              <PrintHeader
                kind="Smurf Detector · análise de uma conta"
                title={solo.name}
                lines={[plural(solo.replays.length, 'replay analisado', 'replays analisados'), `gerado em ${reportDate}`]}
                link={reportId ? reportUrl(reportId) : null}
              />
              <div className="row-between solo-head">
                <h2>Padrão de comportamento de {solo.name}</h2>
                <button type="button" className="button secondary small solo-pdf" disabled={busy} onClick={() => void printReport('.solo-profile', `AOM Parse · Smurf Detector · ${solo.name} (${reportDay})`)}>
                  Baixar PDF
                </button>
              </div>
              {busy && (
                <p className="notice" role="status">
                  Relatório parcial: já dá para ler. As partidas que faltam estão sendo procuradas e entram aqui sozinhas.
                </p>
              )}
              <p className="muted">Só esta conta, sem comparar com ninguém: {plural(solo.replays.length, 'replay analisado', 'replays analisados')}.</p>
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
                profile={similarBase.current ?? solo}
                onCompare={compareFromDb}
                country={countries[solo.key] ?? regions[solo.key]?.country ?? null}
              />
            </section>
          )}

          {pairA && pairB && (
            <PairDetail
              key={`${pairA.key}|${pairB.key}`}
              playersOf={playersOf}
              nav={pairNav}
              a={pairA}
              b={pairB}
              profiles={profiles}
              civName={civName}
              histories={histories}
              countries={countries}
              regions={regions}
              ignored={cleaned.ignored}
              startOf={startOf}
              reportId={reportId}
              date={reportDate}
              day={reportDay}
              names={[namesSide(pairA), namesSide(pairB)]}
              onFetchHistory={busy ? undefined : (ids) => void analyzeProfiles(ids)}
            />
          )}

          <h2>Mais parecidos com cada conta</h2>
          <p className="muted">
            Comparação com todos os jogadores já carregados, inclusive os adversários. A linha "constância" mostra quanto os replays da própria conta se
            parecem entre si: é a referência do que é "mesma pessoa".
          </p>
          <div className="smurf-rankings">
            {(suspects.length ? targets : targets.slice(0, 6)).map((t) => (
              <RankingCard key={t.key} target={t} profiles={profiles} civName={civName} onPick={(b) => pick(t.key, b)} />
            ))}
          </div>

          <h2>Contas analisadas</h2>
          <ProfilesTable
            profiles={hideWeak ? allProfiles : profiles}
            suspects={suspects}
            civName={civName}
            histories={histories}
            flags={flags}
            hidden={hideWeak}
          />
          {weakCount > 0 && (
            <p className="row weak-toggle">
              <button type="button" className="button secondary small" onClick={() => setHideWeak((v) => !v)}>
                {hideWeak ? `Voltar as contas com pouco dado para a base (${weakCount})` : `Tirar da base as contas com pouco dado (${weakCount})`}
              </button>
              <span className="muted small">
                {hideWeak
                  ? 'Essas contas não entram nas notas, nos rankings nem na matriz.'
                  : 'Contas que saíram cedo ou quase não deram ordens puxam as médias e os percentis da base.'}
              </span>
            </p>
          )}
        </>
      )}

    </>
  ), [profiles, allProfiles, flags, hideWeak, weakCount, targetsKey, shownPair?.join('|'), weights, histories, countries, regions, civNames, cleaned, suspects, perProfile, busy, missing.length, saveState, toSave, savedId, accountNames, chosenNames]) // eslint-disable-line react-hooks/exhaustive-deps

  if (saved)
    return (
      <>
        <p className="muted report-meta">
          <a href="#/relatorios">Relatórios salvos</a> · Smurf Detector
        </p>
        <h1 className="report-title">
          {best ? `${best.a.name} × ${best.b.name}${targets.length > 2 ? ` e mais ${plural(targets.length - 2, 'conta')}` : ''}` : smurfReportTitle(saved).replace(/^Smurf Detector · /, '')}
        </h1>
        <div className="report-meta-row muted">
          <span>Salvo em {reportDate}</span>
          <span>{plural(profiles.length, 'jogador', 'jogadores')}, {plural(replayCount, 'replay')}</span>
          {savedId && <span>ID {savedId}</span>}
        </div>
        <div className="row report-actions">
          {savedId && (
            <button
              type="button"
              className="button secondary"
              onClick={() =>
                void navigator.clipboard.writeText(reportUrl(savedId)).then(
                  () => toast('success', 'Link copiado'),
                  () => toast('error', 'Não deu para copiar'),
                )
              }
            >
              Copiar link
            </button>
          )}
          <button type="button" className="button secondary" onClick={printShown}>
            Baixar PDF
          </button>
        </div>
        <p className="muted small saved-caveat">
          <strong>Uma semelhança é um indício, não uma prova.</strong> Use o resultado para investigar, nunca para acusar sozinho.
        </p>
        {resultsBlock}
        <details className="continue-form" open={!!toSave || busy || undefined}>
          <summary>Continuar esta análise (mais contas ou replays)</summary>
          {formBlock}
        </details>
        <WhatIsMeasured />
      </>
    )

  return (
    <>
      <div className="smurf-intro">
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
      </div>
      {formBlock}
      {resultsBlock}
      <WhatIsMeasured />
    </>
  )
}

/**
 * rankAgainst guardado por conta: o mesmo ranking é pedido pela matriz, pelo par e pelos cartões. Vale enquanto a lista de
 * contas e o perfil de pesos forem os mesmos.
 */
const rankings = new WeakMap<ProfileFingerprint, { profiles: ProfileFingerprint[]; weights: string; result: ReturnType<typeof rankAgainst> }>()
function ranking(target: ProfileFingerprint, profiles: ProfileFingerprint[], civName: (id: number) => string, opts: CompareOptions) {
  const weights = `${opts.profile?.id ?? ''}|${opts.behaviorOnly ?? false}`
  const hit = rankings.get(target)
  if (hit && hit.profiles === profiles && hit.weights === weights) return hit.result
  const result = rankAgainst(target, profiles, civName, { ...opts, selfPairs: SELF_PAIRS })
  rankings.set(target, { profiles, weights, result })
  return result
}

/** Pergunta do consumo de dados, dentro do andamento: a análise só continua depois da resposta. */
function DataQuestion({ downloads, partial, onReply }: { downloads: number; partial: boolean; onReply: (ok: boolean) => void }) {
  return (
    <section className="notice warning" role="alertdialog" aria-label="Consumo de dados" ref={showQuestion}>
      <strong>
        Faltam {downloads} replays para baixar, cerca de {(downloads * REPLAY_MB).toLocaleString('pt-BR')} MB.
      </strong>{' '}
      Você parece estar fora do Wi-Fi, então a análise parou aqui até você escolher.
      {partial && ' O relatório abaixo já usa as partidas do nosso banco.'}
      <div className="row notice-actions">
        <button type="button" className="button" onClick={() => onReply(true)}>
          Baixar tudo
        </button>
        <button type="button" className="button secondary" onClick={() => onReply(false)}>
          Usar só o que está no banco
        </button>
      </div>
    </section>
  )
}

/** A análise espera a resposta: traz a pergunta para a tela se ela apareceu fora da vista. */
const showQuestion = (el: HTMLElement | null) => el?.scrollIntoView({ behavior: 'smooth', block: 'center' })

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
  flags,
  hidden = false,
}: {
  profiles: ProfileFingerprint[]
  suspects: string[]
  civName: (id: number) => string
  histories: Record<string, HistoryMatch[]>
  flags?: Map<string, DataFlag>
  /** As contas com pouco dado estão fora da base (a linha fica riscada). */
  hidden?: boolean
}) {
  const [showAll, setShowAll] = useState(false)
  const hasHistory = Object.keys(histories).length > 0
  const sorted = [...profiles].sort(
    (a, b) => Number(suspects.includes(b.key)) - Number(suspects.includes(a.key)) || b.replays.length - a.replays.length,
  )
  const shown = showAll ? sorted : sorted.slice(0, TABLE_MAX)
  return (
    <>
      <div className="table-scroll">
        <table className="players accounts-table">
          <thead>
            <tr>
              <th>Conta</th>
              <th>Replays</th>
              <th>Deuses</th>
              <th>
                <Term help="Ações efetivas por minuto (eAPM), sem contar eventos automáticos.">Ações/min</Term>
              </th>
              <th>
                <Term help="Grupos de controle criados por minuto (Ctrl+número).">Grupos/min</Term>
              </th>
              {hasHistory && (
                <th>
                  <Term help="Parte das partidas de até 6 minutos que a conta perdeu, no histórico do aomstats. Muitas derrotas rápidas com muitas vitórias longas é um padrão comum de smurf.">Derrotas curtas</Term>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => {
              const f = flags?.get(p.key)
              return (
              <tr key={p.key} className={f?.weak ? `weak-row${hidden && !suspects.includes(p.key) ? ' out' : ''}` : undefined}>
                <td>
                  {suspects.includes(p.key) && <span className="badge">suspeita</span>}{' '}
                  {p.profileId ? <a href={`https://aomstats.io/profile/${p.profileId}`}>{p.name}</a> : p.name}
                  {f?.weak && (
                    <span className="data-flag" title={f.weak}>
                      pouco dado
                    </span>
                  )}
                </td>
                <td>{p.replays.length}</td>
                <td>
                  <GodList civs={p.civs} civName={civName} />
                </td>
                <td className={f?.odd === 'eapm' ? 'odd-cell' : undefined}>
                  {Math.round(p.features.eapm)}
                  {f?.odd === 'eapm' && <span className="data-flag odd" title={f.oddText}>fora do comum</span>}
                </td>
                <td className={f?.odd === 'cg' ? 'odd-cell' : undefined}>
                  {p.features.cgAssignPerMin.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                  {f?.odd === 'cg' && <span className="data-flag odd" title={f.oddText}>fora do comum</span>}
                </td>
                {hasHistory && <td>{shortLosses(histories[p.key])}</td>}
              </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {sorted.length > TABLE_MAX && (
        <button type="button" className="linklike" onClick={() => setShowAll((v) => !v)}>
          {showAll ? `Mostrar só as ${TABLE_MAX} primeiras` : `Mostrar todas (${sorted.length})`}
        </button>
      )}
    </>
  )
}

/** Andamento de uma conta pedida na análise por perfil. */
type AccountProgress = {
  id: number
  phase: 'todo' | 'search' | 'ask' | 'read' | 'done' | 'failed'
  /** Partidas que já estavam no nosso banco (prontas, sem baixar nada). */
  db: number
  /** Replays baixados e lidos, de quantos faltavam. */
  done: number
  total: number
  /** O que a busca está fazendo agora. */
  note?: string
}

/** Quanto da conta já foi feito, de 0 a 1 (buscar as partidas conta 5%, ler os replays o resto). */
function accountFraction(a: AccountProgress): number {
  if (a.phase === 'done' || a.phase === 'failed') return 1
  if (a.phase === 'search' || a.phase === 'ask') return 0.05
  if (a.phase === 'read') return 0.05 + 0.95 * (a.total ? Math.min(a.done / a.total, 1) : 0)
  return 0
}

/** % geral da análise: a média das contas, ou os arquivos lidos quando os replays foram enviados. */
function overallPercent(busy: boolean, accounts: AccountProgress[], progress: { done: number; total: number } | null): number {
  if (accounts.length) return Math.round((accounts.reduce((sum, a) => sum + accountFraction(a), 0) / accounts.length) * 100)
  if (!busy) return 100
  return progress?.total ? Math.round((progress.done / progress.total) * 100) : 0
}

type Step = { label: string; state: 'done' | 'now' | 'todo'; note: string | null }

function analysisSteps(busy: boolean, progress: { text: string; done: number; total: number } | null, accounts: AccountProgress[], saveStatus: SaveState['status']): Step[] {
  const save: Step = {
    label: 'Salvar o relatório com link',
    state: busy ? 'todo' : saveStatus === 'saved' ? 'done' : saveStatus === 'saving' ? 'now' : 'todo',
    note: null,
  }
  const mount: Step = { label: 'Montar perfis e comparar as contas', state: busy ? 'todo' : 'done', note: null }
  if (!accounts.length)
    return [{ label: 'Ler replays', state: !busy ? 'done' : progress ? 'now' : 'todo', note: busy && progress?.total ? `${progress.done} de ${progress.total}` : null }, mount, save]
  // O que o banco já tinha aparece separado do que ainda precisa ser baixado.
  const sum = (k: 'db' | 'done' | 'total') => accounts.reduce((n, a) => n + a[k], 0)
  const searching = accounts.filter((a) => a.phase === 'search')
  const waiting = busy && accounts.some((a) => a.phase === 'search' || a.phase === 'todo')
  const reading = busy && accounts.some((a) => a.phase === 'read')
  const asking = busy && accounts.some((a) => a.phase === 'ask')
  const db = sum('db')
  const total = sum('total')
  return [
    { label: 'Procurar partidas', state: waiting ? 'now' : 'done', note: waiting ? (searching.find((a) => a.note)?.note ?? null) : null },
    { label: 'Partidas do nosso banco', state: db || !waiting ? 'done' : 'todo', note: db ? plural(db, 'pronta') : !waiting ? 'nenhuma' : null },
    { label: 'Baixar e ler o que falta', state: reading || asking ? 'now' : waiting ? 'todo' : 'done', note: asking ? 'esperando a sua resposta' : total ? `${sum('done')} de ${total}` : !waiting ? 'nada a baixar' : null },
    mount,
    save,
  ]
}

const PANEL_OPEN_KEY = 'smurf-analysis-open'

/**
 * Andamento da análise, recolhível: o resumo (etapas em círculos, um círculo por conta enchendo e a % geral) fica
 * sempre à vista; aberto, mostra também as etapas por extenso e o registro de cada conta e partida.
 */
function AnalysisPanel({
  busy,
  progress,
  accounts,
  log,
  saveStatus,
  question,
}: {
  busy: boolean
  progress: { text: string; done: number; total: number } | null
  accounts: AccountProgress[]
  log: Status[]
  saveStatus: SaveState['status']
  /** Pergunta que a análise espera ser respondida (consumo de dados). */
  question: ReactNode
}) {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(PANEL_OPEN_KEY) !== '0'
    } catch {
      return true
    }
  })
  const toggle = () =>
    setOpen((o) => {
      try {
        localStorage.setItem(PANEL_OPEN_KEY, o ? '0' : '1')
      } catch {
        /* sem localStorage (modo privado): só não lembra */
      }
      return !o
    })
  const steps = analysisSteps(busy, progress, accounts, saveStatus)
  const pct = overallPercent(busy, accounts, progress)
  const errors = log.filter((s) => s.kind === 'error').length
  const finished = accounts.filter((a) => a.phase === 'done' || a.phase === 'failed').length
  const current = steps.find((st) => st.state === 'now')
  return (
    <section className={`analysis-panel${open ? ' open' : ''}`} role="status" aria-live="polite">
      <button type="button" className="ap-head" aria-expanded={open} onClick={toggle}>
        <span className="ap-chevron" aria-hidden="true">
          ▸
        </span>
        <strong>{question ? 'Esperando a sua resposta' : busy ? 'Analisando' : 'Análise concluída'}</strong>
        <ol className="ap-dots analysis-steps" aria-label="Etapas">
          {steps.map((st) => (
            <li key={st.label} className={`step-${st.state}`} title={st.label}>
              <i aria-hidden="true">{st.state === 'done' ? '✓' : ''}</i>
            </li>
          ))}
        </ol>
        <span className="ap-pct">{pct}%</span>
        {errors > 0 && (
          <span className="ap-errors">
            {errors} aviso{errors === 1 ? '' : 's'}
          </span>
        )}
        <span className="ap-toggle muted small">{open ? 'recolher' : 'detalhes'}</span>
      </button>
      {question}
      <div className="ap-summary">
        {accounts.length > 0 && (
          <div className="ap-accounts">
            <span className="muted small">
              {finished} de {accounts.length} conta{accounts.length === 1 ? '' : 's'}
            </span>
            <ol>
              {accounts.map((a, i) => {
                const f = accountFraction(a)
                const label =
                  a.phase === 'read' ? `${a.db ? `${a.db} do banco, ` : ''}baixando ${a.done} de ${a.total}` : a.phase === 'search' ? 'buscando partidas' : a.phase === 'ask' ? 'esperando a sua resposta' : a.phase === 'done' ? 'pronta' : a.phase === 'failed' ? 'sem replays lidos' : 'na fila'
                return (
                  <li
                    key={a.id}
                    className={`ap-acct ap-${a.phase}`}
                    style={{ '--p': `${f * 100}%` } as CSSProperties}
                    title={`Perfil ${a.id}: ${label}`}
                    aria-label={`Perfil ${a.id}: ${label}`}
                  >
                    <b>{a.phase === 'done' ? '✓' : a.phase === 'failed' ? '×' : a.phase === 'todo' ? i + 1 : `${Math.round(f * 100)}%`}</b>
                  </li>
                )
              })}
            </ol>
          </div>
        )}
        <div className={`progress${busy && !accounts.length && !progress?.total ? ' indeterminate' : ''}`}>
          <i className={busy ? undefined : accounts.length && accounts.every((a) => a.phase === 'failed') ? 'failed' : 'done'} style={busy && !accounts.length && !progress?.total ? undefined : { width: `${pct}%` }} />
        </div>
        {!open && busy && (progress || current) && <p className="ap-now muted small">{progress?.text ?? [current?.label, current?.note].filter(Boolean).join(': ')}</p>}
      </div>
      {open && (
        <div className="ap-body">
          <ol className="analysis-steps ap-list">
            {steps.map((st) => (
              <li key={st.label} className={`step-${st.state}`}>
                <i aria-hidden="true">{st.state === 'done' ? '✓' : ''}</i>
                <span>{st.label}</span>
                {st.note && <small className="muted">{st.note}</small>}
              </li>
            ))}
          </ol>
          {log.length > 0 && (
            <ul className="smurf-log">
              {log.map((s, i) => (
                <li key={i} className={s.kind === 'error' ? 'error' : 'muted'}>
                  {s.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}

/** Espaço do relatório reservado enquanto a análise roda, para a página não pular quando o resultado chega. */
function ResultsSkeleton() {
  return (
    <div className="results-skeleton" aria-hidden="true">
      <div className="sk-row">
        <i />
        <i />
        <i />
      </div>
      <div className="sk-card">
        <b style={{ width: '40%' }} />
        <b style={{ width: '90%' }} />
        <b style={{ width: '75%' }} />
        <b style={{ width: '82%' }} />
      </div>
    </div>
  )
}

export interface DataFlag {
  /** Por que a conta tem pouco dado, ou undefined. */
  weak?: string
  /** Coluna com valor fora do comum. */
  odd?: 'eapm' | 'cg'
  oddText?: string
}

/**
 * Marca contas com pouco dado (menos de 5 minutos somados ou menos de 20 ações por minuto: saíram cedo ou ficaram
 * paradas) e valores fora do comum (mais que o 3º quartil + 3 vezes o intervalo entre quartis, e 3 vezes a mediana).
 */
export function dataFlags(profiles: ProfileFingerprint[]): Map<string, DataFlag> {
  const out = new Map<string, DataFlag>()
  const outlier = (get: (p: ProfileFingerprint) => number) => {
    const v = profiles.map(get).sort((x, y) => x - y)
    if (v.length < 6) return () => false
    const q = (t: number) => v[Math.floor((v.length - 1) * t)]!
    const lim = Math.max(q(0.75) + 3 * (q(0.75) - q(0.25)), 3 * q(0.5))
    return (p: ProfileFingerprint) => get(p) > lim && get(p) > 0
  }
  const oddCg = outlier((p) => p.features.cgAssignPerMin)
  const oddEapm = outlier((p) => p.features.eapm)
  const cgMedian = [...profiles.map((p) => p.features.cgAssignPerMin)].sort((x, y) => x - y)[Math.floor(profiles.length / 2)] ?? 0
  for (const p of profiles) {
    const minutes = p.replays.reduce((t, r) => t + r.minutes, 0)
    const f: DataFlag = {}
    if (minutes < 5) f.weak = `Só ${Math.max(1, Math.round(minutes))} min de jogo somados: pouco para medir hábitos.`
    else if (p.features.eapm < 20) f.weak = `Só ${Math.round(p.features.eapm)} ações por minuto: a conta quase não deu ordens (saiu cedo ou ficou parada).`
    if (oddCg(p))
      Object.assign(f, {
        odd: 'cg',
        oddText: `${p.features.cgAssignPerMin.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} grupos por minuto, contra uma mediana de ${cgMedian.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}. Pode ser um hábito real (refazer grupos sem parar) ou leitura errada do replay.`,
      })
    else if (oddEapm(p)) Object.assign(f, { odd: 'eapm', oddText: 'Ações por minuto muito acima dos outros jogadores carregados.' })
    if (f.weak || f.odd) out.set(p.key, f)
  }
  return out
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

/** Chave da conta de um replay (a mesma de groupByProfile). */
const entryKey = (e: ReplayFingerprint) => (e.profileId != null ? String(e.profileId) : `nome:${e.name}`)

/** Deuses de uma conta, do mais jogado para o menos. */
const godsOf = (p: ProfileFingerprint, civName: (id: number) => string) => [...p.civs].sort((x, y) => y[1] - x[1]).map(([id]) => civName(id))

/** Média da nota entre pessoas diferentes, com ou sem a constância na conta. */
const unrelatedMean = (c: Comparison) => (c.constancy === null ? UNRELATED_MEAN_BASE : UNRELATED_MEAN)

/** Tudo que o relatório diz sobre um par: nota, veredito em frase e confiança. */
function pairInsights(
  a: ProfileFingerprint,
  b: ProfileFingerprint,
  profiles: ProfileFingerprint[],
  civName: (id: number) => string,
  opts: CompareOptions,
  ignored: { entry: ReplayFingerprint; reason: IgnoreReason }[],
) {
  const c = compareProfiles(a, b, civName, opts)
  const ra = ranking(a, profiles, civName, opts)
  const rb = ranking(b, profiles, civName, opts)
  const topA = ra.ranked[0]?.profile.key === b.key
  const topB = rb.ranked[0]?.profile.key === a.key
  const selfRefs = [ra.selfScore, rb.selfScore].filter((x): x is number => x !== null)
  const selfRef = selfRefs.length ? selfRefs.reduce((x, y) => x + y, 0) / selfRefs.length : null
  const base = profiles.length
  // Folga para o 2º colocado de cada lado em que o par é o 1º (a menor das duas).
  const gaps = [topA ? ra : null, topB ? rb : null].filter((r) => r !== null).map((r) => (r.ranked[1] ? r.ranked[0]!.score - r.ranked[1].score : null))
  const gap = gaps.length && gaps.every((g) => g !== null) ? Math.min(...(gaps as number[])) : null
  const verdict = verdictFor({
    score: c.score,
    nameA: a.name,
    nameB: b.name,
    topA,
    topB,
    selfRef,
    base,
    behaviorOnly: opts.behaviorOnly,
    replaysA: a.replays.length,
    replaysB: b.replays.length,
    gap,
    unrelated: unrelatedMean(c),
  })
  const godsA = godsOf(a, civName)
  const godsB = godsOf(b, civName)
  const ign = (p: ProfileFingerprint) => ignored.filter((x) => entryKey(x.entry) === p.key).length
  const confidence = confidenceFor({
    a: { name: a.name, replays: a.replays.length, ignored: ign(a), gods: godsA },
    b: { name: b.name, replays: b.replays.length, ignored: ign(b), gods: godsB },
    base,
    selectionCompared: c.groups.find((g) => g.id === 'selecao')?.similarity != null,
    behaviorOnly: opts.behaviorOnly,
  })
  return { c, verdict, confidence, topA, topB, selfRef, godsA, godsB }
}

/**
 * Ordem da matriz: começa pelo par mais parecido e vai acrescentando quem mais se parece com alguém já colocado, para
 * os grupos de contas parecidas ficarem juntos.
 */
function matrixOrder(targets: ProfileFingerprint[], score: (a: string, b: string) => number): ProfileFingerprint[] {
  if (targets.length < 3) return targets
  const left = new Map(targets.map((t) => [t.key, t]))
  let bestPair: [string, string] = [targets[0]!.key, targets[1]!.key]
  let bestScore = -1
  for (const x of targets)
    for (const y of targets)
      if (x.key < y.key && score(x.key, y.key) > bestScore) {
        bestScore = score(x.key, y.key)
        bestPair = [x.key, y.key]
      }
  const order = bestPair.map((k) => left.get(k)!)
  bestPair.forEach((k) => left.delete(k))
  while (left.size) {
    let next: ProfileFingerprint | null = null
    let s = -1
    for (const cand of left.values()) {
      const m = Math.max(...order.map((o) => score(o.key, cand.key)))
      if (m > s) {
        s = m
        next = cand
      }
    }
    order.push(next!)
    left.delete(next!.key)
  }
  return order
}

/** Com mais contas que isto, a matriz mostra só as primeiras (as mais parecidas entre si) e abre o resto num botão. */
const MATRIX_MAX = 8

function Matrix({
  targets,
  civName,
  onPick,
  selected,
  profiles,
}: {
  targets: ProfileFingerprint[]
  civName: (id: number) => string
  onPick: (a: string, b: string) => void
  selected: [string, string] | null
  suspects: string[]
  profiles: ProfileFingerprint[]
}) {
  const [all, setAll] = useState(false)
  const [hover, setHover] = useState<[string, string] | null>(null)
  const weights = useWeightProfile()
  const scores = useMemo(() => {
    const m = new Map<string, number>()
    for (const x of targets) for (const y of targets) if (x.key < y.key) m.set(`${x.key}|${y.key}`, compareProfiles(x, y, civName, { profile: weights }).score)
    return m
  }, [targets, civName, weights])
  const score = (x: string, y: string) => scores.get(x < y ? `${x}|${y}` : `${y}|${x}`) ?? 0
  /** Quem é o mais parecido de cada conta, entre todos os jogadores carregados. */
  const top = useMemo(() => new Map(targets.map((t) => [t.key, ranking(t, profiles, civName, { profile: weights }).ranked[0]?.profile.key ?? null])), [targets, profiles, civName, weights])
  const order = matrixOrder(targets, score)
  const shown = all || order.length <= MATRIX_MAX ? order : order.slice(0, MATRIX_MAX)
  return (
    <>
      <div className="matrix-legend">
        <span>
          <i className="sw weak" /> abaixo de {pct(MODERATE)}
        </span>
        <span>
          <i className="sw moderate" /> {pct(MODERATE)} a {Math.round(STRONG * 100) - 1}%
        </span>
        <span>
          <i className="sw strong" /> {pct(STRONG)} ou mais
        </span>
        <span>★ um é o mais parecido do outro (a partir de {pct(MODERATE)})</span>
        <span>
          <i className="sw hatch" /> conta com menos de 3 partidas
        </span>
        <span className="muted">ordenada por grupos parecidos</span>
      </div>
      <div className="matrix-wrap">
        <table className="matrix">
          <thead>
            <tr>
              <th />
              {shown.map((t) => (
                <th key={t.key} className={`mx-name${hover?.[1] === t.key ? ' hot' : ''}`} title={t.name}>
                  {profileLabel(t)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => (
              <tr key={a.key}>
                <th className={`mx-name${hover?.[0] === a.key ? ' hot' : ''}`} title={a.name}>
                  {profileLabel(a)}
                </th>
                {shown.map((b) => {
                  if (a.key === b.key) return <td key={b.key} className="diag">·</td>
                  const s = score(a.key, b.key)
                  // A estrela só vale como indício a partir dos indícios moderados: abaixo disso é nota de pessoas diferentes.
                  const few = a.replays.length < STRONG_MIN_REPLAYS || b.replays.length < STRONG_MIN_REPLAYS
                  // Com menos de 3 partidas numa das contas, nem estrela nem cor de "fortes" (auditoria de 20/12/2026).
                  const mutual = !few && s >= MODERATE && top.get(a.key) === b.key && top.get(b.key) === a.key
                  const cls = few && scoreClass(s) === 'strong' ? 'moderate' : scoreClass(s)
                  const cross = hover && (hover[0] === a.key || hover[1] === b.key)
                  const isSel = selected && ((selected[0] === a.key && selected[1] === b.key) || (selected[0] === b.key && selected[1] === a.key))
                  return (
                    <td key={b.key} className={cross ? 'cross' : undefined}>
                      <button
                        className={`cell ${cls}${isSel ? ' selected' : ''}${few ? ' few' : ''}`}
                        onClick={() => onPick(a.key, b.key)}
                        onMouseEnter={() => setHover([a.key, b.key])}
                        onMouseLeave={() => setHover(null)}
                        onFocus={() => setHover([a.key, b.key])}
                        onBlur={() => setHover(null)}
                        title={`${a.name} (${plural(a.replays.length, 'partida')}) × ${b.name} (${plural(b.replays.length, 'partida')}): ${pct(s)}${mutual ? ' · um é o mais parecido do outro' : ''}${few ? ' · pouca partida, nota menos firme' : ''}`}
                      >
                        {pct(s)}
                        {mutual && ' ★'}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {order.length > MATRIX_MAX && (
        <button type="button" className="linklike" onClick={() => setAll((v) => !v)}>
          {all ? `Mostrar só as ${MATRIX_MAX} mais parecidas entre si` : `Ver todas as ${order.length} contas`}
        </button>
      )}
    </>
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
  const weights = useWeightProfile()
  const { ranked, selfScore } = ranking(target, profiles, civName, { profile: weights })
  const rows: { key: string; label: string; score: number; self?: boolean }[] = ranked
    .slice(0, 5)
    .map((r) => ({ key: r.profile.key, label: `${r.profile.name} (${r.profile.replays.length})`, score: r.score }))
  if (selfScore !== null) rows.push({ key: target.key, label: 'constância', score: selfScore, self: true })
  rows.sort((x, y) => y.score - x.score)
  // A conta varia mais consigo mesma do que se parece com outros: a referência "mesma pessoa" não serve para ela.
  const lowSelf = selfScore !== null && (selfScore < 0.5 || ranked.filter((r) => r.score > selfScore).length >= 3)
  return (
    <article className="card">
      <h3>
        {target.name} <span className="muted">· {plural(target.replays.length, 'replay')}</span>
      </h3>
      {rows.length === 0 && <p className="muted">Ainda não há outros jogadores para comparar.</p>}
      <ul className="bars">
        {rows.map((r) => (
          <li key={r.key + (r.self ? '-self' : '')}>
            {r.self ? (
              <span className="bar-label muted">
                <Term help="Quanto os replays desta conta se parecem entre si: a referência do que é &quot;mesma pessoa&quot;.">{r.label}</Term>
              </span>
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
      {lowSelf && (
        <p className="radar-few small">
          ⚠ Constância baixa: os replays de {target.name} variam muito entre si
          {target.civs.size > 2 ? ` (${plural(target.civs.size, 'deus diferente', 'deuses diferentes')})` : ''}, então esta linha não serve de referência de "mesma pessoa" para esta
          conta.
        </p>
      )}
    </article>
  )
}

/** Conexão e configuração gravadas no replay, com país e região quando se sabe. Fora da nota. */
function setupRows(a: ProfileFingerprint, b: ProfileFingerprint, countries: Record<string, string>, regions: Record<string, RegionInfo | null>) {
  const rows = compareSetup(a, b)
  const ra = regions[a.key]
  const rb = regions[b.key]
  const ca = countries[a.key] ?? ra?.country?.toUpperCase()
  const cb = countries[b.key] ?? rb?.country?.toUpperCase()
  if (ra !== undefined || rb !== undefined) rows.splice(1, 0, regionRow(ra, rb))
  if (ca || cb) rows.unshift({ label: 'País do perfil', a: ca ?? '—', b: cb ?? '—', match: ca && cb ? ca === cb : null })
  return rows
}

/** Indícios do histórico do aomstats, ou null se faltar o histórico de uma das contas. */
function historyResult(a: ProfileFingerprint, b: ProfileFingerprint, histories: Record<string, HistoryMatch[]>) {
  const ha = histories[a.key]
  const hb = histories[b.key]
  if (!ha || !hb || a.profileId == null || b.profileId == null) return null
  const r = comparePairHistory({ profileId: a.profileId, matches: ha, signals: accountSignals(ha) }, { profileId: b.profileId, matches: hb, signals: accountSignals(hb) })
  return { r, na: ha.length, nb: hb.length }
}

export function PairDetail(props: PairDetailProps) {
  const { a: a0, b: b0, profiles: p0, civName, startOf, playersOf, nav } = props
  const [filter, setFilter] = useState<PairFilter>(NO_FILTER)
  const filtered = useMemo(() => {
    if (!filterActive(filter)) return { a: a0, b: b0, profiles: p0 }
    const test = filterTest(filter, civName, startOf, playersOf)
    const a = filterProfile(a0, test)
    const b = filterProfile(b0, test)
    const profiles = a && b ? p0.map((p) => (p.key === a.key ? a : p.key === b.key ? b : p)) : p0
    return { a, b, profiles }
  }, [a0, b0, p0, filter]) // eslint-disable-line react-hooks/exhaustive-deps
  const all = [...a0.replays, ...b0.replays]
  const hasDates = !!startOf && all.some((r) => startOf(r) != null)
  const hasModes = !!playersOf && new Set(all.map((r) => playersOf(r))).size > 1
  // Setas do teclado passam para o par anterior ou o próximo (fora de campos de texto).
  useEffect(() => {
    if (!nav) return
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      if (e.key === 'ArrowLeft' && nav.prev) nav.prev()
      else if (e.key === 'ArrowRight' && nav.next) nav.next()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [nav])
  return (
    <section className="card pair" id="par">
      <PrintHeader
        kind="Smurf Detector · comparação de duas contas"
        title={
          <>
            <Who side={0}>{a0.name}</Who> × <Who side={1}>{b0.name}</Who>
          </>
        }
        lines={[
          filterActive(filter)
            ? `${plural((filtered.a?.replays.length ?? 0) + (filtered.b?.replays.length ?? 0), 'partida')} de ${a0.replays.length + b0.replays.length} (${filterText(filter)})`
            : `${plural(a0.replays.length + b0.replays.length, 'partida')} (${a0.replays.length} + ${b0.replays.length})`,
          nav && `par ${nav.index + 1} de ${nav.total} pela nota`,
          `gerado em ${props.date ?? fmtDate.format(new Date())}`,
        ]}
        link={props.reportId ? reportUrl(props.reportId) : null}
      />
      <div className="pair-head">
        {nav && (
          <button type="button" className="button secondary small pair-step" disabled={!nav.prev} onClick={nav.prev} title={nav.prevLabel ? `Anterior: ${nav.prevLabel}` : undefined}>
            ‹ anterior
          </button>
        )}
        <div className="pair-title">
          <h2>
            <Who side={0}>{a0.name}</Who> × <Who side={1}>{b0.name}</Who>
          </h2>
          {nav && (
            <small className="muted">
              par {nav.index + 1} de {nav.total}, ordenado pela nota{nav.nextLabel ? ` · próximo: ${nav.nextLabel}` : ''}
            </small>
          )}
        </div>
        {nav && (
          <button type="button" className="button secondary small pair-step" disabled={!nav.next} onClick={nav.next} title={nav.nextLabel ? `Próximo: ${nav.nextLabel}` : undefined}>
            próximo ›
          </button>
        )}
      </div>
      {props.names && <NamesPanel sides={props.names} />}
      <PairFilters
        a={a0}
        b={b0}
        filter={filter}
        onChange={setFilter}
        civName={civName}
        hasDates={hasDates}
        hasModes={hasModes}
        shown={[filtered.a?.replays.length ?? 0, filtered.b?.replays.length ?? 0]}
        total={[a0.replays.length, b0.replays.length]}
      />
      {filtered.a && filtered.b ? (
        <PairBody {...props} a={filtered.a} b={filtered.b} profiles={filtered.profiles} />
      ) : (
        <p className="error">
          {[!filtered.a && a0.name, !filtered.b && b0.name].filter(Boolean).join(' e ')} não tem partidas com esse filtro. Escolha outro ou limpe os filtros.
        </p>
      )}
    </section>
  )
}

interface PairDetailProps {
  a: ProfileFingerprint
  b: ProfileFingerprint
  profiles: ProfileFingerprint[]
  civName: (id: number) => string
  histories: Record<string, HistoryMatch[]>
  countries: Record<string, string>
  regions: Record<string, RegionInfo | null>
  /** Só padrões de comportamento: sem deuses, conexão, região e histórico de partidas. */
  behaviorOnly?: boolean
  /** Replays que ficaram de fora (repetidos ou curtos demais). */
  ignored?: { entry: ReplayFingerprint; reason: IgnoreReason }[]
  /** Data (unix) de um replay, quando se sabe. */
  startOf?: (r: ReplayFingerprint & { source?: string }) => number | null
  /** Id do relatório salvo, para o link nas imagens. */
  reportId?: string | null
  /** Data e hora do relatório (salvo ou agora), e só o dia. */
  date?: string
  day?: string
  /** Busca o histórico das duas contas pelo número do perfil. */
  onFetchHistory?: (ids: number[]) => void
  /** Jogadores na partida de um replay (2 = 1v1), para o filtro de modo. */
  playersOf?: (r: ReplayFingerprint) => number | null
  /** Todos os nomes de cada conta, com a escolha do nome mostrado. */
  names?: [NamesSide, NamesSide]
  /** Posição do par na lista ordenada pela nota, com anterior e próximo. */
  nav?: { index: number; total: number; prev?: () => void; next?: () => void; prevLabel?: string; nextLabel?: string }
}

/** Faixa provável da nota, calculada fora da tela: undefined enquanto não chega, null sem partidas para tirar. */
function useScoreRange(a: ProfileFingerprint, b: ProfileFingerprint, weights: string | undefined, behaviorOnly: boolean, score: number): ScoreRange | undefined {
  const [state, setState] = useState<{ a: ProfileFingerprint; b: ProfileFingerprint; weights?: string; score: number; range: ScoreRange } | null>(null)
  useEffect(() => {
    let alive = true
    track(
      scoreRangeAsync(a, b, { behaviorOnly, weights }, score).then(
        (range) => alive && setState({ a, b, weights, score, range }),
        () => alive && setState({ a, b, weights, score, range: null }),
      ),
    )
    return () => {
      alive = false
    }
  }, [a, b, weights, behaviorOnly, score])
  if (a.replays.length < 2 && b.replays.length < 2) return null
  return state && state.a === a && state.b === b && state.weights === weights && state.score === score ? state.range : undefined
}

function PairBody({
  a,
  b,
  profiles,
  civName,
  histories,
  countries,
  regions,
  behaviorOnly = false,
  ignored = [],
  startOf,
  reportId = null,
  date,
  day,
  onFetchHistory,
  nav,
  names,
}: PairDetailProps) {
  const weights = useWeightProfile()
  const opts: CompareOptions = { behaviorOnly, profile: weights }
  const ins = useMemo(() => pairInsights(a, b, profiles, civName, opts, ignored), [a, b, profiles, civName, weights, behaviorOnly, ignored]) // eslint-disable-line react-hooks/exhaustive-deps
  const { c, verdict, confidence } = ins
  const setup = behaviorOnly ? [] : setupRows(a, b, countries, regions)
  const hist = behaviorOnly ? null : historyResult(a, b, histories)
  const evidence = evidenceFor({
    nameA: a.name,
    nameB: b.name,
    a: a.features,
    b: b.features,
    groups: c.groups,
    topA: ins.topA,
    topB: ins.topB,
    base: profiles.length,
    behaviorOnly,
    setup,
    gods: { a: ins.godsA, b: ins.godsB },
    history: hist ? { overlapping: hist.r.overlapping.length, together: hist.r.together.length, hourSimilarity: hist.r.hourSimilarity } : null,
  })
  const common = ins.godsA.filter((g) => ins.godsB.includes(g))
  const emptyNote = (id: string) => (id === 'deuses' && !common.length ? 'nenhum deus em comum' : null)
  const now = new Date()
  const when = date ?? fmtDate.format(now)
  const today = day ?? fmtDay.format(now)
  const link = reportId ? reportUrl(reportId) : null
  const summary = summaryText({ a: a.name, b: b.name, score: c.score, verdict, confidence, evidence, link, date: today })
  const range = useScoreRange(a, b, weights?.id, behaviorOnly, c.score)
  const stage = useStages(5)
  const sections = [
    { id: 'veredito', label: 'Veredito' },
    { id: 'a-favor-e-contra', label: 'A favor e contra' },
    { id: 'nota', label: 'Nota' },
    { id: 'habitos', label: 'Hábitos' },
    { id: 'teclas', label: 'Teclas' },
    { id: 'ritmo', label: 'Ritmo' },
    { id: 'abertura', label: 'Abertura e eras' },
    ...(behaviorOnly ? [] : [{ id: 'conexao', label: 'Conexão' }]),
    { id: 'partidas', label: 'Partidas' },
    { id: 'metodo', label: 'Método' },
  ]
  const ids = [a.profileId, b.profileId].filter((x): x is number => x != null)
  const setupSame = setup.filter((r) => r.match === true).length
  const setupKnown = setup.filter((r) => r.match !== null).length
  return (
    <>
      <SectionNav
        sections={sections}
        verdict={{ score: c.score, cls: verdict.cls, short: verdict.short, confidence: confidence.level, nameA: a.name, nameB: b.name, replays: [a.replays.length, b.replays.length] }}
      />
      <PairVerdict score={c.score} verdict={verdict} selfRef={ins.selfRef} range={range} chance={c.chance} unrelated={unrelatedMean(c)} />
      {!a.features.cgAssignKeys && !b.features.cgAssignKeys && (
        <p className="notice warning">
          <strong>Confiança menor:</strong> nenhuma das duas contas usa Ctrl+N. Isso é comum (mais de um terço das contas do banco) e não liga as
          duas; os grupos de controle, o sinal mais forte, ficam de fora, e a nota se apoia no ritmo, nos cliques e na abertura.
          {weights?.id === 'teclado' ? ' O perfil Teclado se apoia nos grupos de controle, então aqui ele diz ainda menos: prefira Padrão ou Mãos.' : ''}
        </p>
      )}
      <PairKpis
        score={c.score}
        cls={verdict.cls}
        selfRef={ins.selfRef}
        rank={nav ? { index: nav.index, total: nav.total } : null}
        mutual={ins.topA && ins.topB}
        range={range}
        behaviorOnly={behaviorOnly}
      />
      <ConfidenceCard
        confidence={confidence}
        bars={{
          a: { name: a.name, replays: a.replays.length },
          b: { name: b.name, replays: b.replays.length },
          commonGods: common.length,
          base: behaviorOnly ? null : profiles.length,
          selection: c.groups.find((g) => g.id === 'selecao')?.similarity != null,
        }}
      />
      <EvidenceColumns evidence={evidence} nameA={a.name} nameB={b.name} />
      <ContributionChart rows={contributions(c.groups)} groups={c.groups} score={c.score} split={c.parts ? undefined : { full: c.fullScore, early: c.earlyScore, share: weights?.earlyShare }} profileLabel={weights?.label} parts={c.parts} base={c.constancy === null ? undefined : c.baseScore} nameA={a.name} nameB={b.name} emptyNote={emptyNote} />
      {stage >= 1 && (
        <>
          <HabitCompare a={a} b={b} profiles={profiles} civName={civName} />
          {!behaviorOnly && <RareHabits a={a} b={b} profiles={profiles} />}
          <div id="teclas">
            <PairKeys a={a} b={b} civName={civName} />
          </div>
        </>
      )}
      {stage >= 2 && (
        <>
          <EapmStrip a={a} b={b} ignored={ignored} />
          <ApmPhases a={a} b={b} />
          <ApmCurve a={a} b={b} />
        </>
      )}
      {stage >= 3 && (
        <>
          <Intervals a={a} b={b} />
          {common.length > 0 && <GodEapmChart a={a} b={b} civName={civName} />}
          <OpeningRoutine a={a} b={b} />
        </>
      )}
      {stage >= 4 && (
        <>
          <EraTimeline a={a} b={b} civName={civName} />
          <Bigrams a={a} b={b} />
          <MicroDetails a={a} b={b} />
        </>
      )}
      {stage >= 5 && (
        <>
          {!behaviorOnly && (
            <Fold id="conexao" title="Conexão e configuração" summary={setupKnown ? `${setupSame} de ${setupKnown} itens iguais · não entra na nota` : 'não entra na nota'}>
              <SetupEvidence a={a} b={b} rows={setup} />
            </Fold>
          )}
          {!behaviorOnly && (
            <Fold
              id="historico"
              title="Histórico de partidas"
              summary={
                hist
                  ? `${hist.r.overlapping.length ? `${plural(hist.r.overlapping.length, 'partida')} ao mesmo tempo` : 'nenhuma partida ao mesmo tempo'} · não entra na nota`
                  : 'falta o histórico das duas contas: abra para buscar'
              }
            >
              <HistoryEvidence a={a} b={b} hist={hist} onFetch={onFetchHistory && ids.length === 2 ? () => onFetchHistory(ids) : undefined} />
            </Fold>
          )}
          <ReplaysUsed a={a} b={b} ignored={ignored} civName={civName} start={startOf} />
          <MethodFooter replays={[a.replays.length, b.replays.length]} base={profiles.length} date={when} summary={summary} pdfTitle={`AOM Parse · Smurf Detector · ${a.name} × ${b.name} (${today})`} />
          <div id="compartilhar">
          <PairShare
            a={a}
            b={b}
            score={c.score}
            verdict={verdict}
            confidence={confidence.level}
            reasons={evidence.pro}
            groups={c.groups}
            profiles={profiles}
            countries={countries}
            civName={civName}
            behaviorOnly={behaviorOnly}
            link={link}
            day={today}
            noCommonGods={!common.length}
            names={names}
          />
          </div>
        </>
      )}
    </>
  )
}

/**
 * Imagens para redes sociais do par aberto, em sequência: 1) veredito, confiança e motivos, 2) hábitos lado a lado,
 * 3) teclas de grupo, nota por hábito e conexão, 4) eAPM por deus. Só desenha o que a página já calculou.
 */
function PairShare({
  a,
  b,
  score,
  verdict,
  confidence,
  reasons,
  groups,
  profiles,
  countries,
  civName,
  behaviorOnly = false,
  link,
  day,
  noCommonGods,
  names,
}: {
  a: ProfileFingerprint
  b: ProfileFingerprint
  civName: (id: number) => string
  score: number
  verdict: ReturnType<typeof verdictFor>
  confidence: string
  reasons: string[]
  groups: GroupResult[]
  profiles: ProfileFingerprint[]
  countries: Record<string, string>
  behaviorOnly?: boolean
  link: string | null
  day: string
  noCommonGods: boolean
  names?: [NamesSide, NamesSide]
}) {
  const habits = habitRows(a, b, profiles)
  const setup = behaviorOnly ? [] : compareSetup(a, b)
  const ca = countries[a.key]
  const cb = countries[b.key]
  if (!behaviorOnly && (ca || cb)) setup.unshift({ label: 'País do perfil', a: ca ?? '—', b: cb ?? '—', match: ca && cb ? ca === cb : null })
  const godEapm = godEapmData(a, b, civName).slice(0, 8)
  // Nas imagens, só os hábitos comparados, com rótulos curtos; "deuses" sem nada em comum fica de fora.
  const shownGroups = [...groups]
    .filter((g) => g.similarity != null && !(g.id === 'deuses' && noCommonGods))
    .sort((x, y) => (y.similarity ?? 0) - (x.similarity ?? 0))
  // Só vira imagem quando alguma das contas já trocou de nome.
  const nameLists = names?.some((s) => s.list.names.length > 1)
    ? names.map((s) => s.list.names.map((n) => ({ name: n.name, use: nameUse(n), current: n.name === s.list.current })))
    : null
  const key = JSON.stringify([a.name, b.name, nameLists, a.key, b.key, a.replays.length, b.replays.length, score, verdict, confidence, reasons, shownGroups.map((g) => [g.id, g.similarity]), habits, setup, godEapm, link, day])
  const load = useMemo<() => Promise<ReportPage[]>>(
    () => {
      const data: SmurfPairData = {
        a: a.name,
        b: b.name,
        replaysA: a.replays.length,
        replaysB: b.replays.length,
        score,
        title: verdict.title,
        strength: verdict.cls,
        notes: verdict.reason ? [verdict.reason] : [],
        groups: shownGroups.map((g) => ({ label: SHORT_LABEL[g.id] ?? g.label, similarity: g.similarity })),
        confidence,
        reasons: reasons.slice(0, 3),
        link,
        date: day,
      }
      const extras: SmurfPairExtras = {
        moderate: MODERATE,
        strong: STRONG,
        habits: habits.map((h) => ({ label: h.label, a: h.a, b: h.b, max: h.max, unit: h.unit, far: h.far })),
        keys: { a: a.features.cgAssignKeys, b: b.features.cgAssignKeys },
        levels: shownGroups.map((g) => ({ label: SHORT_LABEL[g.id] ?? g.label, similarity: g.similarity, level: LEVEL_LABEL[g.level] })),
        setup: setup.map((r) => ({ ...r, label: r.label.replace(/\s*\(.*\)$/, '') })),
        godEapm: noCommonGods ? [] : godEapm,
        names: nameLists ? { a: nameLists[0]!, b: nameLists[1]! } : undefined,
      }
      const withGods = !noCommonGods && godEapm.length > 0
      const n = 3 + Number(withGods) + Number(!!nameLists)
      // O desenho dos cartões (e o QR code) só é baixado quando a pessoa abre as imagens.
      return () =>
        Promise.all([import('../share/smurfReport'), import('../share/smurfPairPages')]).then(([r, p]): ReportPage[] => {
      const draw1: ReportDrawer = (ctx, f, assets) => r.drawSmurfPair(ctx, f, data, assets, `1/${n}`)
      const draw2: ReportDrawer = (ctx, f, assets) => p.drawSmurfSignature(ctx, f, data, extras, assets, `2/${n}`)
      const draw3: ReportDrawer = (ctx, f, assets) => p.drawSmurfDetails(ctx, f, data, extras, assets, `3/${n}`)
      const draw4: ReportDrawer = (ctx, f, assets) => p.drawSmurfGodEapm(ctx, f, data, extras, assets, `4/${n}`)
      const drawNames: ReportDrawer = (ctx, f, assets) => p.drawSmurfNames(ctx, f, data, extras, assets, `${n}/${n}`)
      return [
        { label: 'veredito e confiança', draw: draw1 },
        { label: 'hábitos lado a lado', draw: draw2 },
        { label: behaviorOnly ? 'teclas e hábitos' : 'teclas, hábitos e conexão', draw: draw3 },
        ...(withGods ? [{ label: 'eAPM por deus', draw: draw4 }] : []),
        ...(nameLists ? [{ label: 'nomes das contas', draw: drawNames }] : []),
      ]
        })
    },
    [key, behaviorOnly], // eslint-disable-line react-hooks/exhaustive-deps
  )
  return <ShareReport load={load} fileName={`smurf-${a.name}-x-${b.name}`} />
}

/** Imagens para redes sociais com os pares mais parecidos entre as contas analisadas. */
function SummaryShare({
  pairScores,
  accounts,
  replays,
  day,
}: {
  pairScores: { a: ProfileFingerprint; b: ProfileFingerprint; score: number }[]
  accounts: number
  replays: number
  day: string
}) {
  const pairs: SmurfSummaryData['pairs'] = pairScores.map((p) => ({ a: p.a.name, b: p.b.name, score: p.score, strength: scoreClass(p.score) }))
  const key = JSON.stringify([replays, accounts, pairs, day])
  const data = useMemo<SmurfSummaryData>(() => ({ accounts, replays, pairs, date: day }), [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const load = useCallback(
    () => import('../share/smurfReport').then((r) => [{ label: '', draw: ((ctx, f, assets) => r.drawSmurfSummary(ctx, f, data, assets)) as ReportDrawer }]),
    [data],
  )
  return <ShareReport load={load} fileName="smurf-resumo" label="Gerar imagens do resumo para compartilhar" />
}

/** Conexão e configuração gravadas no replay (e país, se o aomstats mandar). Fora da nota. */
function SetupEvidence({ a, b, rows }: { a: ProfileFingerprint; b: ProfileFingerprint; rows: ReturnType<typeof setupRows> }) {
  return (
    <div className="history setup-evidence">
      <p className="muted">
        Do cabeçalho do replay; não entra na nota. Não existe ping, IP nem hardware no replay. O servidor é escolhido para todos da partida, então só pesa em muitas partidas.
        A região estimada cruza o servidor de cada partida com o país dos outros jogadores (veja{' '}
        <a href="https://github.com/forkxx/aom-parse/blob/main/docs/regiao-pelo-servidor.md">como funciona</a>). O idioma só aparece nos replays que a própria conta gravou.
      </p>
      <div className="table-scroll">
        <table className="players compact setup-table">
          <thead>
            <tr>
              <th />
              <th>
                <Who side={0}>{a.name}</Who>
              </th>
              <th>
                <Who side={1}>{b.name}</Who>
              </th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <td data-label="">{r.label}</td>
                <td data-label={a.name}>{r.a}</td>
                <td data-label={b.name}>{r.b}</td>
                <td className={r.match === false ? 'diff' : r.match ? 'same' : 'muted'}>{r.match === null ? '—' : r.match ? '= igual' : '≠ diferente'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const fmtDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
const fmtDay = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' })

/** Indícios do histórico do aomstats: não entram na nota, porque vêm de outra fonte e têm outro peso. */
function HistoryEvidence({
  a,
  b,
  hist,
  onFetch,
}: {
  a: ProfileFingerprint
  b: ProfileFingerprint
  hist: ReturnType<typeof historyResult>
  onFetch?: () => void
}) {
  if (!hist) {
    return (
      <div className="history">
        <p className="row">
          <span className="nodata">Precisa do histórico das duas contas</span>
          {onFetch && (
            <button type="button" className="button secondary small-button" onClick={onFetch}>
              Buscar histórico de {a.name} e {b.name}
            </button>
          )}
        </p>
        <p className="muted small">
          Com o histórico do aomstats dá para ver partidas jogadas ao mesmo tempo (contra serem a mesma pessoa) e os horários em que cada conta joga.
          {!onFetch && ' Busque as duas contas pelo link do perfil.'}
        </p>
      </div>
    )
  }
  const { r, na, nb } = hist
  return (
    <div className="history">
      <p className="muted">Estes indícios não entram na nota acima; servem para confirmar ou descartar.</p>
      <ul>
        <li>
          {r.overlapping.length > 0 ? (
            <>
              <strong className="error">{plural(r.overlapping.length, 'partida', 'partidas')} ao mesmo tempo.</strong> Exemplo:{' '}
              {fmtDate.format(new Date(r.overlapping[0]![0].start * 1000))}. Uma pessoa não joga duas partidas de uma vez, então isso pesa contra serem a mesma pessoa (a não
              ser que a conta seja compartilhada).
            </>
          ) : (
            <>
              Nenhuma partida simultânea entre as {na} e {nb} partidas listadas. É o esperado se forem a mesma pessoa, mas acontece também por acaso.
            </>
          )}
        </li>
        {r.together.length > 0 && (
          <li>
            As duas contas estiveram na mesma partida {plural(r.together.length, 'vez', 'vezes')}. Smurfs às vezes jogam contra a própria conta para manipular o rating;
            também pode ser só coincidência de fila.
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
        conta. Dois perfis são comparados grupo a grupo; cada grupo vira uma nota de 0% a 100%, e a média ponderada
        delas é a soma dos hábitos.
      </p>
      <p>
        No perfil Padrão entra ainda a <strong>constância</strong>: em vez de só perguntar "são parecidos?", ela pergunta "são parecidos no que cada
        conta repete em todas as partidas e que muda de pessoa para pessoa?". Um hábito que todo mundo tem, ou que a própria conta muda de um dia para
        o outro, quase não conta. O site aprendeu isso com as partidas guardadas no banco. Os outros perfis ficam só com a soma dos hábitos.
      </p>
      <ul>
        {GROUP_SPECS.map((g) => (
          <li key={g.id}>
            <strong>{g.label}</strong> <LevelTag level={g.level} /> (peso{' '}
            {g.weight}): {g.description}
          </li>
        ))}
        <li>
          <strong>Deuses escolhidos</strong> <LevelTag level="cabeçalho" /> (peso 1): deuses
          maiores jogados. Muitos jogadores usam os deuses do momento, então pesa pouco.
        </li>
      </ul>
      <h3>Como ler o resultado</h3>
      <p>
        Em 24/12/2026 comparamos 1.252 contas do banco, todas com todas (784 mil pares). Duas pessoas diferentes
        ficam em média com {pct(UNRELATED_MEAN)}, e 95% dos pares abaixo de 46%. Dos pares com {pct(STRONG)} ou mais, cerca
        de 9 em cada 10 são da mesma pessoa: por isso o site fala em "indícios fortes" a partir daí, quando o par também é o
        mais parecido um do outro. Entre {pct(MODERATE)} e {pct(STRONG)} ("indícios moderados") a nota já é rara, 1 par em
        cada 2.000, mas quase todos ainda são de pessoas diferentes: só vale com outro motivo para desconfiar. Entre 50% e{' '}
        {pct(MODERATE)} é "inconclusivo". Contas confirmadas da mesma pessoa ficaram entre 73% e 92%, mas, somando as que só
        o nome liga, 1 em cada 5 pares ficou abaixo de {pct(MODERATE)}: nota baixa não prova que são pessoas diferentes. Com poucas partidas a nota oscila; "indícios fortes" exige pelo
        menos {STRONG_MIN_REPLAYS} partidas em cada conta. Use 12 ou mais replays por conta
        quando puder. A soma dos hábitos junta a partida inteira com os primeiros 10 minutos (30%), a parte mais pessoal da partida, e
        as passagens de era e as filas são comparadas entre partidas do mesmo modo (1x1 ou equipe) quando as duas contas
        têm. Um smurf de verdade pode ficar só em "indícios moderados": a nota é um
        indício, não uma prova.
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
