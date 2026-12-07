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

  function bar(label, pct, detail) {
    const level = pct >= 85 ? 'high' : pct >= 60 ? 'mid' : 'low'
    return `<div class="meter"><div class="meter-top"><span>${label}</span><b>${pct}%</b></div><div class="meter-track"><div class="meter-fill ${level}" style="width:${Math.min(100, pct)}%"></div></div><small class="muted">${esc(detail)}</small></div>`
  }

  function renderPc(pc) {
    if (!pc) return body('card-pc', '<p class="muted">Não consegui ler o PC.</p>')
    body(
      'card-pc',
      bar('Processador', pc.cpuPct, `${pc.cpuModel} · ${pc.cores} núcleos`) +
        bar('Memória', pc.ramPct, `${pc.ramUsedGb.toLocaleString('pt-BR')} de ${pc.ramTotalGb.toLocaleString('pt-BR')} GB`) +
        `<p class="muted small">Ligado há ${pc.uptimeH} h</p>`
    )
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

  window.KairosPainel = {
    activate() {
      refresh()
      clearInterval(timer)
      clearInterval(clock)
      timer = setInterval(refresh, 120_000)
      clock = setInterval(() => greeting(userName), 30_000)
    },
    deactivate() {
      clearInterval(timer)
      clearInterval(clock)
    },
    refresh() {
      if (document.querySelector('[data-view="painel"]').classList.contains('active')) refresh()
    }
  }
})()
