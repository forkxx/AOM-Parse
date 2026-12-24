import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react'
import { Home } from './pages/Home'
const Analyze = lazy(() => import('./pages/Analyze').then((m) => ({ default: m.Analyze })))
const Profile = lazy(() => Promise.all([import('./pages/Profile'), loadConstancyModel()]).then(([m]) => ({ default: m.Profile })))
const Docs = lazy(() => import('./pages/Docs').then((m) => ({ default: m.Docs })))
const SmurfDetector = lazy(() => Promise.all([import('./pages/SmurfDetector'), loadConstancyModel()]).then(([m]) => ({ default: m.SmurfDetector })))
const Reports = lazy(() => import('./pages/Reports').then((m) => ({ default: m.Reports })))
const ReportView = lazy(() => import('./pages/Reports').then((m) => ({ default: m.ReportView })))
const Collections = lazy(() => import('./pages/Collections').then((m) => ({ default: m.Collections })))
import { loadConstancyModel } from './constancyModel'
import { InstallButton } from './InstallButton'
import { PageBoundary } from './PageBoundary'
import { ToastProvider } from './ui/Toast'
import { DbFullNotice } from './DbFullNotice'
import { IconDatabase, IconEye, IconHome, IconUpload, IconUser } from './ui/icons'

// Cada página (e o parser, os gráficos e os geradores de imagem que ela usa) só é baixada quando é aberta.
// Roteamento por hash: funciona em qualquer hospedagem estática sem configurar fallback.
const routes = {
  '': { label: 'Início', Page: Home },
  analisar: { label: 'Analisar', Page: Analyze },
  perfil: { label: 'Perfil', Page: Profile },
  'smurf-detector': { label: 'Smurf Detector', Page: SmurfDetector },
  relatorios: { label: 'Relatórios', Page: Reports },
  coletas: { label: 'Coletas', Page: Collections },
  docs: { label: 'Documentação', Page: Docs },
} as const

type Route = keyof typeof routes

/** Abas do cabeçalho (sugestão 3) e da barra inferior no celular (sugestão 17). */
const TABS: { route: Route; Icon: ComponentType }[] = [
  { route: 'analisar', Icon: IconUpload },
  { route: 'perfil', Icon: IconUser },
  { route: 'smurf-detector', Icon: IconEye },
  { route: 'coletas', Icon: IconDatabase },
]
const MOBILE_TABS: { route: Route; Icon: ComponentType; short: string }[] = [
  { route: '', Icon: IconHome, short: 'Início' },
  { route: 'analisar', Icon: IconUpload, short: 'Analisar' },
  { route: 'perfil', Icon: IconUser, short: 'Perfil' },
  { route: 'smurf-detector', Icon: IconEye, short: 'Smurf' },
  { route: 'coletas', Icon: IconDatabase, short: 'Coletas' },
]

const REPO = 'https://github.com/forkxx/aom-parse'

