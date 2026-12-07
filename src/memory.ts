// Memória do Kairos. Fica numa pasta do PC, fora do projeto (nunca vai para o GitHub):
//   Windows: %APPDATA%\kairos   (ex.: C:\Users\voce\AppData\Roaming\kairos)
//   outros:  ~/.kairos
//
// Dois arquivos:
//   historico.json → a conversa (só perguntas e respostas), para continuar depois de fechar
//   memoria.json   → fatos duradouros sobre o usuário, que entram em toda conversa
//
// Os fatos entram quando o usuário pede ("lembra que…") e, com o aprendizado ligado,
// a cada 6 conversas um modelo leve relê o papo recente e guarda o que vale lembrar.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chat, type Message } from './groq.ts'

export const dataDir = (): string =>
  process.env.KAIROS_DATA_DIR?.trim() || (process.env.APPDATA ? join(process.env.APPDATA, 'kairos') : join(homedir(), '.kairos'))

function file(name: string): string {
  const dir = dataDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return join(dir, name)
}

function readJson<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file(name), 'utf-8')) as T
  } catch {
    return fallback
  }
}

const writeJson = (name: string, value: unknown): void => writeFileSync(file(name), JSON.stringify(value, null, 2), 'utf-8')

// ---------------------------------------------------------------------------
// Histórico da conversa
// ---------------------------------------------------------------------------

type Turn = { role: 'user' | 'assistant'; content: string; at: number }

const MAX_HISTORY = 200

export function loadHistory(): Message[] {
  return readJson<Turn[]>('historico.json', []).map(({ role, content }) => ({ role, content }))
}

export function appendHistory(question: string, answer: string): void {
  const turns = readJson<Turn[]>('historico.json', [])
  const at = Date.now()
  turns.push({ role: 'user', content: question, at }, { role: 'assistant', content: answer, at })
  writeJson('historico.json', turns.slice(-MAX_HISTORY))
}

export const clearHistory = (): void => writeJson('historico.json', [])

// ---------------------------------------------------------------------------
// Fatos sobre o usuário
// ---------------------------------------------------------------------------

const MAX_FACTS = 100

export const loadFacts = (): string[] => readJson<string[]>('memoria.json', [])

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()

/** Guarda um fato. Devolve false se já existia um igual. */
export function addFact(fact: string): boolean {
  const text = fact.trim().replace(/\s+/g, ' ')
  if (!text) return false
  const facts = loadFacts()
  if (facts.some((f) => norm(f) === norm(text))) return false
  writeJson('memoria.json', [...facts, text].slice(-MAX_FACTS))
  return true
}

/** Apaga os fatos que contêm todas as palavras do assunto. Devolve os que apagou. */
export function removeFacts(subject: string): string[] {
  const words = norm(subject).split(' ').filter((w) => w.length > 2)
  if (!words.length) return []
  const facts = loadFacts()
  const removed = facts.filter((f) => words.every((w) => norm(f).includes(w)))
  writeJson('memoria.json', facts.filter((f) => !removed.includes(f)))
  return removed
}

export const clearFacts = (): void => writeJson('memoria.json', [])

// ---------------------------------------------------------------------------
// Aprendizado automático
// ---------------------------------------------------------------------------

const LEARN_EVERY = 6
const LEARN_MODEL = 'openai/gpt-oss-20b'
let sinceLearn = 0

const learnEnabled = (): boolean => process.env.KAIROS_AUTO_MEMORY?.trim() !== '0'

/**
 * Chamado depois de cada resposta. A cada 6, roda em segundo plano (sem travar a conversa)
 * e devolve os fatos novos que aprendeu, para o terminal avisar.
 */
export async function maybeLearn(): Promise<string[]> {
  if (!learnEnabled() || ++sinceLearn < LEARN_EVERY) return []
  sinceLearn = 0
  const recent = readJson<Turn[]>('historico.json', []).slice(-LEARN_EVERY * 2)
  const known = loadFacts()
  const prompt = [
    'Você lê uma conversa entre um usuário e o assistente Kairos e extrai fatos DURADOUROS sobre o usuário que valem ser lembrados em conversas futuras.',
    'Só o que o próprio usuário disse sobre si: profissão, projetos, gostos, rotina, pessoas próximas, preferências de como o Kairos deve responder.',
    'Ignore: perguntas passageiras, o que o assistente pesquisou ou sugeriu, e qualquer coisa já conhecida.',
    'NUNCA guarde: senhas, chaves, números de documentos, dados bancários ou de cartão, endereço completo, saúde.',
    'Cada fato numa frase curta em terceira pessoa ("Produz beats de boombap no Ableton").',
    'Responda SÓ com JSON: {"fatos": ["..."]}. Se não houver nada novo, {"fatos": []}. No máximo 3.',
    known.length ? `Já sabidos (não repita):\n- ${known.join('\n- ')}` : '',
    `Conversa:\n${recent.map((t) => `${t.role === 'user' ? 'Usuário' : 'Kairos'}: ${t.content.slice(0, 500)}`).join('\n')}`
  ]
    .filter(Boolean)
    .join('\n\n')
  try {
    const reply = await chat([{ role: 'user', content: prompt }], [], { model: LEARN_MODEL, fallback: false })
    const json = reply.content?.match(/\{[\s\S]*\}/)?.[0]
    const facts: unknown = json ? JSON.parse(json).fatos : []
    if (!Array.isArray(facts)) return []
    return facts.map(String).slice(0, 3).filter((f) => f.length > 3 && f.length < 200 && addFact(f))
  } catch (e) {
    if (process.env.KAIROS_DEBUG) console.log(`  [memória] não aprendeu: ${(e as Error).message}`)
    return []
  }
}
