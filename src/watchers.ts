// "Me avisa quando…" (trazido do horizonte): de tempos em tempos o Kairos faz uma pergunta em
// silêncio (só ferramentas de consulta, nada muda na tela) e um juiz compara com a rodada
// anterior para decidir se vale avisar. Avisa no PC e no celular (ntfy); se a condição se
// cumpriu, encerra sozinho. Sobrevive a reinício (avisos.json). Cada aviso tem prazo (padrão
// 6 h, no máximo 7 dias) para não gastar a cota do Groq para sempre.

import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chat, type Message } from './groq.ts'
import { dataDir } from './memory.ts'
import { notify } from './reminders.ts'
import { emitUi, inQuiet } from './ui.ts'

export interface Watcher {
  id: string
  /** O que perguntar a cada rodada ("placar do jogo do Flamengo agora"). */
  question: string
  /** Quando avisar ("quando o Flamengo fizer gol"). Vazio: avisa quando a resposta mudar. */
  condition?: string
  minutes: number
  until: number
  label: string
  created: number
  lastAnswer?: string
  lastCheck?: number
  lastAlert?: string
  lastError?: string
}

/** Só ferramentas que consultam (nada que mexe no PC, na TV ou nos arquivos). */
const QUERY_TOOLS = new Set(['pesquisar_web', 'ler_pagina', 'futebol', 'cotacoes', 'ultimas_noticias', 'previsao_do_tempo', 'data_e_hora', 'globo', 'agenda', 'status_do_pc'])
const JUDGE_MODEL = process.env.KAIROS_AVISOS_MODELO?.trim() || 'openai/gpt-oss-20b'

const FILE = () => join(dataDir(), 'avisos.json')
let watchers: Watcher[] = []
const timers = new Map<string, ReturnType<typeof setInterval>>()
const busy = new Set<string>()

function save(): void {
  try {
    writeFileSync(FILE(), JSON.stringify(watchers, null, 2), 'utf-8')
  } catch {
    /* sem disco: vale até fechar */
  }
  emitUi({ tab: '', avisos: 'changed' })
}

/** Pergunta em silêncio: um agente curto, sem histórico, só com ferramentas de consulta. */
export async function askQuiet(question: string): Promise<string> {
  const { TOOLS, findTool } = await import('./tools/index.ts')
  const tools = TOOLS.filter((t) => QUERY_TOOLS.has(t.spec.function.name))
  const city = process.env.KAIROS_CITY?.trim()
  const messages: Message[] = [
    {
      role: 'system',
      content: [
        'Você responde uma pergunta de checagem automática, em português, numa ou duas frases com os fatos (números, placar, status).',
        'Use as ferramentas para dados que mudam; nunca invente. Se não achar a informação, responda exatamente "sem dado".',
        city ? `Cidade padrão: ${city}.` : '',
        `Agora é ${new Date().toLocaleString('pt-BR', { dateStyle: 'full', timeStyle: 'short' })}.`
      ]
        .filter(Boolean)
        .join('\n')
    },
    { role: 'user', content: question }
  ]
  return inQuiet(async () => {
    for (let round = 0; round < 4; round++) {
      const reply = await chat(messages, tools.map((t) => t.spec))
      if (!reply.tool_calls) return reply.content?.trim() || 'sem dado'
      messages.push({ role: 'assistant', content: reply.content, tool_calls: reply.tool_calls })
      for (const call of reply.tool_calls) {
        const tool = QUERY_TOOLS.has(call.function.name) ? findTool(call.function.name) : null
        let result = 'Ferramenta não permitida aqui.'
        if (tool)
          try {
            result = await tool.run(JSON.parse(call.function.arguments || '{}') ?? {})
          } catch (e) {
            result = `A ferramenta falhou: ${(e as Error).message}`
          }
        messages.push({ role: 'tool', tool_call_id: call.id, content: result.slice(0, 4000) })
      }
    }
    const last = await chat([...messages, { role: 'user', content: 'Responda agora, numa frase, com o que conseguiu (ou "sem dado").' }], [])
    return last.content?.trim() || 'sem dado'
  })
}

const JUDGE = [
  'Você decide se um aviso automático deve tocar agora. Devolva SÓ um JSON: {"avisar": true|false, "mensagem": "...", "concluido": true|false}.',
  'Com "condição": avise só quando a resposta ATUAL mostrar que a condição aconteceu (e não acontecia na anterior); "concluido": true quando ela já aconteceu (o aviso encerra).',
  'Sem condição: avise quando a resposta atual trouxer uma mudança relevante em relação à anterior (números, placar, status, vídeo novo); mudança só de redação não conta. "concluido" fica false.',
  'Se a resposta atual for "sem dado" ou não tiver a informação, não avise.',
  '"mensagem": uma frase curta e natural, em português, com o fato novo (ex.: "Gol do Flamengo! Agora está 1 a 0.").'
].join('\n')

