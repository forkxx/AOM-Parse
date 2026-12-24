import { Component, type ReactNode } from 'react'

const RELOADED = 'recarregou-por-erro'

/** O navegador não conseguiu baixar um pedaço do site (sem rede, ou o site foi atualizado e o arquivo antigo não existe mais). */
export const isLoadError = (e: unknown) =>
  /dynamically imported module|importing a module script|module script failed|error loading dynamically|Unable to preload|Failed to fetch|NetworkError|Load failed/i.test(e instanceof Error ? e.message : String(e))

/** Recarrega uma vez só por minuto: se o erro continuar, a pessoa vê o aviso. */
function reloadOnce(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOADED) ?? 0) < 60_000) return false
    sessionStorage.setItem(RELOADED, String(Date.now()))
  } catch {
    return false
  }
  location.reload()
  return true
}

/** A página publicada agora usa outros arquivos? (O site foi atualizado com esta aba aberta.) */
async function newVersion(): Promise<boolean> {
  try {
    const html = await (await fetch(import.meta.env.BASE_URL, { cache: 'no-cache' })).text()
    const main = [...document.querySelectorAll<HTMLScriptElement>('script[type=module][src]')].map((s) => s.getAttribute('src')!)
    return main.length > 0 && main.some((src) => !html.includes(src))
  } catch {
    return false
  }
}

/**
 * Um erro ao abrir ou desenhar a página mostra um aviso com "Tentar de novo" no lugar de uma tela vazia. O cabeçalho e as
 * abas continuam funcionando.
 */
export class PageBoundary extends Component<{ children: ReactNode; what?: string }, { error: unknown }> {
  override state: { error: unknown } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('erro') }
  }

  override componentDidCatch(error: unknown) {
    // Continua contando no painel "Saúde do site" (vitals.ts escuta os erros da janela).
    dispatchEvent(new ErrorEvent('error', { message: error instanceof Error ? error.message : String(error) }))
    if (isLoadError(error)) void newVersion().then((yes) => yes && reloadOnce())
  }

  override render() {
    const { error } = this.state
    if (error === null) return this.props.children
    const load = isLoadError(error)
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    return (
      <section className="notice warning page-error" role="alert">
        <strong>{load ? `Não deu para abrir ${this.props.what ?? 'esta página'}.` : `Algo deu errado ${this.props.what ? `ao mostrar ${this.props.what}` : 'nesta página'}.`}</strong>{' '}
        {offline
          ? 'Você está sem internet. Esta parte do site ainda não foi baixada neste aparelho.'
          : load
            ? 'A internet falhou ou o site foi atualizado enquanto estava aberto.'
            : 'O erro foi registrado. Recarregar costuma resolver.'}
        <div className="row notice-actions">
          <button type="button" className="button small" onClick={() => location.reload()}>
            Tentar de novo
          </button>
        </div>
      </section>
    )
  }
}
