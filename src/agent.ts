// O coração do Kairos: o loop do agente.
//
//   1. Manda a conversa + a lista de ferramentas para a IA.
//   2. Se a IA respondeu com texto, acabou: esse texto é a resposta.
//   3. Se pediu ferramentas, executa cada uma (pedindo "sim" antes das arriscadas),
//      devolve o resultado e volta ao passo 1.
//
// Tem um limite de voltas para nunca ficar preso num loop infinito.

import { chat, type Message } from './groq.ts'
import { findTool, TOOLS, type Confirmation } from './tools/index.ts'
import { notesDir } from './tools/notas.ts'
import { appendHistory, clearHistory, loadFacts, loadHistory, maybeLearn } from './memory.ts'

const MAX_ROUNDS = 6
/** Mesma ferramenta no mesmo pedido: depois disso, a IA tem que responder com o que já tem. */
const MAX_CALLS_PER_TOOL = 3
/** Quantas mensagens antigas (pergunta e resposta) vão junto como contexto. */
const CONTEXT_MESSAGES = 16

function systemPrompt(): string {
  const user = process.env.KAIROS_USER?.trim()
  const city = process.env.KAIROS_CITY?.trim()
  const facts = loadFacts()
  return [
    `Você é o Kairos, assistente pessoal${user ? ` de ${user}` : ''}, rodando no PC dele (Windows).`,
    'Responda sempre em português do Brasil, de forma curta e natural.',
    'Texto puro: sem Markdown (nada de ** ou #) e sem emojis.',
    'Não termine oferecendo mais ajuda ("se quiser…", "é só dizer"), a não ser que exista uma próxima ação óbvia.',
    'Use as ferramentas para agir e para todo dado que muda (hora, clima, notícias, preços); nunca invente.',
    'Nunca diga que fez algo se a ferramenta não confirmou.',
    'Ações arriscadas (desligar, reiniciar, comandos do PowerShell) pedem confirmação ao usuário automaticamente: só chame a ferramenta, não pergunte antes.',
    'Se o usuário recusar uma ação, não tente de novo de outro jeito.',
    'Para informação da internet: pesquisar_web e, se faltar o detalhe, ler_pagina num dos links. Se mesmo assim não achar, diga que não encontrou; nunca invente arquivos, caminhos ou comandos.',
    'Terremotos, Estação Espacial (ISS), queimadas/tempestades/vulcões (eventos da NASA), aviões no céu, satélites, furacões, lançamentos de foguete, cabos submarinos, dia/noite ou "mostra tal lugar no globo": use globo, nunca pesquisar_web.',
    'Lembrete ou alarme com horário ("me lembra às 18h de…", "me avisa daqui 20 min", "me acorda às 7"): lembretes. Resumo do dia/briefing: resumo_do_dia.',
    '"Me avisa quando…" algo mudar ou acontecer (gol, preço, vídeo novo, notícia), "fica de olho em…": me_avisa_quando. Lembrete num horário fixo é lembretes.',
    'Contas a pagar, boletos, "paguei a conta de…", "o que vence essa semana": contas_a_pagar.',
    'Rota, caminho ou distância de carro entre dois lugares ("como chego em…", "quanto tempo até…"): globo com acao rota. Queimadas, raios, nuvens e vento no mapa: globo.',
    'Futebol (próximo jogo, resultado, jogos de hoje): futebol, antes de pesquisar_web.',
    'Compromissos, agenda, "o que tenho hoje/amanhã": agenda. Algo na tela do PC ("esse erro", "o que está aparecendo", "lê isso pra mim"): ler_tela.',
    'O que aconteceu com o PC (por que reiniciou, desligou sozinho, travou, tela azul): detetive_do_pc.',
    'TV LG da sala (ligar, volume, abrir YouTube/Netflix nela, tocar vídeo na TV, HDMI, botões): tv_lg. A ferramenta tv é a aba TV do Kairos (canais e filmes na tela do PC).',
    'Encomendas e códigos de rastreio: encomendas. Aparelhos no Wi-Fi, ligar aparelho pela rede: rede_de_casa.',
    'Rotina ("modo estúdio", "roda a rotina X", "cria uma rotina que…"): rotinas. Desligar TV/PC/rádio daqui a X minutos: timer_de_dormir.',
    'Marca Xeque Mate / XM (pedidos, estoque de camisetas, ideias de estampa, legenda de post): xeque_mate.',
    'O que está dando visualização no nicho do usuário, ideias de reels/shorts/posts, tendências de conteúdo: conteudo.',
    'Samples, drumkits, achar 808/loop por BPM ou tom: samples. Renomear vários arquivos: renomear_arquivos (prévia antes). Resumir vídeo do YouTube: resumir_video.',
    'Favoritos ("meu canal favorito", "minha rádio favorita", "meus favoritos"): favoritos.',
    'TV ao vivo e filmes grátis ("coloca um canal de notícias", "um filme de terror", "desliga a TV"): tv. Filme da pasta do usuário ("coloca meu filme X", "passa X na TV"): tv com acao meu_filme.',
    'Rádio ("toca uma rádio de jazz", "rádio do Japão", "para a rádio"): radio.',
    'Câmeras ao vivo ("abre as câmeras", "mostra a Pelinca"): cameras.',
    'Dólar, euro, bitcoin: cotacoes. Notícias e manchetes: ultimas_noticias (antes de pesquisar_web).',
    `As notas ficam em ${notesDir()}.`,
    city ? `A cidade padrão do usuário é ${city}.` : '',
    'Fato sobre o usuário para guardar ("lembra que eu…", "guarda que meu…"): lembrar; para esquecer, esquecer; "o que você sabe de mim", o_que_sei. Com horário é lembrete (lembretes), não lembrar.',
    facts.length ? `O que você sabe sobre o usuário (use com naturalidade quando ajudar, sem listar nem anunciar que lembrou):\n- ${facts.join('\n- ')}` : '',
    `Agora é ${new Date().toLocaleString('pt-BR', { dateStyle: 'full', timeStyle: 'short' })} (${new Date().toLocaleDateString('sv-SE')}).`,
    `Seu conhecimento de treino é mais antigo que a data de hoje. Para "último", "atual", "mais recente" ou "este ano", considere que estamos em ${new Date().getFullYear()}: pesquise sem colocar um ano antigo na consulta e confie nos resultados mais novos, não na sua memória.`
  ]
    .filter(Boolean)
    .join('\n')
}

