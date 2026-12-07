// Kairos no terminal: você digita, ele responde.

import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { Agent } from './agent.ts'

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`
const cyan = (s: string) => `\x1b[36m${s}\x1b[0m`
const yellow = (s: string) => `\x1b[33m${s}\x1b[0m`
const short = (s: string) => (s.length > 160 ? s.slice(0, 160) + '…' : s).replace(/\n/g, ' · ')

const rl = createInterface({ input: stdin, output: stdout })

const agent = new Agent({
  onStep: ({ tool, args, result }) => console.log(dim(`  ⚙ ${tool}(${JSON.stringify(args)}) → ${short(result)}`)),
  onConfirm: async ({ title, detail }) => {
    console.log(yellow(`  ⚠ ${title}`) + (detail ? `\n    ${detail}` : ''))
    const answer = (await rl.question(yellow('  Posso? (s/n) '))).trim().toLowerCase()
    return ['s', 'sim', 'pode', 'y', 'yes'].includes(answer)
  }
})

console.log(cyan('Kairos online.') + dim(' Digite sua mensagem. /limpar apaga a conversa, /sair fecha.\n'))

while (true) {
  let text: string
  try {
    text = (await rl.question('você › ')).trim()
  } catch {
    break // Ctrl+C / Ctrl+D
  }
  if (!text) continue
  if (text === '/sair') break
  if (text === '/limpar') {
    agent.clear()
    console.log(dim('Conversa apagada.\n'))
    continue
  }
  try {
    const answer = await agent.ask(text)
    console.log(`${cyan('kairos ›')} ${answer}\n`)
  } catch (e) {
    console.log(`\x1b[31m${(e as Error).message}\x1b[0m\n`)
  }
}

rl.close()
console.log(dim('Até mais.'))
