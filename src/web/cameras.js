// Aba Câmeras: mosaico de câmeras ao vivo (Campos + as que o usuário adiciona), com ampliar.

;(() => {
  const $ = (id) => document.getElementById(id)
  const api = (path, options) => window.KairosApi(path, options)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const HLS_LIB = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js'

  let groups = []
  let group = 'todas'
  let page = 0
  let perPage = 9
  let active = false
  let refreshTimer = null
  let listTimer = null
  let enlarged = null

  // -------------------------------------------------------------------------
  // Lista
  // -------------------------------------------------------------------------

  async function load() {
    $('cams-grid').innerHTML = groups.length ? $('cams-grid').innerHTML : '<div class="cams-empty">Carregando as câmeras…</div>'
    try {
      const res = await api('/api/cameras')
      groups = res.ok ? await res.json() : []
    } catch {
      groups = []
    }
    renderGroups()
    renderGrid()
  }

  function current() {
    const q = $('cams-search').value.trim().toLowerCase()
    const list = groups.filter((g) => group === 'todas' || g.key === group).flatMap((g) => g.cameras.map((c) => ({ ...c, group: g.key })))
    return q ? list.filter((c) => `${c.name} ${c.city}`.toLowerCase().includes(q)) : list
  }

  function renderGroups() {
    const ul = $('cams-groups')
    const total = groups.reduce((n, g) => n + g.cameras.length, 0)
    const items = [{ key: 'todas', label: 'Todas', count: total }, ...groups.map((g) => ({ key: g.key, label: g.label, count: g.cameras.length, error: g.error }))]
    ul.innerHTML = items
      .map((g) => `<li class="${g.key === group ? 'active' : ''}" data-group="${esc(g.key)}"><span>${esc(g.label)}</span><em>${g.count}</em>${g.error ? `<small>${esc(g.error)}</small>` : ''}</li>`)
      .join('')
    ul.querySelectorAll('li').forEach((li) => {
      li.onclick = () => {
        group = li.dataset.group
        page = 0
        renderGroups()
        renderGrid()
      }
    })
  }

  // -------------------------------------------------------------------------
  // Mosaico
  // -------------------------------------------------------------------------

  const bust = (url) => url + (url.includes('?') ? '&' : '?') + '_=' + Date.now()

  /** Elemento de mídia de uma câmera. big = ampliada (vídeo contínuo e controles). */
  function media(cam, big) {
    if (cam.kind === 'youtube') {
      const f = document.createElement('iframe')
      f.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(cam.url)}?autoplay=1&mute=1&playsinline=1&rel=0${big ? '' : '&controls=0'}`
      f.allow = 'autoplay; encrypted-media; picture-in-picture'
      f.referrerPolicy = 'strict-origin-when-cross-origin'
      return f
    }
    if (cam.kind === 'hls') {
      const v = document.createElement('video')
      v.muted = true
      v.autoplay = true
      v.playsInline = true
      v.controls = big
      playHls(v, cam.url)
      return v
    }
    const img = document.createElement('img')
    img.referrerPolicy = 'no-referrer'
    img.alt = cam.name
    img.loading = 'lazy'
    // No mosaico, foto parada que se renova (leve, e o navegador só abre 6 vídeos por site).
    // Ampliada: o vídeo contínuo (MJPEG).
    const still = cam.kind === 'image' ? cam.url : !big && cam.snapshot ? cam.snapshot : null
    if (still) {
      img.src = bust(still)
      img.dataset.refresh = still
    } else img.src = cam.url
    img.onerror = () => img.closest('.cam')?.classList.add('offline')
    img.onload = () => img.closest('.cam')?.classList.remove('offline')
    return img
  }

  let hlsLoading = null
  function playHls(video, url) {
    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url
      return
    }
    hlsLoading ??= new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = HLS_LIB
      s.onload = resolve
      s.onerror = reject
      document.head.append(s)
    })
    hlsLoading
      .then(() => {
        const hls = new window.Hls()
        hls.loadSource(url)
        hls.attachMedia(video)
        video._hls = hls
      })
      .catch(() => video.closest('.cam')?.classList.add('offline'))
  }

  function stopMedia(root) {
    root.querySelectorAll('video').forEach((v) => v._hls?.destroy())
    root.innerHTML = ''
  }

  function renderGrid() {
    const grid = $('cams-grid')
    stopMedia(grid)
    const list = current()
    const pages = Math.max(1, Math.ceil(list.length / perPage))
    page = Math.min(page, pages - 1)
    grid.style.setProperty('--cols', String(Math.ceil(Math.sqrt(perPage))))
    $('cams-page').textContent = list.length ? `${page + 1} / ${pages}` : ''
    $('cams-prev').disabled = page === 0
    $('cams-next').disabled = page >= pages - 1
    if (!list.length) {
      const g = groups.find((x) => x.key === group)
      grid.innerHTML = `<div class="cams-empty">${g?.error ? `Não consegui carregar a lista: ${esc(g.error)}<br><button class="ghost small-btn" id="cams-retry" type="button">Tentar de novo</button>` : group === 'minhas' ? 'Você ainda não adicionou câmeras. Cole um link no formulário ao lado.' : 'Nenhuma câmera encontrada.'}</div>`
      const retry = $('cams-retry')
      if (retry)
        retry.onclick = async () => {
          retry.disabled = true
          retry.textContent = 'Carregando…'
          await api('/api/cameras?atualizar=1')
          load()
        }
      return
    }
    for (const cam of list.slice(page * perPage, (page + 1) * perPage)) {
      const tile = document.createElement('div')
      tile.className = 'cam'
      tile.dataset.id = cam.id
      tile.append(media(cam, false))
      const label = document.createElement('div')
      label.className = 'cam-label'
      label.innerHTML = `<b>${esc(cam.name)}</b>${cam.city ? `<small>${esc(cam.city)}</small>` : ''}`
      const live = document.createElement('i')
      live.className = 'live'
      live.textContent = 'AO VIVO'
      tile.append(label, live)
      if (cam.group === 'minhas') {
        const del = document.createElement('button')
        del.className = 'cam-del'
        del.title = 'Remover esta câmera'
        del.textContent = '×'
        del.onclick = async (e) => {
          e.stopPropagation()
          await api(`/api/cameras?id=${encodeURIComponent(cam.id)}`, { method: 'DELETE' })
          load()
        }
        tile.append(del)
      }
      tile.onclick = () => enlarge(cam)
      grid.append(tile)
    }
  }

  /** Renova as fotos paradas do mosaico. */
  function refreshStills() {
    document.querySelectorAll('#cams-grid img[data-refresh]').forEach((img) => (img.src = bust(img.dataset.refresh)))
    document.querySelectorAll('#cam-big img[data-refresh]').forEach((img) => (img.src = bust(img.dataset.refresh)))
  }

  // -------------------------------------------------------------------------
  // Ampliar
  // -------------------------------------------------------------------------

  function enlarge(cam) {
    enlarged = cam
    const box = $('cam-big')
    stopMedia($('cam-big-media'))
    $('cam-big-media').append(media(cam, true))
    $('cam-big-title').innerHTML = `${esc(cam.name)}${cam.city ? ` <small>${esc(cam.city)} · ${esc(cam.source)}</small>` : ` <small>${esc(cam.source)}</small>`}`
    box.hidden = false
  }

  function closeBig() {
    enlarged = null
    stopMedia($('cam-big-media'))
    $('cam-big').hidden = true
  }

  $('cam-big-close').onclick = closeBig
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && enlarged) closeBig()
  })

  // -------------------------------------------------------------------------
  // Controles
  // -------------------------------------------------------------------------

  $('cams-search').addEventListener('input', () => {
    page = 0
    renderGrid()
  })
  $('cams-layout').onchange = (e) => {
    perPage = Number(e.target.value)
    page = 0
    renderGrid()
  }
  $('cams-prev').onclick = () => {
    page--
    renderGrid()
  }
  $('cams-next').onclick = () => {
    page++
    renderGrid()
  }

  $('cams-add').addEventListener('submit', async (e) => {
    e.preventDefault()
    const form = e.target
    const msg = $('cams-add-msg')
    const res = await api('/api/cameras', {
      method: 'POST',
      body: JSON.stringify({ nome: form.nome.value, link: form.link.value, cidade: form.cidade.value })
    })
    const data = await res.json()
    if (!res.ok) {
      msg.textContent = data.error ?? 'Não consegui adicionar.'
      msg.className = 'form-msg error'
      return
    }
    msg.textContent = `Adicionada: ${data.name}`
    msg.className = 'form-msg'
    form.reset()
    group = 'minhas'
    await load()
  })

  // -------------------------------------------------------------------------

  window.KairosCameras = {
    async activate() {
      active = true
      await load()
      clearInterval(refreshTimer)
      clearInterval(listTimer)
      refreshTimer = setInterval(() => active && refreshStills(), 4000)
      // A senha do vídeo da Censanet muda: relê a lista a cada 9 min.
      listTimer = setInterval(() => active && load(), 9 * 60_000)
    },
    deactivate() {
      active = false
      clearInterval(refreshTimer)
      clearInterval(listTimer)
      closeBig()
      stopMedia($('cams-grid'))
    },
    /** Pedido vindo do Kairos (ferramenta cameras). */
    async handle(event) {
      if (!groups.length) await load()
      if (event.group) {
        group = event.group
        page = 0
        renderGroups()
        renderGrid()
      }
      if (event.open) {
        const cam = groups.flatMap((g) => g.cameras).find((c) => c.id === event.open)
        if (cam) enlarge(cam)
      }
    }
  }
})()
