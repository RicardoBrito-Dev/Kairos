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
| `lembrar` / `esquecer` / `o_que_sei` | memória sobre você ("esquece tudo" pede confirmação) |
| `status_do_pc` | "como tá a memória do PC?" |
| `energia` ⚠ | "desliga o PC" (pede confirmação) |
| `executar_powershell` ⚠ | "quantos arquivos tem na minha pasta Downloads?" (pede confirmação e mostra o comando) |

**Parte 3: memória.**

- **Continua a conversa** depois de fechar e abrir de novo.
- **Fatos sobre você**: "lembra que eu produzo boombap", "o que você sabe de mim?", "esquece o que eu falei da academia".
- **Aprende sozinho**: a cada 6 conversas, relê o papo e guarda o que vale lembrar (aparece `🧠 aprendi: …`). Para desligar: `KAIROS_AUTO_MEMORY=0` no `.env`.
- Nunca guarda senhas, documentos nem dados bancários.
- Tudo fica em `%APPDATA%\kairos` (`historico.json` e `memoria.json`), **fora do projeto**: nada disso vai para o GitHub.
- Comandos no terminal: `/memoria` mostra o que ele sabe; `/limpar` apaga só a conversa.

**Parte 4: interface.** `npm run app` abre o Kairos numa janela própria (Edge em modo app), com:

- esfera animada que muda com o estado (pronto, pensando, esperando confirmação, respondendo);
- conversa com os passos de cada ferramenta (clique num passo para ver o resultado bruto);
- botões **Sim, pode** / **Não** nas ações arriscadas;
- painel "O que sei sobre você" e aviso quando ele aprende algo sozinho;
- botão "Nova conversa".

**Abas, etapa 1: Globo.** O planeta holográfico (o mesmo visual do horizonte, em three.js): continentes em pontos, costa e fronteiras em neon, atmosfera e estrelas; o lado da noite fica apagado. Arrastar gira como no Google Earth, a roda aproxima indo para onde o cursor está, dois cliques aproximam ali e, no celular, pinça. No Mapa, **Holograma** troca para o mapa escuro bem de perto (ruas e nomes); **Satélite**, **Mapa escuro** e **Ruas** cobrem o planeta com o mapa em blocos. Se o navegador não tiver WebGL2, volta o globo antigo. Dados ao vivo, grátis e sem chave:

