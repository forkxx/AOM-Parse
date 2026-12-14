import { useState } from 'react'
import { parseProfileId } from '../profileId'

export function Profile() {
  const [input, setInput] = useState('')
  const id = parseProfileId(input)

  return (
    <>
      <h1>Perfil do AOM Stats</h1>
      <p>
        Cole o link de um perfil do <a href="https://aomstats.io">aomstats.io</a>. O AOM Parse vai listar as partidas
        do jogador e analisar o replay de cada uma.
      </p>
      <input
        className="text"
        placeholder="https://aomstats.io/profile/1073767491"
        value={input}
        onChange={(e) => setInput(e.target.value)}
      />
      {input && (
        <p>{id ? <>Perfil reconhecido: <code>{id}</code></> : 'Não reconheci um id de perfil nesse texto.'}</p>
      )}
      <section className="notice">
        <strong>Em breve (fase 3).</strong> O AOM Stats não oferece download de replays, então a busca dos arquivos
        depende da API da Relic, que ainda precisa ser validada para o AoM Retold. Detalhes em{' '}
        <a href="https://github.com/forkxx/aom-parse/blob/main/docs/fontes-de-dados.md">fontes de dados</a>.
      </section>
    </>
  )
}
