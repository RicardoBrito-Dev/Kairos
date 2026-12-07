// Cliente do Groq. A API é compatível com a da OpenAI (chat/completions com "tools").

const BASE = process.env.GROQ_BASE_URL ?? 'https://api.groq.com/openai/v1'
const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b'

/**
 * No plano grátis, cada modelo tem a própria cota de tokens por minuto. Quando um estoura
 * (erro 429) ou não existe mais (404), tenta o próximo da lista antes de desistir.
 */
const FALLBACK_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3-32b', 'llama-3.3-70b-versatile']
/** Modelos que o Groq disse que não existem: não tenta de novo nesta sessão. */
const missing = new Set<string>()

/** Erro que vale tentar com outro modelo. */
class RetryWithOther extends Error {
  status: number
  original: GroqError
  constructor(status: number, original: GroqError) {
    super(original.message)
    this.status = status
    this.original = original
  }
}

export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

/** As mensagens da conversa, no formato que a API espera. */
export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

/** Como a IA enxerga uma ferramenta: nome, para que serve e quais parâmetros recebe. */
export interface ToolSpec {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

export class GroqError extends Error {}

function apiKey(): string {
  const key = process.env.GROQ_API_KEY?.trim()
  if (!key || key.includes('cole_sua_chave')) {
    throw new GroqError('Falta a chave do Groq. Crie uma grátis em console.groq.com/keys e coloque no arquivo .env.')
  }
  return key
}

/** Traduz o erro da API para algo que dá para entender. */
async function explain(res: Response): Promise<GroqError> {
  let detail = ''
  try {
    detail = ((await res.json()) as any)?.error?.message ?? ''
  } catch {
    /* corpo vazio */
  }
  if (res.status === 401) return new GroqError('A chave do Groq foi recusada. Confira o arquivo .env.')
  if (res.status === 429) return new GroqError('Limite do plano grátis do Groq atingido em todos os modelos. Espere um minuto e tente de novo.')
  return new GroqError(`Erro do Groq (${res.status}). ${detail}`.trim())
}

type Reply = { content: string | null; tool_calls?: ToolCall[] }

/** Manda a conversa e as ferramentas; a IA devolve um texto OU pedidos de ferramenta. */
export async function chat(
  messages: Message[],
  tools: ToolSpec[],
  /** model: usar outro modelo; fallback false: só ele (tarefas de fundo não gastam a cota da conversa). */
  options: { model?: string; fallback?: boolean } = {}
): Promise<Reply> {
  const first = options.model ?? MODEL
  const models = (options.fallback === false ? [first] : [first, ...FALLBACK_MODELS.filter((m) => m !== first)]).filter((m) => !missing.has(m))
  let limit: GroqError | null = null
  for (const model of models) {
    try {
      return await chatWith(model, messages, tools)
    } catch (e) {
      if (!(e instanceof RetryWithOther)) throw e
      if (e.status === 404) missing.add(model)
      else limit = e.original
      if (process.env.KAIROS_DEBUG) console.log(`  [groq] ${model}: ${e.status === 429 ? "limite atingido" : "modelo indisponível"} → tentando outro`)
    }
  }
  throw limit ?? new GroqError('Nenhum modelo do Groq respondeu.')
}

async function chatWith(model: string, messages: Message[], tools: ToolSpec[]): Promise<Reply> {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages,
      ...(tools.length ? { tools, tool_choice: 'auto' } : {}),
      temperature: 0.5,
      max_tokens: 1024
    }),
    signal: AbortSignal.timeout(60_000)
  })
  if (!res.ok) {
    const error = await explain(res)
    if (res.status === 429 || res.status === 404) throw new RetryWithOther(res.status, error)
    throw error
  }
  const data = (await res.json()) as any
  const msg = data?.choices?.[0]?.message
  if (!msg) throw new GroqError('O Groq respondeu vazio.')
  return { content: msg.content ?? null, tool_calls: msg.tool_calls?.length ? msg.tool_calls : undefined }
}
