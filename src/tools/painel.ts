// Cotações e notícias (as mesmas do Painel do dia).

import { news, quotes } from '../painel.ts'
import { emitUi, hasUi } from '../ui.ts'
import { text, tool } from './tool.ts'

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: n > 1000 ? 0 : 2 })
const pct = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2).replace('.', ',')}%`

export const cotacoes = tool('cotacoes', 'Cotação agora, em reais, do dólar, euro, bitcoin e ethereum, com a variação do dia.', {}, [], async () => {
  const list = await quotes()
  if (hasUi()) emitUi({ tab: 'painel', switch: false })
  return list.map((q) => `${q.name}: ${brl(q.value)} (${pct(q.changePct)} hoje; mín ${brl(q.low)}, máx ${brl(q.high)})`).join('\n')
})

export const ultimasNoticias = tool(
  'ultimas_noticias',
  'Manchetes de agora (Google Notícias, Brasil). Sem assunto: as principais do país; com assunto: as notícias sobre ele.',
  { assunto: text('Opcional: tema, time, pessoa, cidade…') },
  [],
  async ({ assunto }) => {
    const list = await news(String(assunto ?? ''))
    if (!list.length) return 'Não encontrei notícias agora.'
    const ago = (t: number) => {
      const m = Math.round((Date.now() - t) / 60_000)
      return m < 60 ? `há ${m} min` : m < 1440 ? `há ${Math.round(m / 60)} h` : `há ${Math.round(m / 1440)} d`
    }
    return list
      .slice(0, 8)
      .map((n) => `- ${n.title} (${n.source}, ${ago(n.at)})`)
      .join('\n')
  }
)
