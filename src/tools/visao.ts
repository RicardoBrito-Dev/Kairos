// "O que é esse erro na minha tela?", "lê isso pra mim", e "o que tenho na agenda hoje?".

import { lookAtScreen } from '../screen.ts'
import { calendarUrls, describeEvent, eventsBetween, syncCalendars } from '../calendar.ts'
import { emitUi, hasUi } from '../ui.ts'
import { choice, text, tool } from './tool.ts'

export const lerTela = tool(
  'ler_tela',
  'Olha a tela do PC (print dos monitores) e responde sobre ela: explica uma mensagem de erro (Ableton, Windows, programas), lê um texto, resume o que está aberto. Use quando o usuário falar da tela ("esse erro", "o que está aparecendo", "lê isso").',
  { pergunta: text('O que o usuário quer saber sobre a tela, nas palavras dele') },
  ['pergunta'],
  async ({ pergunta }) => {
    // Com a janela do Kairos na frente: dá 3 s para a pessoa mostrar o que quer.
    if (hasUi()) {
      emitUi({ tab: '', toast: '📸 Tirando print da tela em 3 segundos: deixe na frente o que quer que eu veja.' })
      await new Promise((r) => setTimeout(r, 3000))
    }
    try {
      return `${await lookAtScreen(String(pergunta ?? ''))}\n\n(Isso já é a resposta sobre a tela: repita para o usuário com as suas palavras, sem inventar nada além.)`
    } catch (e) {
      return `Não consegui ler a tela: ${(e as Error).message}`
    }
  }
)

export const agenda = tool(
  'agenda',
  'Agenda do usuário (Google Agenda, só leitura): compromissos de hoje, amanhã, da semana ou o próximo. Para criar ou mudar evento, o usuário usa o Google Agenda; lembretes do Kairos são a ferramenta lembretes.',
  { periodo: choice('Qual período', ['hoje', 'amanha', 'semana', 'proximo']) },
  [],
  async ({ periodo }) => {
    if (!calendarUrls().length) return 'A agenda ainda não está ligada: no Painel, card Agenda, cole o "endereço secreto no formato iCal" do Google Agenda (o passo a passo está lá).'
    await syncCalendars().catch(() => {})
    const midnight = new Date().setHours(0, 0, 0, 0)
    const day = 86_400_000
    if (periodo === 'proximo') {
      const next = eventsBetween(Date.now(), Date.now() + 60 * day).find((e) => !e.allDay && e.start > Date.now())
      return next ? `Próximo compromisso: ${describeEvent(next, true)}.` : 'Nenhum compromisso marcado nos próximos 60 dias.'
    }
    const [from, to, label] =
      periodo === 'amanha' ? [midnight + day, midnight + 2 * day, 'amanhã'] : periodo === 'semana' ? [midnight, midnight + 7 * day, 'nos próximos 7 dias'] : [midnight, midnight + day, 'hoje']
    const list = eventsBetween(from, to)
    emitUi({ tab: 'painel', agenda: 'focus' })
    return list.length ? `Agenda ${label}:\n${list.map((e) => `- ${describeEvent(e, periodo === 'semana')}`).join('\n')}` : `Nada na agenda ${label}.`
  }
)
