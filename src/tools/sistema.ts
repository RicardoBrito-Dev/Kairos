// Ações no sistema. As perigosas SEMPRE pedem confirmação (veja o "confirm" de cada uma).

import { freemem, totalmem, cpus, uptime } from 'node:os'
import { isWindows, powershell, run } from '../os.ts'
import { choice, text, tool } from './tool.ts'

export const statusDoPc = tool('status_do_pc', 'Uso de memória RAM, processador e há quanto tempo o PC está ligado.', {}, [], async () => {
  const gb = (n: number) => (n / 1024 ** 3).toFixed(1).replace('.', ',')
  const used = totalmem() - freemem()
  const hours = Math.floor(uptime() / 3600)
  return `RAM: ${gb(used)} de ${gb(totalmem())} GB em uso (${Math.round((used / totalmem()) * 100)}%). Processador: ${cpus()[0]?.model.trim()} com ${cpus().length} núcleos. Ligado há ${hours} h.`
})

const POWER: Record<string, { label: string; file: string; args: string[] }> = {
  bloquear: { label: 'Bloquear o PC', file: 'rundll32.exe', args: ['user32.dll,LockWorkStation'] },
  reiniciar: { label: 'Reiniciar o PC em 60 segundos', file: 'shutdown.exe', args: ['/r', '/t', '60'] },
  desligar: { label: 'Desligar o PC em 60 segundos', file: 'shutdown.exe', args: ['/s', '/t', '60'] },
  cancelar: { label: 'Cancelar o desligamento agendado', file: 'shutdown.exe', args: ['/a'] }
}

export const energia = tool(
  'energia',
  'Bloqueia, reinicia ou desliga o PC, ou cancela um desligamento agendado.',
  { acao: choice('O que fazer', Object.keys(POWER)) },
  ['acao'],
  async ({ acao }) => {
    if (!isWindows) return 'Só funciona no Windows.'
    const p = POWER[String(acao)]
    if (!p) return `Ação desconhecida: ${acao}`
    const r = await run(p.file, p.args)
    return r.ok ? `Feito: ${p.label}.${acao === 'desligar' || acao === 'reiniciar' ? ' Para cancelar, peça "cancela o desligamento".' : ''}` : `Falhou: ${r.output}`
  },
  // Bloquear e cancelar são inofensivos; desligar e reiniciar pedem "sim".
  ({ acao }) => (acao === 'desligar' || acao === 'reiniciar' ? { title: POWER[acao].label } : null)
)

export const executarPowershell = tool(
  'executar_powershell',
  'Roda um comando do PowerShell no PC, só para tarefas no próprio PC que o usuário pediu (contar ou listar arquivos, ver processos, informações do sistema). Nunca use para buscar informação na internet nem para ler arquivos que você não sabe se existem.',
  { comando: text('O comando exato do PowerShell') },
  ['comando'],
  async ({ comando }) => {
    if (!isWindows) return 'Só funciona no Windows.'
    const r = await powershell(String(comando))
    return (r.output || (r.ok ? 'Comando executado (sem saída).' : 'Falhou sem mensagem.')).slice(0, 4000)
  },
  // Qualquer comando pode ser perigoso: sempre pergunta, mostrando o comando.
  ({ comando }) => ({ title: 'Rodar um comando do PowerShell', detail: String(comando) })
)
