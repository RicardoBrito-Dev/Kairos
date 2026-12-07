// Ferramenta favoritos: lista e abre os favoritos (canais, filmes, rádios, câmeras).

import { listFavorites, type Favorite, type FavKind } from '../favorites.ts'
import { emitUi, hasUi } from '../ui.ts'
import { choice, normalize, text, tool } from './tool.ts'

const KIND_NAMES: Record<FavKind, string> = { canal: 'canal', filme: 'filme', radio: 'rádio', camera: 'câmera' }

function open(f: Favorite): void {
  if (f.kind === 'canal') emitUi({ tab: 'tv', channel: f.id, section: 'aovivo' })
  else if (f.kind === 'filme') emitUi({ tab: 'tv', movie: f.data, section: 'filmes' })
  else if (f.kind === 'radio') emitUi({ tab: '', radio: f.data })
  else if (f.kind === 'camera') emitUi({ tab: 'cameras', camera: f.data })
}

export const favoritos = tool(
  'favoritos',
  'Favoritos do usuário (canais de TV, filmes, rádios e câmeras): listar ou abrir um. "Coloca meu canal favorito", "toca minha rádio favorita", "quais são meus favoritos?".',
  {
    acao: choice('Listar ou abrir', ['listar', 'abrir']),
    tipo: choice('Opcional: de que tipo', ['canal', 'filme', 'radio', 'camera', 'todos']),
    nome: text('Opcional: nome (ou parte do nome) do favorito para abrir')
  },
  ['acao'],
  async ({ acao, tipo, nome }) => {
    const kind = tipo && tipo !== 'todos' ? (tipo as FavKind) : undefined
    const list = listFavorites(kind)
    if (!list.length) return `Nenhum favorito${kind ? ` de ${KIND_NAMES[kind]}` : ''} ainda. Para salvar, é só clicar na estrela ⭐ do item.`
    if (acao === 'listar') return list.map((f) => `- ${f.name} (${KIND_NAMES[f.kind]})`).join('\n')
    if (!hasUi()) return 'Os favoritos abrem na interface do Kairos (npm run app).'
    const n = normalize(String(nome ?? ''))
    // Pelo nome; sem nome, o favorito mais recente do tipo pedido.
    const pick = n ? list.find((f) => normalize(f.name).includes(n)) : list[0]
    if (!pick) return `Não achei "${nome}" nos favoritos. Tenho: ${list.slice(0, 6).map((f) => f.name).join(', ')}.`
    open(pick)
    return `Abrindo ${pick.name} (${KIND_NAMES[pick.kind]}).`
  }
)