| Camada | Fonte | Peça ao Kairos |
|---|---|---|
| Terremotos (24 h) | USGS | "mostra o maior terremoto de hoje", "teve terremoto no Japão?" |
| Estação Espacial | wheretheiss.at | "onde está a ISS agora?" |
| Eventos naturais | NASA EONET | "tem queimada no Brasil?", "algum vulcão ativo?" |
| Aviões do mundo todo | OpenSky (mundo) + adsb.lol / airplanes.live / adsb.fi (região, ao vivo) | "quais aviões estão passando aqui perto?" |
| Rádios do mundo | Radio Browser (sem chave) | "toca uma rádio de jazz", "rádio do Japão", "toca jazz em Paris", "para a rádio" |
| Países | Natural Earth + REST Countries | "mostra o Japão no globo" (contorno, nome em português e ficha) |
| Satélites | CelesTrak (órbitas); posição calculada no próprio Kairos | "onde está o Hubble?", "quando a ISS passa aqui?", "mostra os Starlink" |
| Furacões e ciclones | GDACS (ONU/UE, dados JTWC/NOAA) | "tem furacão agora?" (rota feita, previsão e cone) |
| Lançamentos de foguete | Launch Library 2 (The Space Devs) | "quando é o próximo lançamento da SpaceX?" (com contagem regressiva) |
| Cabos submarinos | Submarine Cable Map (TeleGeography, uso pessoal) | "mostra o cabo EllaLink", "quais cabos chegam em Fortaleza?" |
| Dia e noite | calculado no Kairos | "mostra onde é dia e noite" |
| Mapa nítido de perto | Esri (escuro e satélite), OpenStreetMap (ruas) | escolha em "Mapa" nas camadas; no Automático, luzes da noite de longe e mapa escuro de perto |
| Divisas e nomes de perto | Natural Earth (estados e cidades do mundo) + IBGE (municípios do Brasil) | aproxime: aparecem as divisas e nomes dos estados, depois as cidades e, no Brasil, os municípios |
| Busca de lugar | Photon (OpenStreetMap) | campo de busca nas camadas, ou "me mostra a Avenida Pelinca" |
| Queimadas (24 h) | NASA FIRMS (satélites VIIRS NOAA-20 e NOAA-21) | "tem queimada perto daqui?" (focos agrupados em áreas de ~11 km; com `KAIROS_FIRMS`, a chave grátis da NASA, usa a API) |
| Raios (15 min) | NOAA nowCOAST (rede em solo) | "mostra os raios" (amarelo fraco até magenta forte; melhor cobertura nas Américas) |
| Nuvens | NOAA GMGSI (infravermelho, de hora em hora, dia e noite) | "mostra as nuvens" (aparecem de longe; de perto o mapa entra no lugar) |
| Vento | modelo GFS da NOAA (10 m, grade de 1°) | "como tá o vento aqui?" (linhas correndo no sentido do vento, cor pela força) |
| Oceanos, mares, serras, rios e lagos | Natural Earth (do planeta do horizonte) | aparecem sozinhos conforme aproxima (com a camada Países ligada) |
| Data centers e barragens | OpenStreetMap / Open Infrastructure Map (~5 mil) | ligue a camada e aproxime; clique na lista para a ficha |
| Áreas militares | OpenStreetMap via Overture (~36 mil), do pacote do God's Eye View que o horizonte instala | precisa do horizonte instalado neste PC (ou o caminho do `names.json` em `KAIROS_MILITARES`) |
| Rotas de A até B | OSRM (OpenStreetMap), de carro | "quanto tempo de Campos até Macaé?" ou "🚗 Rota de A até B" nas camadas (distância, tempo sem trânsito e link pro Google Maps com trânsito) |

Funciona por clique (camadas à esquerda, lista à direita, clique para voar até o ponto) e por comando: o Kairos abre a aba e leva a câmera até o lugar. O globo usa a biblioteca globe.gl, carregada da internet; sem internet, as listas continuam funcionando. Para os aviões, ponha sua cidade em `KAIROS_CITY` no `.env`. De longe os aviões do mundo aparecem como pontinhos (atualizam a cada 5 min sem conta no OpenSky, ou a cada 1 min com `OPENSKY_CLIENT_ID`/`OPENSKY_CLIENT_SECRET`); de perto viram desenhos e andam pela velocidade e rumo de cada um.

**Rádios.** Camada "Rádios" no globo (~12 mil rádios com localização; pontinhos de longe, 📻 de perto). Clicou, tocou: o player fica na lateral, com pausar, volume e parar, e continua tocando ao trocar de aba. A lista com localização é baixada uma vez por dia e guardada em `%APPDATA%\kairos\radios.json`.

**TV.** Aba com duas seções:

- **Ao vivo**: canais públicos e gratuitos do mundo todo (lista aberta iptv-org, sem canais adultos), começando pelo Brasil, com filtro por país e categoria e busca. O Kairos testa os links em segundo plano (resultado guardado por 6 h): ponto verde funcionando, vermelho fora; os que funcionam aparecem primeiro e "Só os que funcionam" esconde os outros. Etiquetas "só no país" e "não é 24 h" vêm da própria lista. Canais pagos não existem aqui.
- **Filmes**: no topo, os **canais de filmes 24 h dublados** do Brasil (ex.: canais grátis da Pluto TV), testados como os outros canais; atalhos para serviços grátis e legais com filmes mais novos e brasileiros (Pluto TV, Libreflix, Spcine Play, Itaú Cultural Play), que abrem no navegador; e o acervo em domínio público do Internet Archive, com gêneros, busca, filtro **Em português** (selo PT) e ordem **Mais novos**. Filmes recentes sob demanda, grátis e legais para tocar dentro do Kairos não existem: os estúdios só liberam nos serviços deles.
- O player encaixa na aba e, ao trocar de aba, vai para o canto e continua tocando. Rádio e TV não tocam juntas.
- O vídeo dos canais passa pelo próprio Kairos (muitos canais não liberam o navegador tocar direto), mas só para endereços da lista de canais.
- No chat: "coloca um canal de notícias", "TV do Japão", "um filme de terror", "um filme dublado" (vai para um canal de filmes dublados), "desliga a TV".

