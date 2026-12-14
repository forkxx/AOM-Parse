import type { ReactNode } from 'react'

/** Ícones de traço simples, desenhados para o site (sem arte do jogo). */
function Svg({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export const IconHome = () => (
  <Svg>
    <path d="M4 11l8-7 8 7v9h-5v-6h-6v6H4z" />
  </Svg>
)
export const IconUpload = () => (
  <Svg>
    <path d="M12 16V4M7 9l5-5 5 5" />
    <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
  </Svg>
)
export const IconUser = () => (
  <Svg>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 20c0-4 4-6 8-6s8 2 8 6" />
  </Svg>
)
export const IconEye = () => (
  <Svg>
    <path d="M2 12c3-5 6-7 10-7s7 2 10 7c-3 5-6 7-10 7s-7-2-10-7z" />
    <circle cx="12" cy="12" r="3" />
  </Svg>
)
export const IconFile = () => (
  <Svg>
    <path d="M6 3h8l5 5v13H6z" />
    <path d="M14 3v5h5" />
  </Svg>
)
export const IconCheck = () => (
  <Svg>
    <path d="M5 12l5 5 9-10" />
  </Svg>
)
export const IconInfo = () => (
  <Svg>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v6M12 7.5v.5" />
  </Svg>
)
export const IconWarn = () => (
  <Svg>
    <path d="M12 3l10 18H2z" />
    <path d="M12 10v5M12 18v.5" />
  </Svg>
)
export const IconX = () => (
  <Svg>
    <path d="M7 7l10 10M17 7L7 17" />
  </Svg>
)
export const IconDownload = () => (
  <Svg>
    <path d="M12 4v12M7 11l5 5 5-5M5 20h14" />
  </Svg>
)
/** Unidade treinada. */
export const IconUnit = () => (
  <Svg>
    <circle cx="12" cy="8" r="3.5" />
    <path d="M5 20c0-4 3-6 7-6s7 2 7 6" />
  </Svg>
)
/** Construção. */
export const IconBuilding = () => (
  <Svg>
    <path d="M4 11l8-6 8 6v9H4z" />
    <path d="M10 20v-5h4v5" />
  </Svg>
)
/** Pesquisa (tecnologia). */
export const IconTech = () => (
  <Svg>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" />
  </Svg>
)
/** Poder divino. */
export const IconPower = () => (
  <Svg>
    <path d="M13 2L4 14h7l-1 8 9-12h-7z" />
  </Svg>
)
/** Banco de dados (aba Coletas). */
export const IconDatabase = () => (
  <Svg>
    <ellipse cx="12" cy="5.5" rx="7" ry="2.5" />
    <path d="M5 5.5v13c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-13" />
    <path d="M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" />
  </Svg>
)
