// Ferramentas da memória: lembrar, esquecer e dizer o que sabe.

import { addFact, clearFacts, loadFacts, removeFacts } from '../memory.ts'
import { text, tool } from './tool.ts'

export const lembrar = tool(
  'lembrar',
  'Guarda um fato duradouro sobre o usuário, quando ele pedir para lembrar ("lembra que…", "guarda isso"). Nunca guarde senhas, documentos ou dados bancários.',
  { fato: text('O fato numa frase curta em terceira pessoa, ex.: "Produz beats de boombap no Ableton"') },
  ['fato'],
  async ({ fato }) => {
    const fact = String(fato ?? '').trim()
    if (/senha|password|cart[aã]o de (cr[eé]dito|d[eé]bito)|n[uú]mero do cart|\bcpf\b|\brg\b|chave pix|conta banc|token|chave de api/i.test(fact)) return 'Não guardo senhas, documentos nem dados bancários. Avise o usuário.'
    return addFact(fact) ? `Guardado: ${fact}` : 'Isso já estava guardado.'
  }
)

export const esquecer = tool(
  'esquecer',
  'Apaga da memória os fatos sobre um assunto, quando o usuário pedir para esquecer. Use "tudo" para apagar a memória inteira.',
  { assunto: text('Palavras do fato a apagar (ex.: "academia"), ou "tudo"') },
  ['assunto'],
  async ({ assunto }) => {
    const subject = String(assunto ?? '').trim()
    if (/^tudo$/i.test(subject)) {
      const count = loadFacts().length
      clearFacts()
      return `Apaguei a memória inteira (${count} fatos).`
    }
    const removed = removeFacts(subject)
    return removed.length ? `Apaguei: ${removed.join('; ')}` : `Não achei nada guardado sobre "${subject}".`
  },
  // Apagar tudo pede confirmação.
  ({ assunto }) => (/^tudo$/i.test(String(assunto ?? '').trim()) ? { title: 'Apagar toda a memória sobre você' } : null)
)

export const oQueSei = tool('o_que_sei', 'Lista tudo o que está guardado na memória sobre o usuário.', {}, [], async () => {
  const facts = loadFacts()
  return facts.length ? facts.map((f) => `- ${f}`).join('\n') : 'A memória está vazia.'
})