**Modo celular.** Botão **📱 Celular** na lateral: ligue "Permitir acesso pelo celular", aponte a câmera do celular para o QR code e pronto (celular no mesmo Wi-Fi do PC). No Chrome do celular, menu ⋮ → "Adicionar à tela inicial" para abrir como app. Tudo funciona, inclusive o que mexe no PC.

- Só existe enquanto estiver ligado, numa porta separada (3738); o endereço do PC (127.0.0.1) continua fechado para a rede.
- Ninguém entra sem parear: o link do QR traz um código que muda toda vez que o Kairos abre; o celular pareado guarda uma sessão de 30 dias. "Desconectar todos os celulares" troca o código e derruba as sessões.
- Ligar, desligar e parear é só pelo PC.
- Na primeira vez, o Windows pode perguntar se o Node.js pode usar a rede: permita em "Redes privadas".
- Fora de casa: com o Tailscale instalado no PC e no celular, aparece também o endereço do Tailscale na janela.

**Meus filmes e torrent (aba TV → 📁 Meus filmes).** Os vídeos das suas pastas tocam no PC, no celular e na TV LG (botão **📺 Na TV**), com legenda `.srt` automática quando tiver um arquivo com o mesmo nome do filme. Ponha as pastas em `KAIROS_FILMES` no `.env` (várias separadas por `;`, ex.: `KAIROS_FILMES=D:\Filmes;E:\Séries`). No chat: "coloca o Nosferatu", "passa o Nosferatu na TV".
Torrent: cole um link magnet (ou de um arquivo .torrent) e o filme começa a tocar enquanto baixa; o que baixa vai para a pasta `Torrents` dentro da primeira pasta de filmes e depois aparece na biblioteca. Na primeira vez, rode `npm install` na pasta do Kairos (instala o pacote `webtorrent`) e reinicie. **Use só conteúdo legal**: filmes em domínio público, Creative Commons (como os da Blender) ou arquivos seus.
Formatos: MP4 toca em todo lugar. MKV e AVI às vezes não tocam no navegador nem na TV (aparecem com a etiqueta do formato); nesse caso, converta para MP4.

**Favoritos.** Estrela ☆ em canais, filmes, rádios (no player e na ficha do globo) e câmeras. Aparecem na seção ⭐ Favoritos da TV, no grupo ⭐ Favoritas das Câmeras e numa lista embaixo do player de rádio (mesmo sem nada tocando). Ficam em `%APPDATA%\kairos\favoritos.json`. No chat: "quais são meus favoritos?", "toca minha rádio favorita", "coloca meu canal favorito".

**Lembretes e alarmes.** "Me lembra às 18h de mandar o beat pro cliente", "me avisa daqui 20 minutos", "me acorda amanhã às 7" (alarme com som até você dispensar), "todo dia às 9 me lembra de postar o corte". Também pelo card **Lembretes e alarmes** no Painel. Na hora aparece um aviso na janela (PC e celular com a página aberta, com botão Adiar 10 min) e uma notificação do Windows. Se o PC estava desligado, avisa quando o Kairos abrir (até 12 h depois). Ficam em `%APPDATA%\kairos\lembretes.json`.

**"Me avisa quando…".** O Kairos fica de olho em algo que muda e avisa no PC e no celular quando acontecer: "me avisa quando o Flamengo fizer gol", "fica de olho no preço do Serum e me avisa se baixar", "me avisa quando o dólar passar de 6 reais", "me avisa quando sair vídeo novo no canal X". De tempos em tempos (padrão 10 min) ele pergunta em silêncio, só com ferramentas de consulta (nada muda na tela), e uma IA pequena compara com a rodada anterior. Com condição, encerra sozinho quando ela acontece. Cada aviso tem prazo (padrão 6 h, até 7 dias) para não gastar a cota do Groq. Aparecem no card **Lembretes e alarmes** (👀), com o ✕ para parar. Ficam em `%APPDATA%\kairos\avisos.json`.

