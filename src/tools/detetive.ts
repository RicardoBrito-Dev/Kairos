// "O que aconteceu no PC hoje?", "por que o PC reiniciou de madrugada?", "o PC travou ontem?"

import { investigate, type Period } from '../detective.ts'
import { choice, tool } from './tool.ts'

export const detetiveDoPc = tool(
  'detetive_do_pc',
  'Investiga o que aconteceu no PC lendo os registros do Windows: quando ligou e desligou, reinícios (e quem mandou: você, um programa ou o Windows Update), desligamentos inesperados (queda de energia, travamento), tela azul, suspensão, atualizações e programas que travaram ou fecharam sozinhos.',
  {
    periodo: choice('Período', ['hoje', 'ontem', '24h', '3d', '7d']),
    foco: choice('geral, reinicio (por que reiniciou/desligou) ou travamento (travou, tela azul, programa fechando)', ['geral', 'reinicio', 'travamento'])
  },
  [],
  async ({ periodo, foco }) => {
    try {
      return await investigate(((periodo as Period) || '24h'), (foco as 'geral') || 'geral')
    } catch (e) {
      return `Não consegui ler os registros do Windows: ${(e as Error).message}`
    }
  }
)