export async function judge(w: Pick<Watcher, 'question' | 'condition' | 'lastAnswer'>, answer: string): Promise<{ avisar?: boolean; mensagem?: string; concluido?: boolean }> {
  const reply = await chat(
    [
      { role: 'system', content: JUDGE },
      { role: 'user', content: `Pergunta: ${w.question}\nCondição: ${w.condition || '(nenhuma: avisar quando mudar)'}\nResposta anterior: ${w.lastAnswer ?? '(nenhuma)'}\nResposta atual: ${answer}` }
    ],
    [],
    { model: JUDGE_MODEL }
  )
  const json = reply.content?.match(/\{[\s\S]*\}/)?.[0]
  try {
    return json ? JSON.parse(json) : {}
  } catch {
    return {}
  }
}

async function round(w: Watcher): Promise<void> {
  if (busy.has(w.id)) return
  if (Date.now() > w.until) {
    stopWatcher(w.id, 'acabou o prazo')
    return
  }
  busy.add(w.id)
  try {
    const answer = await askQuiet(w.question)
    w.lastCheck = Date.now()
    w.lastError = undefined
    // Primeira rodada sem condição: só guarda como referência.
    if (!w.lastAnswer && !w.condition) {
      w.lastAnswer = answer
      save()
      return
    }
    const verdict = await judge(w, answer)
    if (!/^sem dado/i.test(answer)) w.lastAnswer = answer
    if (verdict.avisar && verdict.mensagem) {
      w.lastAlert = verdict.mensagem
      notify(`👀 Aviso · ${w.label}`, verdict.mensagem, { kind: 'aviso' })
    }
    save()
    if (verdict.concluido) stopWatcher(w.id, 'cumprido')
  } catch (e) {
    w.lastError = (e as Error).message
    save()
  } finally {
    busy.delete(w.id)
  }
}

function arm(w: Watcher, firstInMs = 3000): void {
  clearInterval(timers.get(w.id))
  timers.set(
    w.id,
    setInterval(() => void round(w), w.minutes * 60_000)
  )
  setTimeout(() => void round(w), firstInMs)
}

export function addWatcher(input: { question: string; condition?: string; minutes?: number; hours?: number; label?: string }): Watcher {
  const question = input.question.trim()
  if (!question) throw new Error('faltou o que acompanhar')
  const minutes = Math.max(2, Math.min(180, Math.round(input.minutes || 10)))
  const hours = Math.max(0.1, Math.min(24 * 7, input.hours || 6))
  const w: Watcher = {
    id: randomUUID().slice(0, 8),
    question,
    condition: input.condition?.trim() || undefined,
    minutes,
    until: Date.now() + hours * 3_600_000,
    label: (input.label || input.condition || question).trim().slice(0, 60),
    created: Date.now()
  }
  watchers.push(w)
  save()
  arm(w)
  return w
}

export function stopWatcher(id: string, _why = 'cancelado'): Watcher | null {
  const w = watchers.find((x) => x.id === id)
  if (!w) return null
  clearInterval(timers.get(id))
  timers.delete(id)
  watchers = watchers.filter((x) => x.id !== id)
  save()
  return w
}

export const listWatchers = (): Watcher[] => watchers

/** Pelo nome ou trecho ("o do Flamengo"); vazio = todos. */
export function findWatchers(query?: string): Watcher[] {
  const q = query?.trim().toLowerCase()
  if (!q) return watchers
  return watchers.filter((w) => `${w.label} ${w.question} ${w.condition ?? ''}`.toLowerCase().includes(q))
}

export function describeWatcher(w: Watcher): string {
  const left = Math.max(0, Math.round((w.until - Date.now()) / 60_000))
  const leftText = left >= 1440 ? `${Math.round(left / 1440)} dia(s)` : left >= 60 ? `${Math.round(left / 60)} h` : `${left} min`
  return `${w.label} (confere a cada ${w.minutes} min, por mais ${leftText})`
}

export function startWatchers(): void {
  try {
    if (existsSync(FILE())) watchers = (JSON.parse(readFileSync(FILE(), 'utf-8')) as Watcher[]).filter((w) => w.until > Date.now())
  } catch {
    watchers = []
  }
  // Espalha as primeiras rodadas para não chamar o Groq tudo de uma vez ao abrir.
  watchers.forEach((w, i) => arm(w, 15_000 + i * 20_000))
}