**Contas a pagar (card no Painel).** **📎 Ler boleto**: foto, print ou PDF (o OCR do Windows lê; se não achar a linha, a IA de visão transcreve os números). Ou cole a **linha digitável**. O Kairos confere a linha pelos dígitos verificadores (regras da Febraban): se fechar, valor e vencimento são confiáveis; se não, avisa para conferir no papel. Nada é salvo sem o **Salvar conta**. Avisa na véspera, no dia (com a linha para copiar) e no dia seguinte se ficou em aberto; entra no resumo do dia. Botões: 📋 copiar a linha para pagar no app do banco, ✓ paga, ✕ apagar. No chat: "quais contas vencem essa semana?", "paguei a da Enel", "anota esse boleto: 34191.09123…" (pede confirmação antes de salvar). Ficam só em `%APPDATA%\kairos\contas.json` (o arquivo do boleto não é guardado). Conta de luz/água/telefone não traz o vencimento na linha: informe ao salvar.

**Avisos no celular (opcional, grátis).** Pra receber os lembretes no celular mesmo com o Kairos fechado nele: instale o app **ntfy** (Play Store ou F-Droid), toque em **+** e assine um tópico com um nome difícil de adivinhar (ex.: `kairos-ricardo-8f3k2q`). Ponha o mesmo nome em `KAIROS_NTFY` no `.env` e reinicie. Quem souber o nome do tópico consegue ler os avisos, por isso o nome difícil.

**Resumo do dia.** Botão ☀️ **Resumo do dia** no Painel, ou "me dá o resumo do dia": clima, dólar e euro, lembretes de hoje, jogo do seu time e manchetes. Pode chegar sozinho todo dia: "me manda o resumo todo dia às 7h30" (ou o campo no card de lembretes).

**Futebol.** "Quando é o próximo jogo do Flamengo?", "quanto foi o jogo do Vasco?", "jogos do Brasileirão hoje" (com placar ao vivo). Dados da ESPN, sem chave. Seu time em `KAIROS_TIME` no `.env`.

**Ler a tela.** "O que é esse erro na minha tela?", "lê isso pra mim": o Kairos tira print dos monitores, lê o texto com o OCR do próprio Windows (grafia exata do erro) e um modelo de visão do Groq explica a causa e como resolver. Também tem o botão 📸 ao lado do enviar (conta 3 s pra você deixar na frente o que quer mostrar). Ou tire um print de um pedaço da tela com **Win+Shift+S** e cole na conversa com **Ctrl+V** (ou arraste uma imagem): funciona também no celular, com print do próprio celular. O Kairos escolhe sozinho um modelo de visão disponível na sua conta do Groq (os nomes mudam com o tempo); sem nenhum, responde só pelo texto do OCR.

**Agenda do Google.** No Painel, card **📅 Agenda**: cole o "Endereço secreto no formato iCal" (Google Agenda → Configurações → sua agenda → Integrar agenda). Os compromissos dos próximos 7 dias aparecem no card, entram no resumo do dia e o Kairos avisa antes de cada um (pelo lembrete do próprio evento, ou `KAIROS_AGENDA_AVISO` minutos antes; padrão 15). No chat: "o que tenho hoje?", "qual meu próximo compromisso?", "minha agenda da semana". É só leitura: pra criar evento, use o Google Agenda. O endereço é pessoal e fica só no seu PC (`%APPDATA%\kairos\agenda.json`). Obs.: o Google atualiza esse endereço com algum atraso (às vezes algumas horas).

**Detetive do PC.** "O que aconteceu no PC hoje?", "por que o PC reiniciou de madrugada?", "o PC travou ontem?". Lê os registros do Windows e monta a linha do tempo: ligou, desligou, quem mandou reiniciar (você, um programa ou o Windows Update), desligamentos sem aviso (queda de energia, travamento), tela azul, suspensão, atualizações e programas que travaram, com um palpite da causa.

