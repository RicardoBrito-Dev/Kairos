// O formato de uma ferramenta. Todas as outras usam o tool(...) daqui.

import type { ToolSpec } from '../groq.ts'

/** Pedido de "sim" antes de uma ação arriscada. */
export interface Confirmation {
  /** O que vai acontecer, curto: "Desligar o PC em 60 segundos". */
  title: string
  /** Detalhe opcional, ex.: o comando exato que vai rodar. */
  detail?: string
}

export interface Tool {
  /** A ficha que a IA lê: nome, para que serve e os parâmetros. */
  spec: ToolSpec
  /** Executa e devolve um texto com o resultado (a IA lê esse texto para responder). */
  run: (args: Record<string, any>) => Promise<string>
  /** Se devolver uma confirmação, o Kairos pergunta antes de executar. */
  confirm?: (args: Record<string, any>) => Confirmation | null
}

export function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
  run: Tool['run'],
  confirm?: Tool['confirm']
): Tool {
  return {
    spec: { type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } },
    run,
    confirm
  }
}

/** Atalhos para descrever parâmetros. */
export const text = (description: string) => ({ type: 'string', description })
export const choice = (description: string, options: string[]) => ({ type: 'string', description, enum: options })

/** Busca um JSON na internet, com tempo limite. */
export async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

/** Tira acentos e símbolos: "Ábleton Live!" → "ableton live". Bom para comparar nomes. */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
