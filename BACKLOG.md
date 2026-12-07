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