**Aba Casa: TV LG.** Controle remoto da TV da sala (também pelo celular): ligar/desligar, volume, mudo, setas e OK, voltar, início, pausar, apps (YouTube, Netflix, Globoplay…), HDMI, tocar um vídeo do YouTube na TV pelo nome e mandar mensagem na tela. No chat: "liga a TV", "coloca lofi no YouTube da TV", "abre a Netflix na TV", "muda pra HDMI 2", "abaixa o volume da TV". Na primeira vez, com a TV ligada, clique em **Conectar** e aceite o pedido que aparece na TV. Na TV, ative **LG Connect Apps** e, para ligar pelo Kairos, **Ligar com Wi-Fi** (ou "Mobile TV On"). A chave da TV fica em `%APPDATA%\kairos\tv-lg.json`. Se não funcionar, clique em **Diagnóstico**: ele testa cada etapa e diz onde parou. Se o Kairos não achar a TV, ponha o IP dela em `KAIROS_TV_IP` (na TV: Configurações → Rede → Wi-Fi → Configurações avançadas).

**Controle completo da TV (card da TV → 🎮 Controle completo).** Tela cheia, que no celular vira um controle remoto de verdade: setas e OK grandes, voltar, início, menu, volume, canais, números, botões coloridos, play/pausa. **Touchpad**: arraste para mexer a setinha da TV (como a Magic Remote), toque para clicar, dois dedos ou a roda do mouse para rolar. **Digitar na TV**: abra a busca na TV (Netflix, YouTube…) e escreva aqui; com "enviar enquanto digito" as letras vão na hora. **Apps da TV**: os instalados nela, com ícone. No topo, o que está passando e o volume numa barra. No PC, com o controle aberto, as setas, Enter, Backspace (voltar), + e − e espaço vão para a TV; Esc fecha. No chat: "digita racionais na TV".

**App do Kairos na TV LG (aba Casa → card da TV → 📲 App do Kairos na TV).** Instala o Kairos como app na TV pelo Modo Desenvolvedor da própria LG (o mesmo caminho do Free My TV): sem root e sem mexer no sistema da TV. O app abre o Kairos deste PC pela rede de casa, já conectado (o PC precisa estar ligado com o Kairos aberto). Na TV: instale o app **Developer Mode** na LG Content Store, entre com a conta de desenvolvedor LG (gratuita), ligue **Dev Mode Status** (a TV reinicia) e **Key Server**, e copie a **Passphrase** no Kairos; clique em **Instalar na TV**. Precisa do "Cliente OpenSSH" do Windows (já vem ligado no Windows 10/11; senão: Configurações → Sistema → Recursos opcionais); sem ele, baixe o `.ipk` pelo link e instale com o webOS Dev Manager. O Modo Desenvolvedor da LG expira de tempos em tempos: renove no app Developer Mode. Se o PC mudar de IP, clique em **Atualizar app**. "Desconectar celulares" também desconecta a TV (reinstale para voltar). A chave da TV fica em `%APPDATA%\kairos\tv-dev-key`.

**Aba Casa: encomendas.** Guarde os códigos de rastreio com um nome ("rastreia AA123456789BR, é o tênis"). Com a chave grátis do **17TRACK** o Kairos confere sozinho de 2 em 2 horas e avisa quando o status muda (no PC e, com o ntfy, no celular). Para a chave: crie a conta em 17track.net (área de API), copie a "Access Key" (em Settings → Security) e ponha em `KAIROS_17TRACK` no `.env`. São 100 encomendas por mês de graça. Sem a chave, o Kairos guarda a lista e o "ver no site" abre o rastreio.

**Aba Casa: rede de casa.** "Quem está no meu Wi-Fi?": lista os aparelhos conectados (nome, fabricante, IP), deixa dar apelido ("TV da sala"), liga aparelhos pela rede (Wake-on-LAN) e **bloqueia** um aparelho: o botão 🚫 abre a página do seu roteador e mostra o passo a passo para bloquear pelo MAC (quem tira do Wi-Fi é o roteador). De propósito, o Kairos não usa deauth nem ARP spoofing (ataque de rede, instável e ilegal mesmo na própria rede): só olha a rede e te leva ao roteador.

