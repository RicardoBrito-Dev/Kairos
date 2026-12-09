# Backlog do Kairos

Ideias combinadas para depois. Marcar `[x]` ao terminar.

## Para fazer mais pra frente

- [ ] **Conta grátis no OpenSky**: criar em opensky-network.org (Account > API client) e colocar
      `OPENSKY_CLIENT_ID` e `OPENSKY_CLIENT_SECRET` no `.env`. Os aviões do mundo passam a
      atualizar a cada 1 min (sem conta: a cada 5 min, 400 créditos por dia).
- [ ] **Chave grátis do Windy**: criar em api.windy.com/keys (Webcams API) e colocar `WINDY_KEY` no `.env`
      para as câmeras do mundo todo funcionarem.
- [ ] **Chave grátis do YouTube**: Google Cloud Console > criar projeto > ativar "YouTube Data API v3" >
      Credenciais > Criar chave de API; colocar `YOUTUBE_KEY` no `.env` (vídeo ao vivo do mundo todo).
- [ ] **Tailscale** (usar o Kairos no celular fora de casa): instalar no PC e no celular com a mesma conta;
      a janela 📱 Celular passa a mostrar o endereço do Tailscale. Grátis e sem abrir portas no roteador.
- [ ] **Servidor híbrido** (projeto maior): Kairos num servidor na nuvem (Docker numa VPS) + um "agente" no PC
      que se conecta a ele e executa as ações do PC. Acesso de qualquer lugar sem depender de VPN; exige login
      com senha forte e HTTPS.
- [ ] **Voz**: o Kairos falar as respostas (vozes pt-BR do Windows) e ouvir pelo microfone
      (Whisper no Groq). Esperando ter microfone.
- [ ] **Electron**: ícone na bandeja e atalho global (ex.: `Ctrl+Alt+K`) para chamar o Kairos
      de qualquer lugar.
- [ ] **Desempenho do globo**: conferir se fica pesado com milhares de aviões e todas as camadas
      ligadas; se ficar, reduzir os pontinhos de longe.

## Próximas etapas das abas

- [x] Globo: terremotos, ISS, eventos da NASA, aviões do mundo todo, países com ficha
- [x] Painel do dia: clima, dólar e bitcoin, notícias, status do PC
- [x] Notas: ver e editar as notas que o Kairos anota
- [x] Câmeras ao vivo (Campos + minhas câmeras)
- [ ] Mais fontes de câmeras: estradas (concessionárias), outras cidades, lives fixas do YouTube por cidade
- [ ] Dia a dia: música (Ableton), vendas da Xeque Mate, cortes do canal

## Trazidos do horizonte (v0.27.0)

- [x] Globo: queimadas, raios, nuvens, vento animado e rotas de A até B
- [x] "Me avisa quando…"
- [x] Contas a pagar (boleto por foto, PDF ou linha digitável)
- [x] Aviso de atualização com um clique
- [ ] Celular como webcam do Kairos (mais pra frente)
- [ ] Do horizonte, ainda não trazidos: navios ao vivo (AISStream, chave grátis), imagem de satélite recente (NASA GIBS), relevo 3D de perto, gravar lives (yt-dlp), galeria de prints, ditado e voz

## Planeta do horizonte no Kairos (cópia completa, por etapas)

- [x] Etapa 1 (v0.28.0): planeta holográfico em three.js (pontos, costa e fronteiras, atmosfera, estrelas, brilho, noite apagada), arrastar estilo Google Earth, roda indo para o cursor, pinça no celular; todas as camadas do Kairos desenhadas nele; mapa em blocos (satélite, escuro, ruas) por cima
- [x] Etapa 2 (v0.29.0): nomes de oceanos, mares, serras e regiões naturais por altura; rios e lagos de perto
- [ ] Etapa 2b: ficha dos rios e lagos ao clicar; divisas finas (10 m) de perto; nomes dos países escritos na superfície
- [x] Etapa 3 (v0.29.0): data centers, barragens (OpenStreetMap) e áreas militares (do pacote GEV que o horizonte instala), com ficha
- [ ] Etapa 4: ruas, bairros e lugares de perto (OpenFreeMap), clique no chão = endereço
- [ ] Etapa 5: mira com card (como no horizonte), satélites nas órbitas comprimidas, abertura com voo pelo sistema solar

## App do Kairos para a TV LG (webOS)

- [x] Versão do Kairos como app na TV (v0.26.0): `.ipk` montado pelo próprio Kairos e instalado pelo Modo Desenvolvedor, abrindo o Kairos do PC já conectado.
- [ ] Apontar o app da TV para o celular-servidor (quando existir), para funcionar com o PC desligado.
- [ ] Tela pensada para o controle remoto (navegação por setas, botões grandes): TV ao vivo, meus filmes/torrent, rádio, câmeras, globo, resumo do dia e lembretes na tela.
- [ ] Pareamento como o do celular (QR/código) e falar com o Kairos pelo microfone do controle (Magic Remote), quando a parte de voz estiver pronta.
- [ ] Instalação: modo desenvolvedor da LG (a sessão expira e precisa ser renovada de tempos em tempos) ou Homebrew Channel.
