// Ferramenta tv: coloca um canal ao vivo ou um filme (só fontes legais e grátis) ou para a TV.

import { geocode } from '../geo.ts'
import { CATEGORIES, GENRES, searchChannels, searchMovies } from '../tv.ts'
import { emitUi, hasUi } from '../ui.ts'
import { library, movieDirs } from '../media.ts'
import { choice, normalize, text, tool } from './tool.ts'

/** "notícias" → news, "esportes" → sports… (pelo nome em português da categoria). */
function categoryOf(t: string): string {
  const n = normalize(t)
  return Object.entries(CATEGORIES).find(([, pt]) => n.includes(normalize(pt).slice(0, 5)))?.[0] ?? ''
}

export const tv = tool(
  'tv',
  'TV ao vivo (canais públicos e gratuitos do mundo todo, lista iptv-org) e filmes grátis em domínio público (Internet Archive). Coloca um canal por nome, categoria ("notícias", "esportes", "filmes", "infantil") ou país, ou um filme por nome ou gênero (terror, faroeste, ficção, comédia…). Canais pagos (Globo ao vivo, SporTV, HBO) não existem aqui.',
  {
    acao: choice('O que fazer. meu_filme = um filme da pasta do usuário (os dele, não da internet).', ['canal', 'filme', 'meu_filme', 'parar']),
    busca: text('Nome do canal ou filme, categoria ou gênero (ex.: "notícias", "TV Cultura", "terror", "Nosferatu")'),
    pais: text('Opcional, para canais: país (ex.: "Brasil", "Japão")'),
    onde: choice('meu_filme: tocar no PC (padrão) ou mandar para a TV LG', ['pc', 'tv'])
  },
  ['acao'],
  async ({ acao, busca, pais, onde }) => {
    if (!hasUi()) return 'A TV aparece na interface do Kairos (npm run app).'
    if (acao === 'meu_filme') {
      if (!movieDirs().length) return 'Ainda não sei onde ficam seus filmes: ponha a pasta em KAIROS_FILMES no .env.'
      const all = await library()
      const q = normalize(String(busca ?? ''))
      const words = q.split(' ').filter((w) => w.length > 1)
      const hit = all.find((m) => normalize(m.title) === q) ?? all.find((m) => words.every((w) => normalize(`${m.title} ${m.file}`).includes(w)))
      if (!hit) return `Não achei "${busca}" nos seus filmes (${all.length} na pasta). Alguns: ${all.slice(0, 8).map((m) => m.title).join(', ')}.`
      emitUi({ tab: 'tv', localMovie: hit, cast: onde === 'tv' })
      return onde === 'tv' ? `Mandando ${hit.title} para a TV.` : `Tocando ${hit.title}.`
    }
    if (acao === 'parar') {
      emitUi({ tab: '', tv: 'stop' })
      return 'TV desligada.'
    }
    const q = String(busca ?? '').trim()

    if (acao === 'filme') {
      // Dublado, em português ou mais novo: os canais de filmes do Brasil (o acervo grátis é de filmes antigos).
      if (/dublad|portugu|novo|recente|lançamento|lancamento/i.test(q)) {
        const chans = await searchChannels({ country: 'BR', category: 'movies', limit: 40 })
        const pick = chans.list.find((c) => c.status === 'ok') ?? chans.list.find((c) => c.status !== 'off')
        if (pick) {
          emitUi({ tab: 'tv', channel: pick.id, section: 'aovivo', country: 'BR', category: 'movies' })
          return `Colocando ${pick.name}, canal que passa filmes dublados o dia todo. Filmes novos sob demanda e grátis só existem em serviços como Pluto TV e Libreflix (atalhos na aba TV, em Filmes).`
        }
      }
      const genre = Object.keys(GENRES).find((g) => g !== 'todos' && normalize(q).includes(g.slice(0, 5)))
      const found = await searchMovies(genre ? { genre } : { q })
      if (!found.list.length) return `Não achei filme grátis para "${q}". O acervo é de filmes antigos em domínio público; para dublados, os canais de filmes 24 h ficam na aba TV, em Filmes.`
      const pick = found.list[0]
      emitUi({ tab: 'tv', movie: pick, section: 'filmes', ...(genre ? { genre } : { q }) })
      return `Colocando ${pick.title}${pick.year ? ` (${pick.year})` : ''}. Outros: ${found.list
        .slice(1, 4)
        .map((m) => m.title)
        .join('; ')}.`
    }

    // Canal: país (se disse), categoria (se a busca é uma categoria) ou nome.
    let country = ''
    if (String(pais ?? '').trim()) {
      const p = await geocode(String(pais)).catch(() => null)
      country = p?.countryCode ?? ''
    }
    const category = categoryOf(q)
    let found = await searchChannels({ country, category, q: category ? '' : q, limit: 20 })
    if (!found.list.length && !country && !category) found = await searchChannels({ country: 'BR', q, limit: 20 })
    if (!found.list.length) return `Não achei canal gratuito para "${q}"${country ? ` em ${pais}` : ''}.`
    // Preferência pelos canais do Brasil quando não disse o país.
    const pick = !country ? (found.list.find((c) => c.country === 'BR') ?? found.list[0]) : found.list[0]
    emitUi({ tab: 'tv', channel: pick.id, section: 'aovivo', country: country || pick.country, category })
    return `Colocando ${pick.name}${pick.country ? ` (${pick.country})` : ''}. ${found.total > 1 ? `Tem ${found.total} canais nessa busca.` : ''} Se não abrir, é porque o link saiu do ar; dá para escolher outro na aba TV.`
  }
)