**Samples.** "Escaneia meus samples em D:\Samples" separa tudo por tipo (kick, snare, 808, hi-hat, loop…) e descobre BPM e tom: pelo nome do arquivo e, nos .wav sem essa informação, ouvindo o áudio (BPM do loop pela duração, tom pelas notas, nota do 808 pelo grave). Depois: "acha um 808 em F", "loop 90 bpm em Lá menor", "mostra esse no Explorer", "organiza meus samples em D:\Samples Organizados" (copia separando por tipo/BPM/tom; os originais não mudam). Ponha a pasta em `KAIROS_SAMPLES` para não precisar dizer.

**Renomear em lote.** "Renomeia os arquivos de D:\Beats tirando o (1) e o _", "numera os arquivos dessa pasta", "renomeia os loops com BPM e tom". Sempre mostra a prévia antes, pede confirmação e dá para desfazer ("desfaz a renomeação"). Não entra em subpastas nem mexe em pastas do sistema.

**Resumo de vídeo.** "Resume esse vídeo: (link do YouTube)": pega a legenda do vídeo e resume com os pontos principais e o minuto de cada um. Bom para tutoriais de produção. Se o vídeo não tiver legenda, resume pelo título e descrição e avisa.

**Rotinas.** Vários comandos com um nome: "cria o modo estúdio: abre o Ableton, toca uma rádio de jazz e coloca lofi no YouTube da TV", depois "roda o modo estúdio" (ou o ▶ no card **Rotinas** do Painel). Também num horário: "todo dia útil às 7h roda: resumo do dia e liga a TV". Por segurança, passo que pede confirmação (desligar o PC, PowerShell) não roda dentro de rotina. Ficam em `%APPDATA%\kairos\rotinas.json`.

**Timer de dormir.** "Desliga a TV e o PC em 40 minutos", "para a rádio em meia hora", ou os botões 15/30/45/60/90 min na aba Casa. Avisa 1 minuto antes, com botão para cancelar. O PC suspende (ou desliga, se você escolher). Se o Kairos for fechado, o timer some junto.

**Aba Conteúdo.** O que está dando resultado no seu nicho e a melhor opção pra você postar. Você escolhe os **temas** (busca no YouTube), as **hashtags** (TikTok e Instagram) e escreve um "sobre você". Depois:
- **Buscar** nos últimos 1, 7, 30 ou 90 dias, em YouTube, TikTok e Instagram;
- **Filtros** na hora: formato (curtos, vídeos longos, fotos/carrosséis), idioma (só português), rede, mínimo de views, tirar palavras, e ordenar por **crescendo mais rápido** (views por dia), mais vistos ou mais engajamento;
- **Achar a melhor opção**: a IA lê o que passou nos filtros e devolve a **melhor aposta pra você agora** (com o porquê, gancho, roteiro e legenda), os formatos que mais dão resultado e outras ideias. Salve as boas na ☆.

No chat: "o que está dando view no meu nicho?", "qual o melhor reels pra eu fazer essa semana pra vender beats?".

YouTube funciona sem nada (com `YOUTUBE_KEY` fica mais preciso). **TikTok e Instagram** não liberam esses números de graça: o Kairos usa o **Apify**, um serviço que lê os dados públicos deles. Crie uma conta grátis em apify.com, copie o token (Settings → API & Integrations) e ponha em `KAIROS_APIFY` no `.env`. A conta grátis vem com um crédito mensal, e cada busca gasta um pouco (os resultados ficam guardados por 12 h pra economizar). Sem o token, a aba mostra links pra abrir as hashtags no TikTok, no Instagram e no Creative Center do TikTok.

**Xeque Mate (pelo chat).** Pedidos, estoque, ideias de estampa e legendas continuam funcionando pelo chat ("anota um pedido do Lucas…", "vendi 2 G da Rei Caído"). Ficam em `%APPDATA%\kairos\xequemate.json`.

**Abas, etapa 2: Painel do dia e Notas.**

