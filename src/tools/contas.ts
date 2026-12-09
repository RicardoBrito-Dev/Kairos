// Contas a pagar pelo chat: "quais contas vencem essa semana?", "paguei a da Enel",
// "anota esse boleto: 34191.09123 …". Foto ou PDF do boleto: pelo card Contas a pagar (Painel).

import { lerLinha } from '../boleto.ts'
import { describeConta, findContas, fmtData, fmtReais, markPaid, openContas, readLine, removeConta, saveReading } from '../bills.ts'
import { choice, text, tool } from './tool.ts'

export const contas = tool(
  'contas_a_pagar',
  'Contas a pagar (boletos): listar as abertas e o que vence logo, marcar como paga, apagar, ou adicionar pela linha digitável que o usuário colou ou ditou (o Kairos confere os dígitos e tira valor e vencimento). Foto ou PDF de boleto: diga para usar o botão "Ler boleto" no card Contas a pagar, no Painel.',
  {
    acao: choice('O que fazer', ['listar', 'pagar', 'desmarcar_paga', 'apagar', 'adicionar']),
    conta: text('pagar, desmarcar_paga, apagar: trecho do nome de quem cobra ("Enel", "aluguel").'),
    linha: text('adicionar: a linha digitável (47 ou 48 números) ou o código de barras (44), como o usuário mandou.'),
    nome: text('adicionar, opcional: de quem é a conta ("luz", "internet", "aluguel").'),
    vencimento: text('adicionar, opcional: AAAA-MM-DD (conta de luz/água/telefone não traz o vencimento na linha).')
  },
  ['acao'],
  async ({ acao, conta, linha, nome, vencimento }) => {
    if (acao === 'listar') {
      const open = openContas()
      if (!open.length) return 'Nenhuma conta em aberto.'
      const total = open.reduce((s, c) => s + (c.valor ?? 0), 0)
      return `Contas em aberto (${open.length}, total ${fmtReais(total)}):\n${open.map((c) => `- ${describeConta(c)}`).join('\n')}`
    }
    if (acao === 'pagar' || acao === 'desmarcar_paga' || acao === 'apagar') {
      const found = findContas(String(conta ?? ''), acao === 'pagar')
      if (!found.length) return 'Não achei essa conta. Use listar para ver as que existem.'
      if (found.length > 1 && String(conta ?? '').trim()) return `Achei ${found.length}: ${found.map(describeConta).join('; ')}. Pergunte qual.`
      const c = found[0]
      if (acao === 'apagar') {
        removeConta(c.id)
        return `Apaguei a conta: ${describeConta(c)}.`
      }
      const done = markPaid(c.id, acao === 'pagar')
      return done ? `${acao === 'pagar' ? 'Marquei como paga' : 'Voltou para em aberto'}: ${done.beneficiario}, ${fmtReais(done.valor)}.` : 'Não consegui marcar.'
    }
    const l = readLine(String(linha ?? ''), String(nome ?? ''))
    const c = saveReading(l.id, { vencimento: String(vencimento ?? '').trim() || undefined })
    return `Conta salva: ${describeConta(c)}.${l.conferido ? ' A linha conferiu nos dígitos.' : ' ATENÇÃO: a linha não conferiu nos dígitos, confira o número.'}${c.vencimento ? ' Aviso na véspera e no dia.' : ' Sem vencimento: não vou conseguir avisar.'}`
  },
  // Salvar uma conta só depois do "sim", mostrando o que foi lido.
  ({ acao, linha, nome, vencimento }) => {
    if (acao !== 'adicionar') return null
    const l = lerLinha(String(linha ?? ''))
    if (!l) return null
    const venc = String(vencimento ?? '').trim() || l.vencimento
    return {
      title: `Salvar conta: ${String(nome ?? '').trim() || l.origem || 'boleto'}, ${fmtReais(l.valor)}, vence ${fmtData(venc)}?`,
      detail: `${l.linhaFormatada}${l.conferido ? ' · conferida' : ' · NÃO conferiu nos dígitos'}`
    }
  }
)
