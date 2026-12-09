// "Me avisa quando…": o Kairos fica de olho em algo e avisa quando mudar ou acontecer.

import { addWatcher, describeWatcher, findWatchers, listWatchers, stopWatcher } from '../watchers.ts'
import { choice, text, tool } from './tool.ts'

export const avisos = tool(
  'me_avisa_quando',
  'Fica de olho em algo que muda e avisa no PC e no celular quando acontecer ou mudar: placar de jogo ("me avisa quando o Flamengo fizer gol"), preço (plugin, dólar, produto), vídeo novo de um canal, notícia, status de algo. Diferente de lembretes (que é num horário fixo). Também lista e cancela os avisos.',
  {
    acao: choice('O que fazer', ['criar', 'listar', 'cancelar']),
    pergunta: text('Criar: a pergunta que o Kairos vai fazer a cada rodada, completa e independente ("placar do jogo do Flamengo agora", "preço do plugin Serum na Splice", "último vídeo do canal X no YouTube"). Cancelar: um trecho do nome do aviso.'),
    condicao: text('Criar, opcional: quando avisar ("quando o Flamengo fizer gol", "quando o dólar passar de 6 reais"). Vazio = avisa sempre que a resposta mudar.'),
    intervalo_min: text('Criar, opcional: de quantos em quantos minutos conferir (padrão 10; jogo ao vivo 3 a 5; preço 60 a 180).'),
    duracao_h: text('Criar, opcional: por quantas horas acompanhar (padrão 6; um jogo, 3; preço, até 168 = 7 dias).')
  },
  ['acao'],
  async ({ acao, pergunta, condicao, intervalo_min, duracao_h }) => {
    if (acao === 'listar') {
      const all = listWatchers()
      if (!all.length) return 'Nenhum aviso ativo.'
      return `Avisos ativos (${all.length}):\n${all.map((w) => `- ${describeWatcher(w)}${w.lastAnswer ? ` · última leitura: ${w.lastAnswer.slice(0, 120)}` : ''}`).join('\n')}`
    }
    if (acao === 'cancelar') {
      const found = findWatchers(String(pergunta ?? ''))
      if (!found.length) return 'Nenhum aviso com esse nome.'
      for (const w of found) stopWatcher(w.id)
      return `Cancelei: ${found.map((w) => w.label).join('; ')}.`
    }
    const w = addWatcher({
      question: String(pergunta ?? ''),
      condition: String(condicao ?? ''),
      minutes: Number(intervalo_min) || undefined,
      hours: Number(duracao_h) || undefined
    })
    const phone = process.env.KAIROS_NTFY?.trim() ? ' e no celular' : ''
    return `Combinado: ${describeWatcher(w)}. Aviso no PC${phone} ${w.condition ? 'quando acontecer' : 'quando mudar'} (o Kairos precisa estar aberto).`
  }
)