- **Painel**: saudação, clima com previsão de 5 dias (Open-Meteo), dólar, euro, bitcoin e ethereum (AwesomeAPI), card **Seu PC** (atualiza a cada 5 s: processador, memória, temperatura do processador (exata com o LibreHardwareMonitor aberto, aproximada sem ele), placa de vídeo NVIDIA com VRAM e temperatura, discos, apps que mais usam memória, rede, bateria e sistema), e as manchetes do Brasil (Google Notícias). Card **Mapa do tempo** com o mapa animado do Windy (vento, chuva, nuvens, temperatura, radar), centrado na sua cidade; dá para esconder. Atualiza sozinho a cada 2 min. No chat: "mostra o mapa de chuva", "como tá o PC?", "quanto tá o dólar?", "quais as notícias?", "notícias do Flamengo".
- **Notas**: lista com busca, editor que salva sozinho (ou `Ctrl+S`), prévia formatada (títulos, listas, negrito, caixinhas `- [ ]`), nova nota e apagar (pede um segundo clique). São os mesmos arquivos que o Kairos anota em `Documentos\Kairos\Notas`.

**Abas, etapa 3: Câmeras ao vivo.**

- Câmeras públicas de **Campos dos Goytacazes** (Censanet: Pelinca, Ponte da Lapa, 28 de Março…), já incluídas.
- **Minhas câmeras**: cole o link de uma live do YouTube, de um vídeo MJPEG, de uma foto JPG que se atualiza ou de um vídeo `.m3u8`. Ficam salvas em `%APPDATA%\kairos\cameras.json`.
- Mosaico 2×2, 3×3 ou 4×4 com busca e páginas; no mosaico as câmeras de Campos mostram uma foto que se renova a cada 4 s (o navegador só abre 6 vídeos por site ao mesmo tempo) e, clicando, o vídeo ao vivo em tela grande (`Esc` fecha).
- **Mundo**: busca por país ou cidade. Primeiro vêm as **lives do YouTube** (vídeo ao vivo de verdade; precisa de `YOUTUBE_KEY`, grátis no Google Cloud com a "YouTube Data API v3" ativada), depois as **fotos do Windy** (dezenas de milhares de câmeras que se atualizam a cada poucos minutos, marcadas como FOTO), e a camada "Câmeras do mundo" no globo (📷). Precisa da chave grátis em api.windy.com/keys (Webcams API) no `.env` como `WINDY_KEY`. No plano grátis os links das imagens vencem em 10 min, então a lista é renovada sozinha.
- No chat: "abre as câmeras de Campos", "mostra a câmera da Pelinca", "câmeras do Japão", "câmeras de Paris".

A página só aceita conexões do próprio PC e usa um token aleatório a cada vez que abre, então outros sites não conseguem mandar comandos para o Kairos.

As marcadas com ⚠ perguntam **"Posso? (s/n)"** antes de executar. As notas ficam em `Documentos\Kairos\Notas`, em arquivos `.md`.

## Rodar

Requer **Node.js 22.6 ou mais novo** (`node --version`). Não tem dependência para instalar.

1. Crie uma chave grátis em <https://console.groq.com/keys>.
2. Copie `.env.example` para `.env` e cole a chave em `GROQ_API_KEY`.
3. Na pasta do projeto:

```bash
npm run app     # com interface (janela própria)
npm start       # no terminal
```

Teste com: "que horas são?", "como está o tempo em Campos?", "abre o YouTube".
Comandos: `/limpar` apaga a conversa, `/sair` fecha.

Opcional, para checar os tipos: `npm install` e depois `npm run typecheck`.

### Abrir pelo ícone (sem terminal)

Uma vez só, na pasta do Kairos:

```powershell
npm run atalho
```

Isso cria o ícone do **Kairos** na Área de Trabalho e no Menu Iniciar. Clicou, abriu, sem a janela preta do terminal. Se o Kairos já estiver rodando, o ícone só abre a janela de novo.

- **Fechar a janela** só esconde: o Kairos continua rodando (lembretes, celular e TV seguem funcionando).
- **Fechar de vez**: botão **⏻** no canto de baixo da janela.
- **Ligar junto com o Windows**, em segundo plano: `npm run atalho:windows`. Depois é só clicar no ícone quando quiser ver a janela.
- **Tirar os atalhos**: `npm run atalho:remover`.
- Se algo der errado sem o terminal, o que ele escreveria fica em `%APPDATA%\kairos\kairos.log`.

