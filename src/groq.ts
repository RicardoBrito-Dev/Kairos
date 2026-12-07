// Cliente do Groq. A API é compatível com a da OpenAI (chat/completions com "tools").

const BASE = process.env.GROQ_BASE_URL ?? 'https://api.groq.com/openai/v1'
const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-20b'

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
  if (res.status === 429) return new GroqError('Limite do plano grátis do Groq atingido. Espere um minuto e tente de novo.')
  return new GroqError(`Erro do Groq (${res.status}). ${detail}`.trim())
}

/** Manda a conversa e as ferramentas; a IA devolve um texto OU pedidos de ferramenta. */
export async function chat(messages: Message[], tools: ToolSpec[]): Promise<{ content: string | null; tool_calls?: ToolCall[] }> {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      messages,
      ...(tools.length ? { tools, tool_choice: 'auto' } : {}),
      temperature: 0.5,
      max_tokens: 1024
    }),
    signal: AbortSignal.timeout(60_000)
  })
  if (!res.ok) throw await explain(res)
  const data = (await res.json()) as any
  const msg = data?.choices?.[0]?.message
  if (!msg) throw new GroqError('O Groq respondeu vazio.')
  return { content: msg.content ?? null, tool_calls: msg.tool_calls?.length ? msg.tool_calls : undefined }
}
