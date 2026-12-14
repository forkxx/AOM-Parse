/** Cartões de partida "fantasmas" enquanto a lista carrega (sugestão 9). */
export function MatchSkeletons({ count = 3 }: { count?: number }) {
  return (
    <div aria-busy="true" aria-label="Carregando partidas">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton-match">
          <div className="skeleton" style={{ height: 78 }} />
          <div>
            <div className="skeleton" style={{ height: 14, width: '55%', marginBottom: 10 }} />
            <div className="skeleton" style={{ height: 10, width: '35%', marginBottom: 12 }} />
            <div style={{ display: 'flex', gap: 8 }}>
              <div className="skeleton" style={{ width: 26, height: 26, borderRadius: '50%' }} />
              <div className="skeleton" style={{ height: 12, width: '30%', marginTop: 7 }} />
            </div>
          </div>
          <div>
            <div className="skeleton" style={{ height: 18, marginBottom: 8 }} />
            <div className="skeleton" style={{ height: 10 }} />
          </div>
        </div>
      ))}
    </div>
  )
}
