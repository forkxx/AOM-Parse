export function Home() {
  return (
    <>
      <section className="hero">
        <h1>Cada comando do seu replay, em detalhe.</h1>
        <p>
          O AOM Parse lê replays de <strong>Age of Mythology: Retold</strong> e reconstrói a estrutura de comandos de
          cada jogador: grupos de controle, hotkeys, filas, poderes divinos e ritmo de ações.
        </p>
        <div className="actions">
          <a className="button" href="#/analisar">
            Analisar um replay
          </a>
          <a className="button secondary" href="#/perfil">
            Analisar um perfil do AOM Stats
          </a>
        </div>
      </section>

      <section className="grid">
        <article className="card">
          <h2>Grupos de controle</h2>
          <p>Quando cada grupo foi criado, o que tinha dentro e quantas vezes foi usado.</p>
        </article>
        <article className="card">
          <h2>Hotkeys inferidas</h2>
          <p>
            Treino sem selecionar a construção, filas em lote e troca de seleção por grupo. Cada métrica diz se é
            medida direta ou inferência.
          </p>
        </article>
        <article className="card">
          <h2>Linha do tempo</h2>
          <p>Todos os comandos por jogador, tick a tick (20 por segundo), com filtros por tipo.</p>
        </article>
        <a className="card link" href="#/smurf-detector">
          <h2>Smurf Detector</h2>
          <p>Cruza contas diferentes e diz o quanto os hábitos de jogo batem, com a explicação de cada métrica.</p>
        </a>
        <article className="card">
          <h2>Perfis</h2>
          <p>Cole um perfil do aomstats.io e veja a evolução das métricas partida a partida.</p>
        </article>
      </section>

      <section className="notice">
        <strong>Novo: Smurf Detector.</strong> Os comandos dos replays já são decodificados, e a aba{' '}
        <a href="#/smurf-detector">SMURF DETECTOR</a> compara os hábitos de contas diferentes (grupos de controle, Shift,
        ritmo, cliques) para apontar possíveis smurfs. Acompanhe o resto pelo{' '}
        <a href="https://github.com/forkxx/aom-parse/blob/main/docs/roadmap.md">roadmap</a>.
      </section>
    </>
  )
}
