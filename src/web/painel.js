// Aba Painel do dia: clima, cotações, PC e notícias. Atualiza sozinho com a aba aberta.

;(() => {
  const $ = (id) => document.getElementById(id)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: n >= 1000 ? 0 : 2 })
  const ago = (t) => {
    const m = Math.max(0, Math.round((Date.now() - t) / 60_000))
    return m < 60 ? `há ${m} min` : m < 1440 ? `há ${Math.round(m / 60)} h` : `há ${Math.round(m / 1440)} d`
  }

  let timer = null
  let clock = null
  let pcTimer = null
  let loading = false
  let userName = ''

  function greeting(user) {
    const h = new Date().getHours()
    const part = h < 5 ? 'Boa madrugada' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'
    $('painel-greeting').textContent = user ? `${part}, ${user}` : part
    $('painel-date').textContent = new Date().toLocaleString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
  }

  function body(id, html) {
    $(id).querySelector('.card-body').innerHTML = html
  }

  function renderWeather(w, city, error) {
    if (!city) return body('card-weather', '<p class="muted">Coloque sua cidade em <code>KAIROS_CITY</code> no arquivo .env para ver o clima.</p>')
    if (!w) return body('card-weather', `<p class="muted">Não consegui o clima${error ? ` (${esc(error)})` : ''}.</p>`)
    const day = (d, i) => {
      const label = i === 0 ? 'Hoje' : i === 1 ? 'Amanhã' : new Date(d.date + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')
      return `<div class="day"><span>${esc(label)}</span><b>${d.icon}</b><span>${d.max}°<small> ${d.min}°</small></span><small>${d.rain}% 💧</small></div>`
    }
    body(
      'card-weather',
      `<div class="now"><span class="big-icon">${w.now.icon}</span><div><div class="temp">${w.now.temp}°</div><div class="muted">${esc(w.now.desc)} · sensação ${w.now.feels}°</div></div></div>
       <p class="muted small">${esc(w.city)} · umidade ${w.now.humidity}% · vento ${w.now.wind} km/h</p>
       <div class="days">${w.days.map(day).join('')}</div>`
    )
  }

  function renderQuotes(list, error) {
    if (!list?.length) return body('card-quotes', `<p class="muted">Não consegui as cotações${error ? ` (${esc(error)})` : ''}.</p>`)
    body(
      'card-quotes',
      list
        .map((q) => {
          const up = q.changePct >= 0
          return `<div class="quote"><span>${esc(q.name)}</span><b>${brl(q.value)}</b><em class="${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${Math.abs(q.changePct).toFixed(2).replace('.', ',')}%</em></div>`
        })
        .join('')
    )
  }

  /** Barra de uso. detail é texto (escapado); detailHtml é HTML já pronto (com partes escapadas). */
  function bar(label, pct, detail, extraClass = '', detailHtml = '') {
    const level = pct >= 85 ? 'high' : pct >= 60 ? 'mid' : 'low'
    const small = detailHtml || (detail ? esc(detail) : '')
    return `<div class="meter ${extraClass}"><div class="meter-top"><span>${label}</span><b>${pct}%</b></div><div class="meter-track"><div class="meter-fill ${level}" style="width:${Math.min(100, pct)}%"></div></div>${small ? `<small class="muted">${small}</small>` : ''}</div>`
  }

  const mem = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(1).replace('.', ',')} GB` : `${mb} MB`)
  const speed = (kb) => (kb >= 1024 ? `${(kb / 1024).toFixed(1).replace('.', ',')} MB/s` : `${kb} KB/s`)
  const num = (n) => n.toLocaleString('pt-BR')

  function renderPc(pc) {
    if (!pc) return body('card-pc', '<p class="muted">Não consegui ler o PC.</p>')
    const hot = (c) => (c >= 85 ? 'down' : c >= 75 ? 'warn' : '')
    const cpuTemp = pc.cpuTemp
      ? ` <small class="${hot(pc.cpuTemp.c)}" title="${pc.cpuTemp.source === 'aproximada' ? 'Aproximada: sensor térmico do Windows. Para a leitura exata, deixe o LibreHardwareMonitor aberto.' : 'Sensor do processador'}">🌡 ${pc.cpuTemp.source === 'aproximada' ? '≈' : ''}${pc.cpuTemp.c} °C</small>`
      : ''
    const meters = [
      bar(`Processador${cpuTemp}`, pc.cpuPct, `${pc.cpuModel} · ${pc.cores} núcleos`),
      bar('Memória', pc.ramPct, `${num(pc.ramUsedGb)} de ${num(pc.ramTotalGb)} GB`)
    ]
    if (pc.gpu) {
      // A temperatura vai ao lado do nome (não some cortada no fim da linha).
      const temp = pc.gpu.tempC != null ? ` <small class="${pc.gpu.tempC >= 80 ? 'down' : pc.gpu.tempC >= 70 ? 'warn' : ''}">🌡 ${pc.gpu.tempC} °C</small>` : ''
      meters.push(bar(`Placa de vídeo${temp}`, pc.gpu.usagePct, `${pc.gpu.name} · VRAM ${mem(pc.gpu.vramUsedMb)} de ${mem(pc.gpu.vramTotalMb)}`))
    }
    const disks = pc.disks.map((d) => bar(`Disco ${esc(d.drive)}${d.label ? ` <small>${esc(d.label)}</small>` : ''}`, d.usedPct, `${num(d.freeGb)} GB livres de ${num(d.totalGb)} GB`, 'disk')).join('')
    const apps = pc.apps.length
      ? `<ul class="apps">${pc.apps.map((a) => `<li><span>${esc(a.name)}${a.count > 1 ? ` <small>×${a.count}</small>` : ''}</span><b>${mem(a.memoryMb)}</b></li>`).join('')}</ul>`
      : '<p class="muted small">Carregando…</p>'
    const info = [
      pc.windows && ['Sistema', pc.windows],
      ['Nome do PC', pc.hostname],
      pc.ip && ['IP na rede', pc.ip],
      ['Ligado há', `${pc.uptimeH} h`],
      pc.net && ['Internet agora', `↓ ${speed(pc.net.downKBs)} · ↑ ${speed(pc.net.upKBs)}`],
      pc.battery && ['Bateria', `${pc.battery.pct}%${pc.battery.charging ? ' ⚡ carregando' : ''}`],
      !pc.gpu && pc.gpuName && ['Placa de vídeo', pc.gpuName],
      !pc.cpuTemp && pc.windows && ['Temp. do processador', 'abra o LibreHardwareMonitor para ver']
    ].filter(Boolean)
    body(
      'card-pc',
      `<div class="pc-meters">${meters.join('')}</div>
       ${disks ? `<div class="pc-disks">${disks}</div>` : ''}
       <div class="pc-bottom">
         <div><h4>Mais usando memória</h4>${apps}</div>
         <div><h4>Sistema</h4><dl class="pc-info">${info.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>
       </div>`
    )
  }

  /** O card do PC atualiza mais rápido que o resto (a cada 5 s). */
  async function refreshPc() {
    try {
      const res = await window.KairosApi('/api/pc')
      if (res.ok) renderPc(await res.json())
    } catch {
      /* tenta de novo no próximo ciclo */
    }
  }

  // -------------------------------------------------------------------------
  // Mapa do tempo (embed grátis do Windy, sem chave)
  // -------------------------------------------------------------------------

  const windy = { lat: -15, lng: -50, zoom: 4, layer: 'wind', hidden: false, loadedSrc: '' }
  try {
    windy.hidden = localStorage.getItem('kairos.windyHidden') === '1'
  } catch {
    /* sem armazenamento: começa aberto */
  }

  function windySrc() {
    const p = new URLSearchParams({
      lat: windy.lat.toFixed(3),
      lon: windy.lng.toFixed(3),
      detailLat: windy.lat.toFixed(3),
      detailLon: windy.lng.toFixed(3),
      zoom: String(windy.zoom),
      level: 'surface',
      overlay: windy.layer,
      product: windy.layer === 'radar' ? 'radar' : 'ecmwf',
      menu: '',
      message: 'true',
      marker: 'true',
      calendar: 'now',
      pressure: '',
      type: 'map',
      location: 'coordinates',
      detail: '',
      metricWind: 'km/h',
      metricTemp: '°C',
      radarRange: '-1'
    })
    return `https://embed.windy.com/embed2.html?${p}`
  }

  function renderWindy() {
    const frame = $('windy-frame')
    $('windy-toggle').textContent = windy.hidden ? 'Mostrar' : 'Esconder'
    $('card-windy').classList.toggle('collapsed', windy.hidden)
    document.querySelectorAll('#windy-layers button').forEach((b) => b.classList.toggle('on', b.dataset.layer === windy.layer))
    if (windy.hidden) {
      frame.innerHTML = ''
      windy.loadedSrc = ''
      return
    }
    const src = windySrc()
    if (src === windy.loadedSrc) return
    windy.loadedSrc = src
    frame.innerHTML = ''
    const f = document.createElement('iframe')
    f.src = src
    f.title = 'Mapa do tempo (Windy)'
    f.loading = 'lazy'
    f.allow = 'fullscreen'
    frame.append(f)
  }

  document.querySelectorAll('#windy-layers button').forEach((b) => {
    b.onclick = () => {
      windy.layer = b.dataset.layer
      if (windy.hidden) windy.hidden = false
      renderWindy()
    }
  })
  $('windy-toggle').onclick = () => {
    windy.hidden = !windy.hidden
    try {
      localStorage.setItem('kairos.windyHidden', windy.hidden ? '1' : '0')
    } catch {
      /* ignora */
    }
    renderWindy()
  }

  function renderNews(list, error) {
    if (!list?.length) return body('card-news', `<p class="muted">Não consegui as notícias${error ? ` (${esc(error)})` : ''}.</p>`)
    body(
      'card-news',
      `<ul class="news-list">${list
        .map((n) => `<li><a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a><small>${esc(n.source)} · ${ago(n.at)}</small></li>`)
        .join('')}</ul>`
    )
  }

  async function refresh() {
    if (loading) return
    loading = true
    $('painel-refresh').disabled = true
    try {
      const res = await window.KairosApi('/api/painel')
      const d = await res.json()
      userName = d.user
      greeting(userName)
      renderWeather(d.weather, d.city, d.errors?.weather)
      // O mapa abre na cidade do clima (só na primeira vez: depois respeita o que a pessoa escolheu).
      if (d.weather && !windy.custom) {
        windy.lat = d.weather.lat
        windy.lng = d.weather.lng
        windy.zoom = 7
      }
      renderWindy()
      renderQuotes(d.quotes, d.errors?.quotes)
      renderPc(d.pc)
      renderNews(d.news, d.errors?.news)
    } catch (e) {
      body('card-news', `<p class="muted">Erro ao carregar o painel: ${esc(e.message)}</p>`)
    } finally {
      loading = false
      $('painel-refresh').disabled = false
    }
  }

  $('painel-refresh').onclick = refresh

  function showBriefing(text) {
    const card = $('card-briefing')
    card.hidden = false
    card.querySelector('.card-body').innerHTML = text
      .split('\n')
      .map((l) => `<p>${esc(l)}</p>`)
      .join('')
    card.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  $('painel-briefing').onclick = async () => {
    const b = $('painel-briefing')
    b.disabled = true
    try {
      const d = await (await window.KairosApi('/api/briefing')).json()
      showBriefing(d.text ?? 'Não consegui montar o resumo.')
    } catch (e) {
      showBriefing(`Não consegui montar o resumo: ${e.message}`)
    } finally {
      b.disabled = false
    }
  }

  window.KairosPainel = {
    activate() {
      refresh()
      clearInterval(timer)
      clearInterval(clock)
      timer = setInterval(refresh, 120_000)
      clearInterval(pcTimer)
      pcTimer = setInterval(refreshPc, 5000)
      clock = setInterval(() => greeting(userName), 30_000)
    },
    deactivate() {
      clearInterval(timer)
      clearInterval(clock)
      clearInterval(pcTimer)
    },
    refresh() {
      if (document.querySelector('[data-view="painel"]').classList.contains('active')) refresh()
    },
    /** Pedido vindo do Kairos (ferramenta mapa_do_tempo). */
    handle(event) {
      if (event.briefing) return showBriefing(event.briefing)
      if (!event.windy) return
      const names = { vento: 'wind', chuva: 'rain', nuvens: 'clouds', temperatura: 'temp', radar: 'radar' }
      windy.layer = names[event.windy.layer] ?? windy.layer
      if (typeof event.windy.lat === 'number') {
        windy.lat = event.windy.lat
        windy.lng = event.windy.lng
        windy.zoom = 7
        windy.custom = true
      }
      windy.hidden = false
      renderWindy()
      $('card-windy').scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }
})()
