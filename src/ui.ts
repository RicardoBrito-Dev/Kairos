// Ponte entre as ferramentas e a interface: uma ferramenta pode pedir para a tela mudar
// (abrir a aba Globo, focar num terremoto). No modo terminal não há tela, então nada acontece.

import { AsyncLocalStorage } from 'node:async_hooks'

/** Consultas de fundo (os avisos "me avisa quando…") rodam aqui dentro: nada muda na tela. */
const quiet = new AsyncLocalStorage<true>()
export const inQuiet = <T>(fn: () => Promise<T>): Promise<T> => quiet.run(true, fn)

export interface UiEvent {
  type: 'ui'
  tab: string
  [key: string]: unknown
}

let sink: ((event: UiEvent) => void) | null = null

/** O servidor da interface liga aqui o envio de eventos para a página. */
export function setUiSink(fn: (event: UiEvent) => void): void {
  sink = fn
}

/** Há uma tela aberta para mostrar coisas? */
export const hasUi = (): boolean => sink !== null && !quiet.getStore()

export function emitUi(event: Omit<UiEvent, 'type'>): void {
  if (quiet.getStore()) return
  sink?.({ type: 'ui', ...event } as UiEvent)
}
