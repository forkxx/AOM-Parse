import { useEffect } from 'react'

type Sentinel = { release(): Promise<void> }
type WakeLockNavigator = Navigator & { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } }

/** Mantém a tela acesa enquanto `on`: com a tela apagada o celular pausa a página e a análise para no meio. */
export function useWakeLock(on: boolean) {
  useEffect(() => {
    const api = (navigator as WakeLockNavigator).wakeLock
    if (!on || !api) return
    let alive = true
    let lock: Sentinel | null = null
    const drop = (l: Sentinel | null) => void l?.release().catch(() => {})
    const ask = () => {
      if (document.visibilityState !== 'visible') return
      api.request('screen').then(
        (l) => {
          if (!alive) return drop(l)
          drop(lock)
          lock = l
        },
        // Bateria fraca ou navegador que recusa: a análise segue do mesmo jeito.
        () => {},
      )
    }
    ask()
    // O sistema solta a trava quando a pessoa troca de aba: pede de novo na volta.
    document.addEventListener('visibilitychange', ask)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', ask)
      drop(lock)
    }
  }, [on])
}
