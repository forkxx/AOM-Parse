import { useEffect, useState } from 'react'
import { Home } from './pages/Home'
import { Analyze } from './pages/Analyze'
import { Profile } from './pages/Profile'
import { Docs } from './pages/Docs'
import { SmurfDetector } from './pages/SmurfDetector'
import { InstallButton } from './InstallButton'

// Roteamento por hash: funciona em qualquer hospedagem estática sem configurar fallback.
const routes = {
  '': { label: 'Início', Page: Home },
  analisar: { label: 'Analisar replay', Page: Analyze },
  perfil: { label: 'Perfil AOM Stats', Page: Profile },
  'smurf-detector': { label: 'SMURF DETECTOR', Page: SmurfDetector },
  docs: { label: 'Documentação', Page: Docs },
} as const

type Route = keyof typeof routes

function currentRoute(): Route {
  const hash = window.location.hash.replace(/^#\/?/, '')
  return hash in routes ? (hash as Route) : ''
}

export function App() {
  const [route, setRoute] = useState<Route>(currentRoute)

  useEffect(() => {
    const onChange = () => setRoute(currentRoute())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  const { Page } = routes[route]

  return (
    <>
      <header className="topbar">
        <a href="#/" className="brand">
          <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="" width="28" height="28" />
          AOM Parse
        </a>
        <nav>
          {(Object.keys(routes) as Route[]).map((key) => (
            <a key={key} href={`#/${key}`} aria-current={key === route ? 'page' : undefined}>
              {routes[key].label}
            </a>
          ))}
        </nav>
      </header>
      <main>
        <Page />
      </main>
      <footer>
        <InstallButton />
        Projeto de fãs, sem relação com Microsoft, World's Edge ou Forgotten Empires. Formato do replay graças ao{' '}
        <a href="https://github.com/jerkeeler/restoration">restoration</a> e à comunidade.
      </footer>
    </>
  )
}