export interface AgentOptions {
  /** Avisa cada ferramenta usada (o terminal mostra a linha ⚙). */
  onStep?: (event: { tool: string; args: Record<string, any>; result: string }) => void
  /** Pergunta ao usuário se pode executar uma ação arriscada. Sem isso, nada arriscado roda. */
  onConfirm?: (confirmation: Confirmation) => Promise<boolean>
  /** Avisa quando o aprendizado automático guardou fatos novos. */
  onLearn?: (facts: string[]) => void
}

export class Agent {
  /**
   * Só perguntas e respostas finais: os resultados brutos das ferramentas não ficam (economiza tokens).
   * Começa com a conversa salva em disco, para continuar de onde parou.
   */
  private history: Message[] = loadHistory()
  private options: AgentOptions

  constructor(options: AgentOptions = {}) {
    this.options = options
  }

  async ask(text: string): Promise<string> {
    const messages: Message[] = [
      { role: 'system', content: systemPrompt() },
      ...this.history.slice(-CONTEXT_MESSAGES),
      { role: 'user', content: text }
    ]
    const tools = TOOLS.map((t) => t.spec)
    const calls = new Map<string, number>()
    /** Chamadas já feitas neste pedido (nome + argumentos): a mesma de novo não roda. */
    const done = new Set<string>()

    for (let round = 0; round < MAX_ROUNDS; round++) {
      const reply = await chat(messages, tools)

      // A IA respondeu com texto: fim.
      if (!reply.tool_calls) {
        return this.remember(text, reply.content?.trim() || 'Pronto.')
      }

      // A IA pediu ferramentas: o pedido entra na conversa e cada resultado volta para ela.
      messages.push({ role: 'assistant', content: reply.content, tool_calls: reply.tool_calls })
      for (const call of reply.tool_calls) {
        const count = (calls.get(call.function.name) ?? 0) + 1
        calls.set(call.function.name, count)
        const key = `${call.function.name} ${call.function.arguments}`
        const result = done.has(key)
          ? 'Você já fez exatamente esta chamada neste pedido e o resultado está acima. Não repita: responda agora com o que já tem.'
          : count > MAX_CALLS_PER_TOOL
            ? `Você já usou ${call.function.name} ${MAX_CALLS_PER_TOOL} vezes neste pedido. Não chame de novo: responda agora com o que já tem.`
            : await this.runTool(call.function.name, call.function.arguments)
        done.add(key)
        messages.push({ role: 'tool', tool_call_id: call.id, content: result })
      }
    }

    // Acabaram as voltas: pede uma resposta final, sem ferramentas, com o que juntou até aqui.
    const last = await chat([...messages, { role: 'user', content: 'Responda agora, em poucas frases, com o que você conseguiu. Se não conseguiu, diga isso.' }], [])
    return this.remember(text, last.content?.trim() || 'Não consegui concluir. Pode reformular o pedido?')
  }

  /** Guarda uma troca feita fora do agente (ex.: leitura de imagem) na mesma conversa. */
  record(question: string, answer: string): string {
    return this.remember(question, answer)
  }

  /** Guarda a troca na conversa (memória e disco) e, de vez em quando, aprende fatos novos. */
  private remember(question: string, answer: string): string {
    this.history.push({ role: 'user', content: question }, { role: 'assistant', content: answer })
    this.history = this.history.slice(-CONTEXT_MESSAGES * 2)
    appendHistory(question, answer)
    // Em segundo plano: não atrasa a resposta.
    void maybeLearn().then((facts) => facts.length && this.options.onLearn?.(facts))
    return answer
  }

  private async runTool(name: string, rawArgs: string): Promise<string> {
    const tool = findTool(name)
    if (!tool) return `Ferramenta desconhecida: ${name}`
    let args: Record<string, any> = {}
    try {
      args = JSON.parse(rawArgs || '{}') ?? {}
    } catch {
      /* argumentos quebrados: segue com nenhum */
    }

    // Ação arriscada: só segue com o "sim" do usuário.
    const confirmation = tool.confirm?.(args)
    if (confirmation) {
      const approved = this.options.onConfirm ? await this.options.onConfirm(confirmation) : false
      if (!approved) {
        const result = 'O usuário NÃO autorizou esta ação. Nada foi feito. Avise que cancelou e não tente de novo.'
        this.options.onStep?.({ tool: name, args, result: 'cancelado pelo usuário' })
        return result
      }
    }

    let result: string
    try {
      result = await tool.run(args)
    } catch (e) {
      // O erro vira resultado: a IA lê e explica para o usuário, em vez de o programa cair.
      result = `A ferramenta falhou: ${(e as Error).message}`
    }
    this.options.onStep?.({ tool: name, args, result })
    return result
  }

  /** Apaga a conversa (os fatos guardados continuam). */
  clear(): void {
    this.history = []
    clearHistory()
  }
}
