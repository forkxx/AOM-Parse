import { useEffect, useState, type ComponentType } from 'react'
import { Home } from './pages/Home'
import { Analyze } from './pages/Analyze'
import { Profile } from './pages/Profile'
import { Docs } from './pages/Docs'
import { SmurfDetector } from './pages/SmurfDetector'
import { InstallButton } from './InstallButton'
import { ToastProvider } from './ui/Toast'
import { IconEye, IconHome, IconUpload, IconUser } from './ui/icons'

// Roteamento por hash: funciona em qualquer hospedagem estática sem configurar fallback.
const routes = {
  '': { label: 'Início', Page: Home },
  analisar: { label: 'Analisar', Page: Analyze },
  perfil: { label: 'Perfil', Page: Profile },
  'smurf-detector': { label: 'Smurf Detector', Page: SmurfDetector },
  docs: { label: 'Documentação', Page: Docs },
} as const

type Route = keyof typeof routes

/** Abas do cabeçalho (sugestão 3) e da barra inferior no celular (sugestão 17). */
const TABS: { route: Route; Icon: ComponentType }[] = [
  { route: 'analisar', Icon: IconUpload },
  { route: 'perfil', Icon: IconUser },
  { route: 'smurf-detector', Icon: IconEye },
]
const MOBILE_TABS: { route: Route; Icon: ComponentType; short: string }[] = [
  { route: '', Icon: IconHome, short: 'Início' },
  { route: 'analisar', Icon: IconUpload, short: 'Analisar' },
  { route: 'perfil', Icon: IconUser, short: 'Perfil' },
  { route: 'smurf-detector', Icon: IconEye, short: 'Smurf' },
]

const REPO = 'https://github.com/forkxx/aom-parse'

function currentRoute(): Route {
  const hash = window.location.hash.replace(/^#\/?/, '')
  return hash in routes ? (hash as Route) : ''
}

export function App() {
  const [route, setRoute] = useState<Route>(currentRoute)

  useEffect(() => {
    const onChange = () => {
      setRoute(currentRoute())
      window.scrollTo({ top: 0 })
    }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  const { Page } = routes[route]
  const current = (key: Route) => (key === route ? 'page' : undefined)

  return (
    <ToastProvider>
      <header className="topbar">
        <a href="#/" className="brand">
          <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="" width="30" height="30" />
          AOM Parse
        </a>
        <nav className="tabs" aria-label="Seções">
          {TABS.map(({ route: key, Icon }) => (
            <a key={key} className="tab" href={`#/${key}`} aria-current={current(key)}>
              <Icon />
              {routes[key].label}
            </a>
          ))}
        </nav>
        <span className="spacer" />
        <a className="doc-link" href="#/docs" aria-current={current('docs')}>
          Documentação
        </a>
      </header>

      <main>
        {/* A key faz a página entrar com a animação a cada troca de aba (sugestão 18). */}
        <div className="page" key={route}>
          <Page />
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

      <Footer />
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
              <a href="#/perfil">Perfil do AOM Stats</a>
            </li>
            <li>
              <a href="#/smurf-detector">Smurf Detector</a>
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
