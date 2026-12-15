import { IconEye, IconUpload, IconUser } from '../ui/icons'

export function Home() {
  return (
    <>
      <section className="hero">
        <h1>
          Descubra os hábitos por trás de <em>cada partida</em>
        </h1>
        <p>
          O AOM Parse lê replays de <strong>Age of Mythology: Retold</strong> e reconstrói os comandos de cada jogador:
          grupos de controle, hotkeys, filas, poderes divinos e ritmo de ações. Tudo é lido no seu navegador.
        </p>
        <div className="actions">
          <a className="button" href="#/analisar">
            Analisar um replay
          </a>
          <a className="button secondary" href="#/perfil">
            Ver o perfil de um jogador
          </a>
        </div>
      </section>

      <section className="feature-cards">
        <a className="feature" href="#/analisar">
          <span className="icon">
            <IconUpload />
          </span>
          <h2>Analisar replay</h2>
          <p>Arraste um arquivo e veja grupos de controle, ritmo de ações e a ordem de construção de cada jogador.</p>
          <span className="go">Abrir</span>
        </a>
        <a className="feature" href="#/perfil">
          <span className="icon teal">
            <IconUser />
          </span>
          <h2>Perfil</h2>
          <p>Cole um perfil do aomstats.io ou do aom.gg: partidas recentes das duas fontes, heatmap de hotkeys, hábitos e um cartão para compartilhar.</p>
          <span className="go">Abrir</span>
        </a>
        <a className="feature" href="#/smurf-detector">
          <span className="icon">
            <IconEye />
          </span>
          <h2>Smurf Detector</h2>
          <p>Cruza contas diferentes e diz o quanto os hábitos de jogo batem, com a explicação de cada métrica.</p>
          <span className="go">Abrir</span>
        </a>
      </section>

      <h2 className="section-title">O que o AOM Parse mede</h2>
      <section className="grid">
        <article className="card">
          <h2>Grupos de controle</h2>
          <p>Quais teclas cada jogador usa para criar grupos e quantas vezes usou cada uma.</p>
        </article>
        <article className="card">
          <h2>Hotkeys inferidas</h2>
          <p>
            Treino sem selecionar a construção, filas em lote e troca de seleção por grupo. Cada métrica diz se é
            medida direta ou inferência.
          </p>
        </article>
        <article className="card">
          <h2>Ritmo e ordem de construção</h2>
          <p>Ações por minuto ao longo da partida e a linha do tempo de treinos, construções e pesquisas.</p>
        </article>
      </section>

      <section className="notice info">
        <strong>Novo: Smurf Detector.</strong> A aba <a href="#/smurf-detector">Smurf Detector</a> compara os hábitos de
        contas diferentes (grupos de controle, Shift, ritmo, cliques) para apontar possíveis smurfs. Acompanhe o resto
        pelo <a href="https://github.com/forkxx/aom-parse/blob/main/docs/roadmap.md">roadmap</a>.
      </section>
    </>
  )
}
