const base = 'https://github.com/forkxx/aom-parse/blob/main/docs'

const docs = [
  ['arquitetura.md', 'Arquitetura', 'Stack, módulos, fluxo de dados e trade-offs.'],
  ['formato-mythrec.md', 'Formato .mythrec', 'O que se sabe sobre o arquivo de replay.'],
  ['hotkeys.md', 'Hotkeys', 'O que dá para medir, o que é inferido e como validamos.'],
  ['fontes-de-dados.md', 'Fontes de dados', 'Upload manual, AOM Stats e API da Relic.'],
  ['roadmap.md', 'Roadmap', 'Fases do projeto e questões em aberto.'],
  ['referencias.md', 'Referências', 'Parsers da comunidade e créditos.'],
] as const

export function Docs() {
  return (
    <>
      <h1>Documentação</h1>
      <section className="grid">
        {docs.map(([file, title, text]) => (
          <a key={file} className="card link" href={`${base}/${file}`}>
            <h2>{title}</h2>
            <p>{text}</p>
          </a>
        ))}
      </section>
    </>
  )
}
