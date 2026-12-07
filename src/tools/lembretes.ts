// Lembretes, alarmes e briefing pelo chat: "me lembra às 18h de mandar o beat pro cliente",
// "me acorda amanhã às 7", "quais meus lembretes?", "me dá o resumo do dia".

import { addBriefingExtra, addReminder, briefing, briefingTime, describeReminder, listReminders, parseWhen, removeReminders, setBriefingTime, type Repeat } from '../reminders.ts'
import { teamToday } from '../sports.ts'
import { agendaToday } from '../calendar.ts'

// O resumo do dia (o pedido e o automático) inclui a agenda e o jogo do time.
addBriefingExtra(agendaToday)
addBriefingExtra(teamToday)
import { emitUi } from '../ui.ts'
import { choice, text, tool } from './tool.ts'

export const lembretes = tool(
  'lembretes',
  'Lembretes e alarmes: criar (avisa no PC e no celular na hora), listar ou apagar. Alarme = toca som até dispensar (ex.: "me acorda às 7"). Use para "me lembra de…", "me avisa daqui 20 minutos", "quais meus lembretes", "cancela o lembrete de…".',
  {
    acao: choice('O que fazer', ['criar', 'listar', 'apagar']),
    texto: text('Criar: o que lembrar, curto e na voz do usuário ("mandar o beat pro cliente"). Apagar: um trecho do texto do lembrete.'),
    quando: text(
      'Criar: horário local. Use "AAAA-MM-DD HH:MM" calculado a partir da data de hoje, ou relativo como "em 20 minutos" / "em 2 horas". Só a hora ("18:30") vale para hoje (ou amanhã, se já passou).'
    ),
    repetir: choice('Criar: repetição (padrão nao)', ['nao', 'diario', 'dias_uteis', 'semanal']),
    alarme: choice('Criar: "sim" para alarme com som (acordar, não perder hora)', ['sim', 'nao'])
  },
  ['acao'],
  async ({ acao, texto, quando, repetir, alarme }) => {
    if (acao === 'listar') {
      const all = listReminders()
      const b = briefingTime()
      if (!all.length) return `Nenhum lembrete marcado.${b ? ` Briefing automático todo dia às ${b}.` : ''}`
      return `Lembretes (${all.length}):\n${all.map((r) => `- ${describeReminder(r)}`).join('\n')}${b ? `\nBriefing automático todo dia às ${b}.` : ''}`
    }
    if (acao === 'apagar') {
      const q = String(texto ?? '').trim()
      if (!q) return 'Diga qual lembrete apagar (um trecho do texto).'
      const gone = removeReminders(q)
      return gone.length ? `Apaguei: ${gone.map((r) => r.text).join('; ')}.` : `Nenhum lembrete com "${q}". Use listar para ver os que existem.`
    }
    const at = parseWhen(String(quando ?? ''))
    if (!at) return `Não entendi o horário "${quando ?? ''}". Peça de novo com dia e hora (ex.: "2026-12-08 18:00" ou "em 30 minutos").`
    const isAlarm = alarme === 'sim'
    const r = addReminder(String(texto ?? '').trim() || (isAlarm ? 'Alarme' : 'Lembrete'), at, (repetir as Repeat) || 'nao', isAlarm)
    const phone = process.env.KAIROS_NTFY?.trim() ? ' e no celular' : ''
    return `${isAlarm ? 'Alarme' : 'Lembrete'} marcado: ${describeReminder(r)}. Vou avisar no PC${phone} na hora (o Kairos precisa estar aberto).`
  }
)

export const resumoDoDia = tool(
  'resumo_do_dia',
  'Briefing do dia: clima, dólar, lembretes de hoje, jogo do time e manchetes. Também liga ou desliga o briefing automático todo dia num horário ("me manda o resumo todo dia às 7h").',
  {
    acao: choice('agora = montar o resumo; agendar = todo dia no horário; desligar = parar o automático', ['agora', 'agendar', 'desligar']),
    horario: text('Agendar: hora "HH:MM"')
  },
  ['acao'],
  async ({ acao, horario }) => {
    if (acao === 'agendar') {
      const t = setBriefingTime(String(horario ?? '').trim())
      if (!t) return 'Horário inválido. Ex.: "07:30".'
      return `Pronto: todo dia às ${t} eu mando o resumo do dia (aviso no PC${process.env.KAIROS_NTFY?.trim() ? ' e no celular' : ''}).`
    }
    if (acao === 'desligar') {
      setBriefingTime('')
      return 'Briefing automático desligado.'
    }
    const text = await briefing()
    emitUi({ tab: 'painel', briefing: text })
    return `${text}\n\n(Já está na tela, no Painel. Responda com um resumo falado curto, sem repetir tudo.)`
  }
)

