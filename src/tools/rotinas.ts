// Rotinas e timer de dormir pelo chat.

import { describeRoutine, findRoutine, listRoutines, removeRoutine, runRoutine, saveRoutine } from '../routines.ts'
import { cancelTimer, describeTargets, parseTargets, startTimer, timerStatus } from '../sleepTimer.ts'
import { choice, text, tool } from './tool.ts'

export const rotinas = tool(
  'rotinas',
  'Rotinas: vários comandos do Kairos de uma vez com um nome ("modo estúdio", "bom dia", "modo cinema"), na hora ou todo dia num horário. Criar: monte os passos com as ferramentas que você já tem e os argumentos delas. Ex. de passos: [{"ferramenta":"abrir_aplicativo","argumentos":{"nome":"Ableton"}},{"ferramenta":"radio","argumentos":{"acao":"tocar","busca":"jazz"}},{"ferramenta":"tv_lg","argumentos":{"acao":"youtube","valor":"lofi"}}]. Passos que pedem confirmação (desligar o PC, PowerShell) não rodam dentro de rotina.',
  {
    acao: choice('O que fazer', ['criar', 'rodar', 'listar', 'apagar']),
    nome: text('Nome da rotina'),
    passos: text('criar: lista JSON de {"ferramenta","argumentos"} na ordem'),
    horario: text('criar: opcional, "HH:MM" para rodar sozinha'),
    dias: text('criar: todos, dias_uteis, fim_de_semana ou dias ("seg, qua, sex"). Padrão todos.')
  },
  ['acao'],
  async ({ acao, nome, passos, horario, dias }) => {
    try {
      if (acao === 'listar') {
        const list = listRoutines()
        return list.length ? `Rotinas:\n${list.map((r) => `- ${describeRoutine(r)}`).join('\n')}` : 'Nenhuma rotina criada ainda.'
      }
      if (acao === 'criar') {
        const r = await saveRoutine(String(nome ?? ''), passos, String(horario ?? ''), String(dias ?? '') || 'todos')
        return `Rotina salva: ${describeRoutine(r)}.${r.time ? ' Vai rodar sozinha no horário (com o Kairos aberto).' : ' Para usar: "roda o ' + r.name + '".'}`
      }
      const r = findRoutine(String(nome ?? ''))
      if (!r) return `Não achei a rotina "${nome}". Tem: ${listRoutines().map((x) => x.name).join(', ') || 'nenhuma'}.`
      if (acao === 'apagar') {
        removeRoutine(r.name)
        return `Apaguei a rotina ${r.name}.`
      }
      const out = await runRoutine(r)
      return `Rotina ${r.name}:\n${out.map((l) => `- ${l}`).join('\n')}`
    } catch (e) {
      return `Não deu: ${(e as Error).message}`
    }
  }
)

export const timerDeDormir = tool(
  'timer_de_dormir',
  'Timer de dormir: desliga a TV LG, para a rádio/TV do Kairos e suspende ou desliga o PC depois de X minutos. Avisa 1 minuto antes, com botão para cancelar.',
  {
    acao: choice('iniciar, cancelar ou ver', ['iniciar', 'cancelar', 'ver']),
    minutos: text('iniciar: em quantos minutos'),
    alvos: text('iniciar: o que desligar, ex.: "tv", "tv e pc", "rádio"'),
    pc: choice('iniciar: se incluir o PC, suspender (padrão) ou desligar', ['suspender', 'desligar'])
  },
  ['acao'],
  async ({ acao, minutos, alvos, pc }) => {
    if (acao === 'cancelar') return cancelTimer() ? 'Timer de dormir cancelado.' : 'Não tinha timer ligado.'
    if (acao === 'ver') {
      const t = timerStatus()
      return t ? `Timer: em ${Math.ceil((t.at - Date.now()) / 60_000)} min desligo ${describeTargets(t.targets)}.` : 'Nenhum timer ligado.'
    }
    const min = Number(String(minutos ?? '').replace(',', '.').replace(/[^\d.]/g, ''))
    if (!min) return 'Em quantos minutos?'
    const targets = parseTargets(String(alvos ?? '')) 
    try {
      const t = startTimer(min, targets.length ? targets : ['tv'], (pc as 'desligar') || 'suspender')
      const hm = new Date(t.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
      return `Combinado: às ${hm} (${Math.round(min)} min) desligo ${describeTargets(t.targets)}${t.targets.includes('pc') ? ` (o PC vai ${t.pcMode === 'desligar' ? 'desligar' : 'suspender'})` : ''}. Aviso 1 minuto antes. Para cancelar: "cancela o timer".`
    } catch (e) {
      return `Não deu: ${(e as Error).message}`
    }
  },
  ({ acao, alvos, pc, minutos }) =>
    acao === 'iniciar' && parseTargets(String(alvos ?? '')).includes('pc') && pc === 'desligar' ? { title: `Desligar o PC daqui a ${minutos} minutos` } : null
)
