// Player de rádio fixo na lateral: continua tocando ao trocar de aba.

;(() => {
  const $ = (id) => document.getElementById(id)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const HLS_LIB = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js'

  const audio = new Audio()
  audio.preload = 'none'
  let current = null
  let hls = null

  try {
    audio.volume = Number(localStorage.getItem('kairos.volume') ?? 0.8)
  } catch {
    audio.volume = 0.8
  }
  $('player-volume').value = String(Math.round(audio.volume * 100))

  function setStatus(text, state) {
    $('player-status').textContent = text
    $('player').dataset.state = state
    $('player-toggle').textContent = state === 'playing' ? '❚❚' : '▶'
    $('player-toggle').title = state === 'playing' ? 'Pausar' : 'Tocar'
  }

  function loadHls() {
    if (window.Hls) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = HLS_LIB
      s.onload = resolve
      s.onerror = reject
      document.head.append(s)
    })
  }

  /** Lista das rádios favoritas embaixo do player (aparece mesmo sem nada tocando). */
  function renderFavs() {
    const favs = window.KairosFavs?.list('radio') ?? []
    const box = $('player-favs')
    box.innerHTML = favs.length ? '<small>Rádios favoritas</small>' : ''
    for (const f of favs.slice(0, 8)) {
      const b = document.createElement('button')
      b.className = `chip-btn${current?.id === f.id ? ' on' : ''}`
      b.textContent = f.name
      b.title = [f.data.state, f.data.country].filter(Boolean).join(', ')
      b.onclick = () => play(f.data)
      box.append(b)
    }
    $('player').classList.toggle('idle', !current)
    $('player').hidden = !current && !favs.length
  }

  window.KairosFavs?.onChange(renderFavs)
  window.KairosFavs?.ready.then(renderFavs)

  async function play(radio) {
    stop(false)
    // Desliga a TV, para não tocarem as duas juntas.
    document.getElementById('tv-close')?.click()
    current = radio
    $('player').hidden = false
    $('player-name').textContent = radio.name
    $('player-place').textContent = [radio.state, radio.country].filter(Boolean).join(', ') || radio.tags || ''
    $('player-fav').innerHTML = ''
    if (window.KairosFavs) $('player-fav').append(window.KairosFavs.star('radio', radio, radio.name))
    renderFavs()
    const logo = $('player-logo')
    logo.hidden = !radio.favicon
    if (radio.favicon) {
      logo.src = radio.favicon
      logo.onerror = () => (logo.hidden = true)
    }
    setStatus('Conectando…', 'loading')
    // Conta a rádio tocada (pedido do Radio Browser) e pega o link mais atual.
    let url = radio.url
    try {
      const res = await window.KairosApi('/api/radios/tocar', { method: 'POST', body: JSON.stringify({ id: radio.id }) })
      const data = await res.json()
      if (data.url) url = data.url
    } catch {
      /* segue com o link que já tem */
    }
    if (current !== radio) return // trocou de rádio enquanto conectava
    try {
      if (/\.m3u8(\?|$)/i.test(url) && !audio.canPlayType('application/vnd.apple.mpegurl')) {
        await loadHls()
        hls = new window.Hls()
        hls.loadSource(url)
        hls.attachMedia(audio)
      } else audio.src = url
      await audio.play()
    } catch {
      setStatus('Essa rádio não abriu. Tente outra.', 'error')
      return
    }
    window.dispatchEvent(new CustomEvent('kairos-radio', { detail: radio }))
  }

  function stop(hide = true) {
    audio.pause()
    hls?.destroy()
    hls = null
    audio.removeAttribute('src')
    audio.load()
    if (hide) {
      current = null
      renderFavs()
      window.dispatchEvent(new CustomEvent('kairos-radio', { detail: null }))
    }
  }

  audio.addEventListener('playing', () => setStatus('Ao vivo', 'playing'))
  audio.addEventListener('pause', () => current && $('player').dataset.state !== 'error' && setStatus('Pausado', 'paused'))
  audio.addEventListener('waiting', () => setStatus('Carregando…', 'loading'))
  audio.addEventListener('error', () => current && setStatus('Essa rádio não abriu. Tente outra.', 'error'))

  $('player-toggle').onclick = () => {
    if (!current) return
    if (audio.paused) {
      if (!audio.src && !hls) play(current)
      else audio.play().catch(() => play(current))
    } else audio.pause()
  }
  $('player-stop').onclick = () => stop()
  $('player-volume').oninput = (e) => {
    audio.volume = Number(e.target.value) / 100
    try {
      localStorage.setItem('kairos.volume', String(audio.volume))
    } catch {
      /* ignora */
    }
  }

  window.KairosRadio = { play, stop, current: () => current }
})()
