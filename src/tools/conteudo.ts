// "O que está dando view no meu nicho?", "me dá ideias de reels", "muda meus temas".

import { analyze, fmtViews, loadContent, setTopics, trends } from '../trends.ts'
import { emitUi } from '../ui.ts'
import { choice, text, tool } from './tool.ts'

export const conteudo = tool(
  'conteudo',
  'Conteúdo para as redes do usuário: os vídeos e Shorts mais vistos dos temas do trabalho dele nos últimos 7 ou 30 dias (YouTube), os formatos que mais dão visualização e ideias de reels, shorts, posts e carrosséis feitas para ele (com gancho, roteiro e legenda). Também troca os temas acompanhados e o "sobre você".',
  {
    acao: choice('tendencias = o que está bombando + ideias; temas = ver/trocar os temas', ['tendencias', 'temas']),
    temas: text('Opcional: temas separados por vírgula (ex.: "beat boombap, g-funk, produção musical ableton"). Em "tendencias" vale só para esta busca; em "temas" salva.'),
    dias: choice('Período', ['7', '30']),
    foco: text('Opcional: o que quer priorizar nas ideias (ex.: "reels pra vender beats", "conteúdo pro canal de cortes")'),
    sobre: text('temas: opcional, quem é o usuário e o que faz, para as ideias saírem sob medida')
  },
  ['acao'],
  async ({ acao, temas, dias, foco, sobre }) => {
    const given = String(temas ?? '').split(',').map((t) => t.trim()).filter(Boolean)
    if (acao === 'temas') {
      const s = given.length || sobre ? setTopics(given.length ? given : loadContent().topics, sobre ? String(sobre) : undefined) : loadContent()
      emitUi({ tab: 'conteudo' })
      return `Temas acompanhados: ${s.topics.join(', ')}.${s.about ? ` Sobre você: ${s.about}` : ' (Dica: conte quem você é e o que faz, para as ideias saírem sob medida.)'}`
    }
    const store = loadContent()
    const topics = given.length ? given : store.topics
    const d = dias === '7' ? 7 : 30
    const { videos, errors } = await trends(topics, d)
    if (!videos.length) return `Não consegui os números do YouTube agora${errors.length ? ` (${errors[0]})` : ''}.`
    const a = await analyze(videos, store.about, String(foco ?? ''))
    emitUi({ tab: 'conteudo', result: { videos: videos.slice(0, 40), errors, ...a, days: d } })
    return [
      `Mais vistos dos últimos ${d} dias em: ${topics.join(', ')}.`,
      `Top: ${videos.slice(0, 5).map((v) => `"${v.title}" (${fmtViews(v.views)}${v.short ? ', short' : ''})`).join('; ')}.`,
      a.summary,
      a.formats.length ? `Formatos que mais dão views: ${a.formats.map((f) => `${f.name} (${f.why})`).join('; ')}.` : '',
      a.ideas.length ? `Ideias: ${a.ideas.map((i) => `${i.kind}: ${i.title} — gancho: ${i.hook}`).join(' | ')}` : '',
      'Está tudo na aba Conteúdo (com roteiro e legenda de cada ideia). Responda com um resumo curto.'
    ]
      .filter(Boolean)
      .join('\n')
  }
)