### Atualizações

O Kairos confere o GitHub a cada 30 min (com o login do git deste PC, o mesmo do `git pull`). Quando tem versão nova, aparece uma notificação do Windows e uma faixa no topo da janela com o que mudou. **Atualizar agora** faz o `git pull`, instala dependências se precisar e reabre o Kairos (a janela recarrega sozinha). Depois de atualizar, a faixa ✨ mostra as novidades. Se algum arquivo do Kairos foi mexido à mão na pasta, ele não atualiza sozinho e avisa para usar o `git pull` no terminal.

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
| `src/server.ts` | Interface: servidor local que liga a página ao agente |
| `src/web/` | A página (HTML, CSS, a esfera e o globo em JavaScript) |
| `src/geo.ts` | Dados ao vivo do globo (USGS, ISS, NASA, aviões) |
| `src/earth.ts` | Queimadas, raios, nuvens, vento (GRIB2 do GFS) e rotas |
| `src/watchers.ts` | "Me avisa quando…" (consulta em silêncio + juiz) |
| `src/boleto.ts`, `src/bills.ts` | Leitura e conferência de boleto; contas a pagar |
| `src/updates.ts` | Aviso de atualização e atualizar com um clique |
| `src/lgtv.ts`, `src/ws.ts` | TV LG (protocolo SSAP) e o cliente WebSocket sem pacotes |
| `src/tvapp.ts` | App do Kairos na TV LG: monta o `.ipk` e instala pelo Modo Desenvolvedor |
| `src/space.ts` | Satélites, furacões, foguetes, cabos e busca de lugar (guardados em `%APPDATA%\kairos\cache`) |
| `src/ui.ts` | Ponte para as ferramentas mexerem na tela |
| `src/mobile.ts` | Modo celular: pareamento por QR, sessões, endereços na rede |
| `src/agent.ts` | O loop: pergunta à IA, executa ferramentas, repete (até 6 voltas) |
| `src/groq.ts` | Cliente da API do Groq e os tipos das mensagens |
| `src/memory.ts` | Histórico e fatos salvos em disco, e o aprendizado automático |
| `src/os.ts` | Ajudantes para rodar programas do Windows com segurança (sem shell) |
| `src/tools/` | As ferramentas, uma área por arquivo |
| `src/tools/index.ts` | A lista de ferramentas ativas |

### Criar uma ferramenta nova

1. Num arquivo de `src/tools/`, escreva com `tool(nome, descrição, parâmetros, obrigatórios, run, confirm?)`.
2. Coloque ela na lista `TOOLS` em `src/tools/index.ts`.
3. Se for arriscada, passe o `confirm`: uma função que devolve `{ title, detail }` quando precisa do "sim".

## Próximas partes

2. ~~Ferramentas e confirmação~~ (feito)
3. ~~Memória~~ (feito)
4. Voz: ouvir (Whisper no Groq) e falar
5. ~~Interface~~ (feito; Electron com bandeja e atalho global fica para depois)
6. Abas: ~~Globo~~ · ~~Painel do dia e Notas~~ · ~~Câmeras ao vivo~~ · ~~TV~~ (feito) · ~~Conteúdo~~ · Dia a dia (música, canal)
7. Voz e Electron (bandeja e atalho global)

## Créditos

- O pedido de pareamento da TV LG (manifesto e assinatura públicos do app de controle da LG) foi copiado da biblioteca [aiowebostv](https://github.com/home-assistant-libs/aiowebostv), licença Apache 2.0.
- A tabela de fabricantes pelo MAC (`src/oui.json`) vem do registro público do IEEE, no formato usado pelo Horizonte.
- Cabos submarinos: TeleGeography (CC BY-NC-SA, uso pessoal). Satélites: CelesTrak. Furacões: GDACS. Foguetes: The Space Devs. Busca de lugar: Photon/OpenStreetMap. Futebol: ESPN.
