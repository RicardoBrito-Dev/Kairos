// Aba TV: canais ao vivo (iptv-org) e filmes grátis (Internet Archive).
//
// O player (#tv-stage) é um só e fica fora das abas: na aba TV ele se encaixa no espaço
// reservado (#tv-dock); fora dela, vira uma janelinha no canto e continua tocando.
// Assim o vídeo nunca é recriado ao trocar de aba.

;(() => {
  const $ = (id) => document.getElementById(id)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const api = (path) => window.KairosApi(path).then((r) => r.json())
  const TOKEN = document.querySelector('meta[name="kairos-token"]').content
  const HLS_LIB = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js'
  const regionNames = (() => {
    try {
      return new Intl.DisplayNames(['pt-BR'], { type: 'region' })
    } catch {
      return null
    }
  })()
  const countryName = (cc) => {
    try {
      return regionNames?.of(cc) ?? cc
    } catch {
      return cc
    }
  }

  const state = {
    section: 'aovivo',
    country: 'BR',
    category: 'all',
    q: '',
    channels: [],
    total: 0,
    filtersLoaded: false,
    genre: 'todos',
    movieQ: '',
    moviePt: false,
    movieOrder: 'vistos',
    movieChannels: null,
    movies: [],
    moviePage: 1,
    playing: null, // { kind: 'channel'|'movie', item }
    mini: false,
    active: false,
    offline: new Set(),
    onlyOk: true
  }
  try {
    state.onlyOk = localStorage.getItem('kairos.tvOnlyOk') !== '0'
  } catch {
    /* padrão: só os que funcionam */
  }
  let statusTimer = null

  let hls = null
  let video = null

  // -------------------------------------------------------------------------
  // Player (palco único)
  // -------------------------------------------------------------------------

  const stage = $('tv-stage')

  /** Encaixa o palco no espaço da aba (ou no canto, se estiver em mini). */
  function placeStage() {
    if (!state.playing) {
      stage.hidden = true
      return
    }
    stage.hidden = false
    const docked = state.active && !state.mini
    stage.classList.toggle('mini', !docked)
    $('tv-dock').classList.toggle('in-use', docked)
    if (docked) {
      const r = $('tv-dock').getBoundingClientRect()
      Object.assign(stage.style, { top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px` })
    } else Object.assign(stage.style, { top: '', left: '', width: '', height: '' })
  }

  new ResizeObserver(placeStage).observe($('tv-dock'))
  window.addEventListener('resize', placeStage)

  function clearMedia() {
    hls?.destroy()
    hls = null
    if (video) {
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
    video = null
    $('tv-media').innerHTML = ''
  }

  function setInfo(title, sub) {
    $('tv-title').textContent = title
    $('tv-sub').textContent = sub
    // Estrela do que está tocando agora.
    const slot = $('tv-fav')
    slot.innerHTML = ''
    const p = state.playing
    if (p && p.kind !== 'local' && window.KairosFavs) slot.append(window.KairosFavs.star(p.kind === 'channel' ? 'canal' : 'filme', p.item, p.kind === 'channel' ? p.item.name : p.item.title))
  }

  function loadHls() {
    if (window.Hls) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = HLS_LIB
      s.onload = resolve
      s.onerror = () => reject(new Error('não consegui carregar o player de vídeo (sem internet?)'))
      document.head.append(s)
    })
  }

  const relay = (url) => `/api/tv/repasse?u=${encodeURIComponent(url)}&token=${TOKEN}`

  /** Tenta os links do canal em ordem; se um não abrir, vai para o próximo. */
  async function playChannel(channel) {
    $('tv-cast').hidden = true
    // Parar a rádio, para não tocarem as duas juntas.
    window.KairosRadio?.stop()
    clearMedia()
    state.playing = { kind: 'channel', item: channel }
    setInfo(channel.name, [countryName(channel.country), channel.categories.map((c) => window.KairosTvCategories?.[c] ?? c).join(', ')].filter(Boolean).join(' · '))
    placeStage()
    video = document.createElement('video')
    video.controls = true
    video.autoplay = true
    video.playsInline = true
    $('tv-media').append(video)
    $('tv-status').textContent = 'Conectando…'
    for (const [i, stream] of channel.streams.entries()) {
      if (state.playing?.item !== channel) return
      $('tv-status').textContent = channel.streams.length > 1 ? `Conectando (link ${i + 1} de ${channel.streams.length})…` : 'Conectando…'
      const ok = await tryStream(stream.url)
      if (ok) {
        if (!video.muted) $('tv-status').textContent = ''
        state.offline.delete(channel.id)
        return
      }
    }
    if (state.playing?.item !== channel) return
    state.offline.add(channel.id)
    $('tv-status').textContent = 'Esse canal está fora do ar agora. Escolha outro.'
    document.querySelector(`.tv-card[data-id="${CSS.escape(channel.id)}"]`)?.classList.add('offline')
  }

  /** Um link: HLS (hls.js, ou o do próprio navegador) ou vídeo direto. Resolve true se tocou. */
  async function tryStream(url) {
    const isHls = /\.m3u8(\?|$)/i.test(url) || !/\.(mp4|webm|ts|mkv)(\?|$)/i.test(url)
    // O hls.js só é baixado quando precisa (canal em HLS).
    if (isHls && !window.Hls) await loadHls().catch(() => {})
    return new Promise((resolve) => {
      hls?.destroy()
      hls = null
      let done = false
      const finish = (ok) => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(ok)
      }
      const timer = setTimeout(() => finish(false), 15_000)
      video.onplaying = () => finish(true)
      if (isHls && !window.Hls?.isSupported()) {
        // Sem hls.js: tenta o HLS do próprio navegador (os links da playlist já levam o token).
        if (!video.canPlayType('application/vnd.apple.mpegurl')) {
          $('tv-status').textContent = 'Não consegui carregar o player de vídeo (sem internet?).'
          return finish(false)
        }
        video.onerror = () => finish(false)
        video.src = relay(url)
        startPlayback()
      } else if (isHls) {
        hls = new window.Hls({ xhrSetup: (xhr) => xhr.setRequestHeader('X-Kairos-Token', TOKEN), enableWorker: true })
        hls.on(window.Hls.Events.ERROR, (_e, data) => data.fatal && finish(false))
        hls.loadSource(relay(url))
        hls.attachMedia(video)
        startPlayback()
      } else {
        video.onerror = () => finish(false)
        video.src = relay(url)
        startPlayback()
      }
    })
  }

  /** Se o navegador bloquear o som automático, começa mudo e avisa (em vez de parecer que o canal caiu). */
  function startPlayback() {
    video.play().catch((err) => {
      if (err?.name !== 'NotAllowedError') return
      video.muted = true
      video.play().catch(() => {})
      $('tv-status').textContent = 'Começou sem som: clique no alto-falante do vídeo para ouvir.'
    })
  }

  function playMovie(movie) {
    $('tv-cast').hidden = true
    window.KairosRadio?.stop()
    clearMedia()
    state.playing = { kind: 'movie', item: movie }
    setInfo(movie.title, [movie.year, 'Internet Archive · domínio público'].filter(Boolean).join(' · '))
    $('tv-status').textContent = ''
    const f = document.createElement('iframe')
    f.src = movie.embed
    f.allow = 'autoplay; fullscreen'
    f.allowFullscreen = true
    $('tv-media').append(f)
    placeStage()
  }

  // -------------------------------------------------------------------------
  // Meus filmes e torrent
  // -------------------------------------------------------------------------

  const fmtSize = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1).replace('.', ',')} GB` : `${Math.round(n / 1e6)} MB`)
  let mine = []
  let mineLoaded = false

  /** Toca um vídeo do Kairos (arquivo da pasta ou torrent) no player, com legenda se tiver. */
  function playFile({ title, sub, src, vtt, cast }) {
    window.KairosRadio?.stop()
    clearMedia()
    state.playing = { kind: 'local', item: { title }, cast }
    setInfo(title, sub)
    $('tv-status').textContent = ''
    video = document.createElement('video')
    video.controls = true
    video.autoplay = true
    video.playsInline = true
    video.src = src
    if (vtt) {
      const t = document.createElement('track')
      t.kind = 'subtitles'
      t.srclang = 'pt'
      t.label = 'Português'
      t.src = vtt
      t.default = true
      video.append(t)
    }
    video.onerror = () => ($('tv-status').textContent = 'O navegador não conseguiu tocar esse formato (MKV/AVI às vezes não vão). Tente "📺 Na TV" ou converta para MP4.')
    $('tv-media').append(video)
    $('tv-cast').hidden = !cast
    placeStage()
  }

  function playLocal(m) {
    playFile({
      title: m.title,
      sub: [m.year, m.folder, fmtSize(m.size)].filter(Boolean).join(' · '),
      src: `/api/midia/arquivo?id=${encodeURIComponent(m.id)}&token=${TOKEN}`,
      vtt: m.subtitle ? `/api/midia/legenda?id=${encodeURIComponent(m.id)}&token=${TOKEN}` : '',
      cast: { kind: 'arquivo', id: m.id, ext: m.ext }
    })
  }

  $('tv-cast').onclick = async () => {
    const c = state.playing?.cast
    if (!c) return
    $('tv-status').textContent = 'Mandando para a TV…'
    try {
      const r = await window.KairosApi('/api/midia/tv', { method: 'POST', body: JSON.stringify(c) }).then((x) => x.json())
      if (r.error) throw new Error(r.error)
      video?.pause()
      $('tv-status').textContent = 'Abrindo na TV (no navegador dela). MP4 toca direto; MKV pode não abrir na TV.'
    } catch (e) {
      $('tv-status').textContent = `Não deu: ${e.message}`
    }
  }

  function mineCard(m) {
    const card = document.createElement('button')
    card.className = 'movie-card mine-card'
    card.title = m.file
    card.innerHTML = `<span class="poster mine-poster"><span>🎬</span>${m.subtitle ? '<i class="pt-badge">LEG</i>' : ''}${m.playable ? '' : '<i class="fmt-badge">' + esc(m.ext.slice(1).toUpperCase()) + '</i>'}</span><b>${esc(m.title)}</b><small>${esc([m.year, fmtSize(m.size)].filter(Boolean).join(' · '))}</small>`
    card.onclick = () => playLocal(m)
    return card
  }

  function renderMine() {
    const q = $('mine-q').value.trim().toLowerCase()
    const grid = $('mine-grid')
    grid.innerHTML = ''
    const list = mine.filter((m) => !q || `${m.title} ${m.file} ${m.folder}`.toLowerCase().includes(q))
    for (const m of list.slice(0, 300)) grid.append(mineCard(m))
    if (!list.length) grid.innerHTML = `<p class="muted small">${mine.length ? 'Nada com essa busca.' : 'Nenhum filme ainda.'}</p>`
  }

  async function loadMine(refresh = false) {
    try {
      const d = await api(`/api/midia${refresh ? '?atualizar=1' : ''}`)
      mine = d.list ?? []
      mineLoaded = true
      $('mine-where').textContent = d.dirs?.length ? `(${d.dirs.join(', ')})` : '(ponha a pasta dos seus filmes em KAIROS_FILMES no .env)'
      renderMine()
      $('tor-hint').dataset.ready = d.torrent ? '1' : ''
      if (!d.torrent) $('tor-hint').textContent = 'Para tocar torrent, rode uma vez na pasta do Kairos: npm install webtorrent (e reinicie). Use só conteúdo legal: domínio público, Creative Commons ou arquivos seus.'
    } catch (e) {
      $('mine-grid').innerHTML = `<p class="muted small">Erro: ${esc(e.message)}</p>`
    }
  }
  $('mine-q').oninput = renderMine
  $('mine-refresh').onclick = () => loadMine(true)

  let torTimer = null
  async function loadTorrents() {
    clearTimeout(torTimer)
    const d = await api('/api/midia/torrents').catch(() => null)
    const list = d?.list ?? []
    const box = $('tor-list')
    box.innerHTML = list
      .map((t) => {
        const vids = t.files.filter((f) => f.video).sort((a, b) => b.size - a.size)
        const speed = t.downloadSpeed ? ` · ${(t.downloadSpeed / 1e6).toFixed(1).replace('.', ',')} MB/s` : ''
        const eta = t.timeRemaining > 0 && t.progress < 100 ? ` · falta ~${Math.ceil(t.timeRemaining / 60)} min` : ''
        return `<li><div class="tor-main"><b>${esc(t.name)}</b><small>${t.ready ? `${t.progress}%${speed} · ${t.peers} conexões${eta}` : 'procurando quem tem o arquivo…'}${t.error ? ` · ${esc(t.error)}` : ''}</small><span class="tor-bar"><i style="width:${t.progress}%"></i></span></div>
          ${vids.length ? `<button type="button" class="ghost small-btn" data-play="${esc(t.hash)}" data-file="${vids[0].index}" data-ext="${esc(vids[0].name.slice(vids[0].name.lastIndexOf('.')))}" data-name="${esc(vids[0].name)}">▶ Tocar</button>` : ''}
          <button type="button" class="ghost small-btn" data-stop="${esc(t.hash)}" title="Parar (o que baixou fica na pasta)">✕</button></li>`
      })
      .join('')
    box.querySelectorAll('[data-play]').forEach((b) => {
      b.onclick = () =>
        playFile({
          title: b.dataset.name.replace(/\.[^.]+$/, ''),
          sub: 'Torrent (tocando enquanto baixa)',
          src: `/api/midia/torrent?hash=${b.dataset.play}&arquivo=${b.dataset.file}&token=${TOKEN}`,
          vtt: '',
          cast: { kind: 'torrent', id: b.dataset.play, arquivo: Number(b.dataset.file), ext: b.dataset.ext }
        })
    })
    box.querySelectorAll('[data-stop]').forEach((b) => {
      b.onclick = async () => {
        await window.KairosApi(`/api/midia/torrents?hash=${b.dataset.stop}`, { method: 'DELETE' })
        loadTorrents()
      }
    })
    if (list.length && state.section === 'meus') torTimer = setTimeout(loadTorrents, 2000)
  }

  $('tor-form').onsubmit = async (e) => {
    e.preventDefault()
    const link = $('tor-link').value.trim()
    if (!link) return
    $('tor-hint').textContent = 'Abrindo o torrent…'
    try {
      const r = await window.KairosApi('/api/midia/torrents', { method: 'POST', body: JSON.stringify({ link }) }).then((x) => x.json())
      if (r.error) throw new Error(r.error)
      $('tor-link').value = ''
      $('tor-hint').textContent = 'Torrent aberto. Quando aparecer o ▶ Tocar, já dá para assistir enquanto baixa.'
      loadTorrents()
    } catch (err) {
      $('tor-hint').textContent = `Não deu: ${err.message}`
    }
  }

  function stop() {
    $('tv-cast').hidden = true
    clearMedia()
    state.playing = null
    state.mini = false
    placeStage()
  }

  $('tv-close').onclick = stop
  $('tv-mini-btn').onclick = () => {
    // Na aba TV: alterna entre encaixado e canto. Fora dela (já no canto): volta para a aba.
    if (!state.active) return window.openTab?.('tv')
    state.mini = !state.mini
    $('tv-mini-btn').textContent = state.mini ? '⤢ Encaixar' : '⤡ Canto'
    placeStage()
  }

  // -------------------------------------------------------------------------
  // Ao vivo
  // -------------------------------------------------------------------------

  async function loadFilters() {
    if (state.filtersLoaded) return
    try {
      const f = await api('/api/tv/filtros')
      if (f.error) throw new Error(f.error)
      window.KairosTvCategories = f.categories
      $('tv-country').innerHTML =
        `<option value="">Todos os países</option>` +
        f.countries
          .map((c) => ({ ...c, name: countryName(c.code) }))
          .sort((a, b) => (a.code === 'BR' ? -1 : b.code === 'BR' ? 1 : a.name.localeCompare(b.name, 'pt-BR')))
          .map((c) => `<option value="${esc(c.code)}">${esc(c.name)} (${c.count})</option>`)
          .join('')
      $('tv-country').value = state.country
      $('tv-category').innerHTML = `<option value="all">Todas as categorias</option>` + Object.entries(f.categories).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('')
      $('tv-category').value = state.category
      $('tv-genres').innerHTML = f.genres
        .map((g) => `<button class="chip-btn${g === state.genre ? ' on' : ''}" data-genre="${esc(g)}">${esc(GENRE_LABELS[g] ?? g)}</button>`)
        .join('')
      $('tv-genres')
        .querySelectorAll('button')
        .forEach(
          (b) =>
            (b.onclick = () => {
              state.genre = b.dataset.genre
              state.movieQ = ''
              $('tv-movie-q').value = ''
              loadMovies()
            })
        )
      state.filtersLoaded = true
    } catch (e) {
      $('tv-grid').innerHTML = `<div class="tv-empty">Não consegui carregar a lista de canais: ${esc(e.message)}</div>`
    }
  }

  const GENRE_LABELS = { todos: 'Todos', terror: 'Terror', faroeste: 'Faroeste', ficcao: 'Ficção científica', comedia: 'Comédia', drama: 'Drama', acao: 'Ação', suspense: 'Suspense', romance: 'Romance', animacao: 'Animação', guerra: 'Guerra', documentario: 'Documentário', noir: 'Noir' }

  async function loadChannels() {
    $('tv-grid').innerHTML = '<div class="tv-empty">Carregando canais… (na primeira vez demora um pouco: a lista do mundo é grande)</div>'
    const p = new URLSearchParams({ pais: state.country, categoria: state.category, q: state.q })
    const data = await api(`/api/tv/canais?${p}`).catch((e) => ({ error: e.message }))
    if (data.error) {
      $('tv-grid').innerHTML = `<div class="tv-empty">Não consegui carregar os canais: ${esc(data.error)}</div>`
      return
    }
    state.channels = data.list
    state.total = data.total
    renderChannels()
    pollStatus()
  }

  /** Enquanto o servidor testa os links, pergunta a situação e atualiza os pontinhos. */
  function pollStatus() {
    clearTimeout(statusTimer)
    if (!state.active || state.section !== 'aovivo') return
    const checking = state.channels.filter((c) => c.status === 'checking')
    if (!checking.length) return renderChannels()
    statusTimer = setTimeout(async () => {
      const ids = checking.map((c) => c.id).join(',')
      const data = await api(`/api/tv/status?ids=${encodeURIComponent(ids)}`).catch(() => null)
      if (data?.status) for (const c of state.channels) if (data.status[c.id]) c.status = data.status[c.id]
      renderChannels()
      pollStatus()
    }, 2500)
  }

  function renderChannels() {
    const grid = $('tv-grid')
    const order = { ok: 0, checking: 1, off: 2 }
    const sorted = [...state.channels].sort((a, b) => (order[a.status] ?? 1) - (order[b.status] ?? 1))
    const ok = sorted.filter((c) => c.status === 'ok').length
    const checking = sorted.filter((c) => c.status === 'checking').length
    const shown = state.onlyOk ? sorted.filter((c) => c.status !== 'off') : sorted
    $('tv-count').textContent = checking
      ? `Testando os canais… ${ok} funcionando, ${checking} na fila`
      : `${ok} funcionando de ${state.channels.length}${state.total > state.channels.length ? ` (de ${state.total})` : ''}`
    if (!shown.length) {
      grid.innerHTML = `<div class="tv-empty">${state.channels.length ? 'Nenhum desses canais respondeu agora. Desmarque "Só os que funcionam" para ver todos, ou tente outro país.' : 'Nenhum canal com esses filtros.'}</div>`
      return
    }
    grid.innerHTML = ''
    for (const c of shown) grid.append(channelCard(c))
  }

  $('tv-only-ok').checked = state.onlyOk
  $('tv-only-ok').onchange = (e) => {
    state.onlyOk = e.target.checked
    try {
      localStorage.setItem('kairos.tvOnlyOk', state.onlyOk ? '1' : '0')
    } catch {
      /* ignora */
    }
    renderChannels()
  }

  function channelCard(c) {
    const card = document.createElement('button')
    const off = state.offline.has(c.id) || c.status === 'off'
    card.className = `tv-card${off ? ' offline' : ''}${state.playing?.item?.id === c.id ? ' on' : ''}`
    card.dataset.id = c.id
    card.innerHTML = `<span class="tv-logo">${c.logo ? `<img src="${esc(c.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : esc(c.name.slice(0, 2).toUpperCase())}</span><b>${esc(c.name)}</b><small>${esc(c.categories.map((k) => window.KairosTvCategories?.[k] ?? k).slice(0, 2).join(', ') || countryName(c.country))}</small>`
    card.querySelector('img')?.addEventListener('error', (e) => (e.target.parentElement.textContent = c.name.slice(0, 2).toUpperCase()))
    // Pontinho do teste (verde, amarelo testando, vermelho) e etiquetas que a própria lista dá.
    const dot = document.createElement('i')
    dot.className = `tv-dot ${c.status ?? 'checking'}`
    dot.title = c.status === 'ok' ? 'Respondendo agora' : c.status === 'off' ? 'Não respondeu no teste' : 'Testando…'
    card.append(dot)
    const first = c.streams?.[0] ?? {}
    const tags = [first.geoBlocked && 'só no país', first.not247 && 'não é 24 h'].filter(Boolean)
    if (tags.length) card.insertAdjacentHTML('beforeend', `<em class="tv-tags">${tags.join(' · ')}</em>`)
    if (window.KairosFavs) card.append(window.KairosFavs.star('canal', c, c.name, 'corner'))
    card.onclick = () => {
      document.querySelectorAll('.tv-card.on').forEach((x) => x.classList.remove('on'))
      card.classList.add('on')
      playChannel(c)
    }
    return card
  }

  $('tv-country').onchange = (e) => {
    state.country = e.target.value
    loadChannels()
  }
  $('tv-category').onchange = (e) => {
    state.category = e.target.value
    loadChannels()
  }
  let searchTimer = null
  $('tv-q').addEventListener('input', (e) => {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => {
      state.q = e.target.value.trim()
      loadChannels()
    }, 350)
  })

  // -------------------------------------------------------------------------
  // Filmes
  // -------------------------------------------------------------------------

  async function loadMovies(append = false) {
    if (!append) {
      state.moviePage = 1
      $('tv-movies').innerHTML = '<div class="tv-empty">Buscando filmes…</div>'
    }
    document.querySelectorAll('#tv-genres button').forEach((b) => b.classList.toggle('on', b.dataset.genre === state.genre && !state.movieQ))
    const p = new URLSearchParams({ q: state.movieQ, genero: state.movieQ ? '' : state.genre, pagina: String(state.moviePage), pt: state.moviePt ? '1' : '', ordem: state.movieOrder })
    const data = await api(`/api/tv/filmes?${p}`).catch((e) => ({ error: e.message }))
    if (data.error) {
      $('tv-movies').innerHTML = `<div class="tv-empty">Não consegui buscar filmes: ${esc(data.error)}</div>`
      return
    }
    state.movies = append ? state.movies.concat(data.list) : data.list
    $('tv-movie-count').textContent = `${data.total.toLocaleString('pt-BR')} filmes`
    renderMovies(data.total)
  }

  function renderMovies(total) {
    const grid = $('tv-movies')
    if (!state.movies.length) {
      grid.innerHTML = '<div class="tv-empty">Nenhum filme encontrado. O acervo é de filmes antigos, em domínio público.</div>'
      return
    }
    grid.innerHTML = ''
    for (const m of state.movies) grid.append(movieCard(m))
    if (state.movies.length < total) {
      const more = document.createElement('button')
      more.className = 'ghost tv-more'
      more.textContent = 'Carregar mais'
      more.onclick = () => {
        state.moviePage++
        loadMovies(true)
      }
      grid.append(more)
    }
  }

  function movieCard(m) {
    const card = document.createElement('button')
    card.className = 'movie-card'
    card.title = m.description
    card.innerHTML = `<span class="poster"><img src="${esc(m.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">${m.portuguese ? '<i class="pt-badge">PT</i>' : ''}</span><b>${esc(m.title)}</b><small>${esc(m.year)}</small>`
    if (window.KairosFavs) card.querySelector('.poster').append(window.KairosFavs.star('filme', m, m.title, 'corner'))
    card.onclick = () => playMovie(m)
    return card
  }

  // -------------------------------------------------------------------------
  // Favoritos
  // -------------------------------------------------------------------------

  function renderFavs() {
    const favs = window.KairosFavs?.list() ?? []
    const channels = favs.filter((f) => f.kind === 'canal')
    const movies = favs.filter((f) => f.kind === 'filme')
    const ch = $('tv-fav-channels')
    const mv = $('tv-fav-movies')
    ch.innerHTML = ''
    mv.innerHTML = ''
    for (const f of channels) ch.append(channelCard(f.data))
    for (const f of movies) mv.append(movieCard(f.data))
    $('tv-fav-empty').hidden = channels.length + movies.length > 0
    $('tv-fav-channels-title').hidden = !channels.length
    $('tv-fav-movies-title').hidden = !movies.length
  }

  window.KairosFavs?.onChange(() => state.section === 'favoritos' && renderFavs())

  /** Canais de filmes do Brasil (Pluto TV e outros), com o mesmo teste de "funcionando". */
  async function loadMovieChannels() {
    const box = $('tv-movie-channels')
    const data = await api('/api/tv/canais?pais=BR&categoria=movies').catch(() => null)
    if (!data?.list) {
      box.innerHTML = '<span class="muted small">Não consegui carregar os canais de filmes.</span>'
      return
    }
    state.movieChannels = data.list
    renderMovieChannels()
    pollMovieChannels()
  }

  function renderMovieChannels() {
    const box = $('tv-movie-channels')
    const list = (state.movieChannels ?? []).filter((c) => c.status !== 'off').sort((a, b) => (a.status === 'ok' ? -1 : 0) - (b.status === 'ok' ? -1 : 0))
    box.innerHTML = list.length ? '' : `<span class="muted small">${(state.movieChannels ?? []).some((c) => c.status === 'checking') ? 'Testando os canais…' : 'Nenhum canal de filmes do Brasil respondeu agora.'}</span>`
    for (const c of list) box.append(channelCard(c))
  }

  let movieChannelsTimer = null
  function pollMovieChannels() {
    clearTimeout(movieChannelsTimer)
    const checking = (state.movieChannels ?? []).filter((c) => c.status === 'checking')
    if (!checking.length || state.section !== 'filmes') return
    movieChannelsTimer = setTimeout(async () => {
      const data = await api(`/api/tv/status?ids=${encodeURIComponent(checking.map((c) => c.id).join(','))}`).catch(() => null)
      if (data?.status) for (const c of state.movieChannels) if (data.status[c.id]) c.status = data.status[c.id]
      renderMovieChannels()
      pollMovieChannels()
    }, 2500)
  }

  $('tv-movie-pt').onchange = (e) => {
    state.moviePt = e.target.checked
    loadMovies()
  }
  $('tv-movie-order').onchange = (e) => {
    state.movieOrder = e.target.value
    loadMovies()
  }

  $('tv-movie-form').addEventListener('submit', (e) => {
    e.preventDefault()
    state.movieQ = $('tv-movie-q').value.trim()
    loadMovies()
  })

  // -------------------------------------------------------------------------
  // Seções e ligação com a página
  // -------------------------------------------------------------------------

  function showSection(name) {
    state.section = name
    document.querySelectorAll('#tv-sections button').forEach((b) => b.classList.toggle('on', b.dataset.section === name))
    $('tv-live').hidden = name !== 'aovivo'
    $('tv-films').hidden = name !== 'filmes'
    $('tv-favs').hidden = name !== 'favoritos'
    $('tv-mine').hidden = name !== 'meus'
    if (name === 'meus') {
      if (!mineLoaded) loadMine()
      loadTorrents()
    }
    if (name === 'favoritos') window.KairosFavs?.ready.then(renderFavs)
    if (name === 'filmes' && !state.movies.length) loadMovies()
    if (name === 'filmes' && !state.movieChannels) loadMovieChannels()
    else if (name === 'filmes') pollMovieChannels()
    if (name === 'aovivo' && !state.channels.length) loadChannels()
  }

  document.querySelectorAll('#tv-sections button').forEach((b) => (b.onclick = () => showSection(b.dataset.section)))

  window.KairosTv = {
    async activate() {
      state.active = true
      state.mini = false
      $('tv-mini-btn').textContent = '⤡ Canto'
      await loadFilters()
      showSection(state.section)
      requestAnimationFrame(placeStage)
    },
    deactivate() {
      state.active = false
      clearTimeout(statusTimer)
      $('tv-mini-btn').textContent = '⤢ Voltar'
      placeStage()
    },
    /** Pedido vindo do Kairos (ferramenta tv). */
    async handle(event) {
      if (event.tv === 'stop') return stop()
      if (event.localMovie) {
        showSection('meus')
        playLocal(event.localMovie)
        if (event.cast) $('tv-cast').click()
        return
      }
      await loadFilters()
      if (event.movie) {
        if (event.genre) state.genre = event.genre
        if (event.q) state.movieQ = event.q
        showSection('filmes')
        playMovie(event.movie)
        return
      }
      if (event.channel) {
        state.country = event.country ?? state.country
        state.category = event.category || 'all'
        $('tv-country').value = state.country
        $('tv-category').value = state.category
        showSection('aovivo')
        await loadChannels()
        const c = state.channels.find((x) => x.id === event.channel) ?? (await api(`/api/tv/canal?id=${encodeURIComponent(event.channel)}`).catch(() => null))
        if (c && !c.error) playChannel(c)
      }
    }
  }
})()
