# Kairos

Agente de IA pessoal, em português. Inspirado na arquitetura do Horizonte, escrito do zero.

## O que ele já faz

**Parte 1: o loop do agente.** Conversa pelo Groq (grátis) e decide sozinho quando usar uma ferramenta.

**Parte 2: ferramentas e confirmação.**

| Ferramenta | Exemplo de pedido |
|---|---|
| `data_e_hora` | "que dia é hoje?" |
| `previsao_do_tempo` | "vai chover amanhã em Campos?" |
| `pesquisar_web` | "quando lança o próximo GTA?" |
| `ler_pagina` | lê um link dos resultados quando falta um detalhe |
| `abrir_site` | "abre o YouTube" |
| `abrir_aplicativo` | "abre o Ableton", "abre o Discord" |
| `anotar` | "anota nas ideias de beat: boombap com piano" |
| `buscar_notas` | "o que eu anotei sobre estampas?" |
| `status_do_pc` | "como tá a memória do PC?" |
| `energia` ⚠ | "desliga o PC" (pede confirmação) |
| `executar_powershell` ⚠ | "quantos arquivos tem na minha pasta Downloads?" (pede confirmação e mostra o comando) |

As marcadas com ⚠ perguntam **"Posso? (s/n)"** antes de executar. As notas ficam em `Documentos\Kairos\Notas`, em arquivos `.md`.

## Rodar

Requer **Node.js 22.6 ou mais novo** (`node --version`). Não tem dependência para instalar.

1. Crie uma chave grátis em <https://console.groq.com/keys>.
2. Copie `.env.example` para `.env` e cole a chave em `GROQ_API_KEY`.
3. Na pasta do projeto:

```bash
npm start
```

Teste com: "que horas são?", "como está o tempo em Campos?", "abre o YouTube".
Comandos: `/limpar` apaga a conversa, `/sair` fecha.

Opcional, para checar os tipos: `npm install` e depois `npm run typecheck`.

## Rodar no celular Android (Termux)

1. Instale o **Termux** pelo F-Droid (a versão da Play Store está desatualizada).
2. Instale também o app **Termux:API** pelo F-Droid (para o "abrir site" funcionar).
3. No Termux:

```bash
pkg update && pkg install nodejs unzip termux-api
termux-setup-storage
cd ~ && unzip ~/storage/downloads/kairos-parte1.zip && cd kairos
cp .env.example .env && nano .env   # cole a chave, Ctrl+O, Enter, Ctrl+X
npm start
```

## Como funciona

```
você digita ──► agent.ts ──► Groq (conversa + lista de ferramentas)
                  ▲                    │
                  │        texto? ─────┴──► resposta final
                  │        ferramenta?
                  └── resultado ◄── tools.ts executa
```

| Arquivo | O que faz |
|---|---|
| `src/index.ts` | Terminal: lê o que você digita e mostra a resposta |
| `src/agent.ts` | O loop: pergunta à IA, executa ferramentas, repete (até 6 voltas) |
| `src/groq.ts` | Cliente da API do Groq e os tipos das mensagens |
| `src/os.ts` | Ajudantes para rodar programas do Windows com segurança (sem shell) |
| `src/tools/` | As ferramentas, uma área por arquivo |
| `src/tools/index.ts` | A lista de ferramentas ativas |

### Criar uma ferramenta nova

1. Num arquivo de `src/tools/`, escreva com `tool(nome, descrição, parâmetros, obrigatórios, run, confirm?)`.
2. Coloque ela na lista `TOOLS` em `src/tools/index.ts`.
3. Se for arriscada, passe o `confirm`: uma função que devolve `{ title, detail }` quando precisa do "sim".

## Próximas partes

2. ~~Ferramentas e confirmação~~ (feito)
3. Memória: histórico salvo em disco e fatos sobre você
4. Voz: ouvir (Whisper no Groq) e falar
5. Interface desktop (Electron + React) com animação
6. Ferramentas do dia a dia: produção musical, negócios e canal de games
