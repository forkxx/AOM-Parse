import { useEffect, useState } from 'react'
import { canPromptInstall, isIos, isStandalone, promptInstall, subscribeInstall } from './pwa'

// Botão do rodapé para instalar o site como app no celular.
// Android/Chrome: abre o diálogo nativo. iPhone/iPad: mostra o passo a passo do Safari.
export function InstallButton() {
  const [canPrompt, setCanPrompt] = useState(canPromptInstall)
  const [installed, setInstalled] = useState(isStandalone)
  const [help, setHelp] = useState(false)
  const ios = isIos()

  useEffect(() => {
    const unsubscribe = subscribeInstall(() => setCanPrompt(canPromptInstall()))
    const media = window.matchMedia('(display-mode: standalone)')
    const onMode = () => setInstalled(isStandalone())
    media.addEventListener('change', onMode)
    const onInstalled = () => setInstalled(true)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      unsubscribe()
      media.removeEventListener('change', onMode)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  if (installed || (!canPrompt && !ios)) return null

  const onClick = async () => {
    if (canPrompt) {
      if (await promptInstall()) setInstalled(true)
    } else {
      setHelp((open) => !open)
    }
  }

  return (
    <div className="install">
      <button type="button" className="button secondary install-button" onClick={onClick} aria-expanded={ios ? help : undefined}>
        Instalar app no celular
      </button>
      {help && (
        <ol className="install-help">
          <li>
            Abra este site no <strong>Safari</strong>.
          </li>
          <li>
            Toque em <strong>Compartilhar</strong> (o quadrado com a seta para cima).
          </li>
          <li>
            Escolha <strong>Adicionar à Tela de Início</strong> e toque em <strong>Adicionar</strong>.
          </li>
        </ol>
      )}
    </div>
  )
}
