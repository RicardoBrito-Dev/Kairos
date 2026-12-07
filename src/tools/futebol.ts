// Futebol: "quando é o próximo jogo do Flamengo?", "quanto foi o jogo do Vasco?", "jogos do Brasileirão hoje".

import { leagueToday, matchLine, teamMatches } from '../sports.ts'
import { choice, text, tool } from './tool.ts'

export const futebol = tool(
  'futebol',
  'Futebol (ESPN): próximos jogos e últimos resultados de um time, em todas as competições, e os jogos de hoje de um campeonato (com placar ao vivo). Horários no fuso do PC.',
  {
    acao: choice('proximos, resultados ou hoje (jogos de hoje de um campeonato)', ['proximos', 'resultados', 'hoje']),
    time: text('Nome do time (vazio = time favorito do .env, KAIROS_TIME)'),
    campeonato: text('Para "hoje": brasileirão, série b, copa do brasil, libertadores, sul-americana, carioca, paulista, champions, premier, laliga, série a italiana, bundesliga')
  },
  ['acao'],
  async ({ acao, time, campeonato }) => {
    try {
      if (acao === 'hoje') {
        const r = await leagueToday(String(campeonato ?? '') || 'brasileirao')
        if (!r.matches.length) return `Nenhum jogo de ${r.league} hoje.`
        return `${r.league}, jogos de hoje/rodada:\n${r.matches.map((m) => `- ${matchLine(m)}`).join('\n')}`
      }
      const name = String(time ?? '').trim() || process.env.KAIROS_TIME?.trim()
      if (!name) return 'Qual time? (Dica: ponha o seu em KAIROS_TIME no .env.)'
      const r = await teamMatches(name, acao === 'resultados' ? 'resultados' : 'proximos')
      if (!r) return `Não achei o time "${name}" na ESPN.`
      if (!r.matches.length) return `${r.team}: nenhum jogo ${acao === 'resultados' ? 'recente' : 'marcado'} na ESPN. Diga isso sem inventar.`
      return `${acao === 'resultados' ? 'Últimos resultados' : 'Próximos jogos'} do ${r.team} (total ${r.matches.length}):\n${r.matches.map((m) => `- ${matchLine(m)}`).join('\n')}`
    } catch (e) {
      return `A ESPN não respondeu agora (${(e as Error).message}).`
    }
  }
)
