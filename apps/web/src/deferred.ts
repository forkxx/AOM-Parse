import { useEffect, useState } from 'react'

/** O que a página ainda está montando ou calculando em segundo plano. O PDF espera tudo ficar pronto. */
const pending = new Set<Promise<unknown>>()
const mounters = new Set<() => void>()

export function track<T>(p: Promise<T>): Promise<T> {
  pending.add(p)
  const done = () => void pending.delete(p)
  p.then(done, done)
  return p
}

/** Monta agora o que falta e espera as contas em andamento (no máximo `ms`). */
export async function settle(ms = 8000): Promise<void> {
  mounters.forEach((m) => m())
  if (pending.size) await Promise.race([Promise.allSettled([...pending]), new Promise((r) => setTimeout(r, ms))])
  // Um respiro para a tela receber o resultado.
  await new Promise((r) => setTimeout(r, 50))
}
export const unsettled = () => pending.size > 0 || mounters.size > 0

/**
 * Monta uma seção longa em partes, devolvendo a vez à tela entre elas: começa em 0 e sobe até `last`. O veredito aparece
 * na hora e os gráficos entram logo depois.
 */
export function useStages(last: number): number {
  const [stage, setStage] = useState(0)
  const all = () => setStage(last)
  useEffect(() => {
    if (stage >= last) return
    mounters.add(all)
    let timer: ReturnType<typeof setTimeout> | undefined
    // Um quadro para desenhar e só então a próxima parte. Aba escondida não desenha quadros: segue só pelo tempo.
    const next = () => (timer = setTimeout(() => setStage((s) => Math.max(s, stage + 1)), 0))
    const frame = document.hidden ? (next(), 0) : requestAnimationFrame(next)
    return () => {
      mounters.delete(all)
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [stage, last]) // eslint-disable-line react-hooks/exhaustive-deps
  return stage
}
