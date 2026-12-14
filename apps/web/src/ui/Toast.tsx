import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { IconCheck, IconInfo, IconWarn, IconX } from './icons'

/** Toasts (sugestão 10): mensagens rápidas no canto, que somem sozinhas. */
export type ToastKind = 'info' | 'success' | 'warning' | 'error'
interface Toast {
  id: number
  kind: ToastKind
  title: string
  text?: string
}
type Push = (kind: ToastKind, title: string, text?: string) => void

const ToastContext = createContext<Push>(() => {})
let nextId = 1

const ICONS = { info: IconInfo, success: IconCheck, warning: IconWarn, error: IconX }

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])
  const push = useCallback<Push>(
    (kind, title, text) => {
      const id = nextId++
      setToasts((t) => [...t.slice(-3), { id, kind, title, text }])
      setTimeout(() => dismiss(id), kind === 'error' ? 9000 : 5000)
    },
    [dismiss],
  )
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => {
          const Icon = ICONS[t.kind]
          return (
            <div key={t.id} className={`toast ${t.kind}`}>
              <span className="toast-icon">
                <Icon />
              </span>
              <div>
                <strong>{t.title}</strong>
                {t.text && <span className="toast-text">{t.text}</span>}
              </div>
              <button type="button" aria-label="Fechar aviso" onClick={() => dismiss(t.id)}>
                ×
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): Push {
  return useContext(ToastContext)
}
