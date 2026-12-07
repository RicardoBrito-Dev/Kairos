// "O que está dando view no meu nicho?", "me dá a melhor ideia de reels", "muda meus temas".

import { analyze, applyFilters, fetchContent, fmtViews, loadContent, perDay, setTopics, type Platform } from '../trends.ts'
import { emitUi } from '../ui.ts'
import { choice, text, tool } from './tool.ts'

const NAMES: Record<Platform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram' }

export const conteudo = tool(
  'conteudo',
  'Conteúdo para as redes do usuário: o que mais deu visualização nos temas dele (YouTube; TikTok e Instagram se o Apify estiver configurado), com filtros de período, formato e idioma; os formatos que mais funcionam; a MELHOR opção de conteúdo para ele fazer agora e outras ideias de reels, shorts, TikTok, posts e carrosséis (com gancho, roteiro e legenda). Também troca temas, hashtags e o "sobre você".',
  {
    acao: choice('tendencias = analisar e sugerir; temas = ver/trocar temas, hashtags e "sobre você"', ['tendencias', 'temas']),
    temas: text('temas: separados por vírgula (ex.: "beat boombap, g-funk beat, produção musical ableton")'),
    hashtags: text('temas: hashtags para TikTok/Instagram, separadas por vírgula (sem #)'),
    sobre: text('temas: quem é o usuário e o que faz'),
    dias: choice('Período', ['1', '7', '30', '90']),
    formato: choice('Formato', ['todos', 'curto', 'longo', 'foto']),
    plataformas: text('Opcional: youtube, tiktok, instagram (vírgula). Padrão: todas que estiverem disponíveis.'),
    foco: text('Opcional: o que priorizar nas ideias (ex.: "vender beats", "crescer o canal de cortes")')
  },
  ['acao'],
  async (a) => {
    const list = (v: unknown) => String(v ?? '').split(',').map((t) => t.trim()).filter(Boolean)
    if (a.acao === 'temas') {
      const s = setTopics(list(a.temas), a.sobre ? String(a.sobre) : undefined, a.hashtags ? list(a.hashtags) : undefined)
      emitUi({ tab: 'conteudo' })
      return `Temas: ${s.topics.join(', ')}. Hashtags: ${s.hashtags.length ? s.hashtags.map((h) => `#${h}`).join(' ') : '(automáticas pelos temas)'}.${s.about ? ` Sobre você: ${s.about}` : ' (Dica: conte quem você é e o que faz, para as ideias saírem sob medida.)'}`
    }
    const platforms = (list(a.plataformas).map((p) => p.toLowerCase()).filter((p) => p in NAMES) as Platform[]) || []
    const r = await fetchContent(Number(a.dias) || 30, platforms.length ? platforms : ['youtube', 'tiktok', 'instagram'])
    const items = applyFilters(r.items, { format: (a.formato as 'todos') || 'todos', lang: 'pt', sort: 'velocidade' })
    if (!items.length) return `Não achei conteúdo com esses filtros${r.errors.length ? ` (${r.errors[0]})` : ''}.${r.notes.length ? ` ${r.notes[0]}` : ''}`
    const an = await analyze(items, loadContent().about, String(a.foco ?? ''))
    emitUi({ tab: 'conteudo', result: { ...r, items: r.items.slice(0, 200) }, analysis: an })
    const byPlatform = Object.entries(NAMES)
      .map(([p, n]) => [n, items.filter((i) => i.platform === p).length] as const)
      .filter(([, c]) => c)
      .map(([n, c]) => `${n} ${c}`)
      .join(', ')
    return [
      `Analisei ${items.length} conteúdos dos últimos ${r.days} dias (${byPlatform}).${r.notes.length ? ` ${r.notes.join(' ')}` : ''}`,
      `Crescendo mais rápido: ${items.slice(0, 4).map((i) => `"${i.title.slice(0, 70)}" (${NAMES[i.platform]}, ${fmtViews(perDay(i))}/dia)`).join('; ')}.`,
      an.summary,
      an.best ? `MELHOR OPÇÃO: ${an.best.kind} "${an.best.title}" — ${an.best.why ?? ''} Gancho: ${an.best.hook}` : '',
      an.formats.length ? `Formatos: ${an.formats.map((f) => f.name).join(', ')}.` : '',
      'Roteiro, legenda e as outras ideias estão na aba Conteúdo. Responda curto, destacando a melhor opção.'
    ]
      .filter(Boolean)
      .join('\n')
  }
)