const hashPath = () => window.location.hash.replace(/^#\/?/, '')

function currentRoute(): Route {
  const hash = hashPath().split('?')[0]!
  if (/^relatorio\//.test(hash)) return 'relatorios'
  return hash in routes ? (hash as Route) : ''
}

/** Id do relatório em #/relatorio/<id>, ou null. */
const currentReport = () => hashPath().match(/^relatorio\/([a-z0-9]{12})$/)?.[1] ?? null

export function App() {
  const [route, setRoute] = useState<Route>(currentRoute)
  const [reportId, setReportId] = useState(currentReport)

  useEffect(() => {
    const onChange = () => {
      setRoute(currentRoute())
      setReportId(currentReport())
      window.scrollTo({ top: 0 })
    }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  // relatorio.html é só para os relatórios: as outras abas abrem na página normal do site.
  useEffect(() => {
    if (!reportId && /\/relatorio\.html$/.test(location.pathname)) location.replace(`${import.meta.env.BASE_URL}${location.hash}`)
    else document.title = reportId ? 'Relatório' : 'AOM Parse'
  }, [reportId])

  const { Page } = routes[route]
  const current = (key: Route) => (key === route ? 'page' : undefined)

  return (
    <ToastProvider>
      <DbFullNotice />
      <header className="topbar">
        {/* Os relatórios não mostram o nome do site. */}
        {!reportId && (
          <a href="#/" className="brand">
            <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="" width="30" height="30" />
            AOM Parse
          </a>
        )}
        <nav className="tabs" aria-label="Seções">
          {TABS.map(({ route: key, Icon }) => (
            <a key={key} className="tab" href={`#/${key}`} aria-current={current(key)}>
              <Icon />
              {routes[key].label}
            </a>
          ))}
        </nav>
        <span className="spacer" />
        <a className="doc-link" href="#/relatorios" aria-current={current('relatorios')}>
          Relatórios
        </a>
        <a className="doc-link" href="#/docs" aria-current={current('docs')}>
          Documentação
        </a>
      </header>

      <main>
        {/* A key faz a página entrar com a animação a cada troca de aba (sugestão 18). */}
        <div className="page" key={reportId ?? route}>
          <PageBoundary>
            <Suspense fallback={<p className="muted">Carregando…</p>}>{reportId ? <ReportView id={reportId} /> : <Page />}</Suspense>
          </PageBoundary>
        </div>
      </main>

      <nav className="bottom-nav" aria-label="Seções">
        {MOBILE_TABS.map(({ route: key, Icon, short }) => (
          <a key={key} href={`#/${key}`} aria-current={current(key)}>
            <Icon />
            {short}
          </a>
        ))}
      </nav>

      {!reportId && <Footer />}
    </ToastProvider>
  )
}

/** Rodapé completo (sugestão 19). */
function Footer() {
  const commit = __APP_COMMIT__
  return (
    <footer className="site-footer">
      <div className="footer-grid">
        <div>
          <a href="#/" className="brand">
            <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="" width="26" height="26" />
            AOM Parse
          </a>
          <p className="footer-about">
            Analisador de replays de Age of Mythology: Retold. Os arquivos são lidos no seu navegador e não vão para
            nenhum servidor.
          </p>
          <InstallButton />
        </div>
        <div>
          <h2>Ferramentas</h2>
          <ul>
            <li>
              <a href="#/analisar">Analisar replay</a>
            </li>
            <li>
              <a href="#/perfil">Perfil do jogador</a>
            </li>
            <li>
              <a href="#/smurf-detector">Smurf Detector</a>
            </li>
            <li>
              <a href="#/relatorios">Relatórios salvos</a>
            </li>
            <li>
              <a href="#/coletas">Coletas</a>
            </li>
          </ul>
        </div>
        <div>
          <h2>Projeto</h2>
          <ul>
            <li>
              <a href="#/docs">Documentação</a>
            </li>
            <li>
              <a href={`${REPO}/blob/main/docs/roadmap.md`}>Roadmap</a>
            </li>
            <li>
              <a href={REPO}>Código no GitHub</a>
            </li>
            <li>
              <a href={`${REPO}/issues`}>Relatar um problema</a>
            </li>
          </ul>
        </div>
        <div>
          <h2>Créditos</h2>
          <ul>
            <li>
              <a href="https://github.com/jerkeeler/restoration">restoration (formato do replay)</a>
            </li>
            <li>
              <a href="https://aomstats.io">aomstats.io</a>
            </li>
          </ul>
        </div>
      </div>
      <div className="footer-bottom">
        <span>Projeto de fãs, sem relação com Microsoft, World's Edge ou Forgotten Empires.</span>
        <span>
          Versão{' '}
          {commit ? (
            <a className="version" href={`${REPO}/commit/${commit}`}>
              v{__APP_VERSION__} · {commit}
            </a>
          ) : (
            <span className="version">v{__APP_VERSION__}</span>
          )}
        </span>
      </div>
    </footer>
  )
}
