import { useEffect } from 'react'
import { DB_FULL_EVENT } from './aomstats'
import { useToast } from './ui/Toast'

/** Avisa uma vez quando o banco atingiu a cota de gravações do dia (as análises continuam, só não ficam guardadas). */
export function DbFullNotice() {
  const toast = useToast()
  useEffect(() => {
    const onFull = () =>
      toast('warning', 'Banco cheio por hoje', 'As análises funcionam normalmente, mas não ficam guardadas no banco até as 21h (Brasília).')
    window.addEventListener(DB_FULL_EVENT, onFull)
    return () => window.removeEventListener(DB_FULL_EVENT, onFull)
  }, [toast])
  return null
}
