// Aba Conteúdo: temas e hashtags, busca no YouTube/TikTok/Instagram, filtros, a melhor opção
// pra postar agora e outras ideias (com gancho, roteiro e legenda).

;(() => {
  const $ = (id) => document.getElementById(id)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const api = (path, init) =>
    window.KairosApi(path, init).then(async (r) => {
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d?.error ?? `erro ${r.status}`)
      return d
    })
  const send = (method, path, body) => api(path, { method, body: JSON.stringify(body ?? {}) })
  const views = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} mi` : n >= 1e3 ? `${Math.round(n / 1e3)} mil` : String(Math.round(n)))
  const KIND = { reels: '🎞 Reels', short: '📱 Short', tiktok: '🎵 TikTok', video: '▶ Vídeo', post: '🖼 Post', carrossel: '🗂 Carrossel' }
  const NAMES = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram' }

  let store = { topics: [], hashtags: [], tags: [], about: '', ideas: [], apify: false }
  let data = null // resultado da busca
  let shown = [] // depois dos filtros

  const perDay = (i) => i.views / Math.max(1, i.ageDays === 999 ? 30 : i.ageDays)
  const engagement = (i) => (i.views > 0 && (i.likes || i.comments) ? (i.likes + i.comments) / i.views : 0)

  // -------------------------------------------------------------------------
  // Temas, hashtags e "sobre você"
  // -------------------------------------------------------------------------

  async function load() {
    try {
      store = await api('/api/conteudo')
      renderSetup()
      renderSaved()
    } catch (e) {
      $('ct-status').textContent = `Erro: ${e.message}`
    }
  }

  function chips(box, list, prefix, onRemove) {
    box.innerHTML = list.map((t, i) => `<span class="ct-chip">${prefix}${esc(t)}<button type="button" data-i="${i}" title="Tirar">×</button></span>`).join('') || '<span class="muted small">(automáticas pelos temas)</span>'
    box.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => onRemove(Number(b.dataset.i))))
  }

  function renderSetup() {
    chips($('ct-chips'), store.topics, '', (i) => saveSetup({ temas: store.topics.filter((_, n) => n !== i) }))
    chips($('ct-tags'), store.hashtags, '#', (i) => saveSetup({ hashtags: store.hashtags.filter((_, n) => n !== i) }))
    if (document.activeElement !== $('ct-about')) $('ct-about').value = store.about
    // TikTok/Instagram só com o Apify configurado.
    document.querySelectorAll('.ct-plat input').forEach((cb) => {
      if (cb.value === 'youtube') return
      cb.disabled = !store.apify
      if (!store.apify) cb.checked = false
      cb.parentElement.classList.toggle('off', !store.apify)
    })
    const tags = store.tags ?? []
    $('ct-social').innerHTML = store.apify
      ? `TikTok e Instagram pelas hashtags: ${tags.map((t) => `#${esc(t)}`).join(' ')}. (Cada busca gasta um pouco do crédito grátis do Apify; os resultados ficam guardados por 12 h.)`
      : `TikTok e Instagram não liberam esses números de graça. Pra incluir, crie a conta grátis no Apify e ponha o token em <code>KAIROS_APIFY</code> no .env (veja o README). Enquanto isso, abra direto: ${tags
          .slice(0, 4)
          .map((t) => `<a href="https://www.tiktok.com/tag/${encodeURIComponent(t)}" target="_blank" rel="noopener">TikTok #${esc(t)}</a> · <a href="https://www.instagram.com/explore/tags/${encodeURIComponent(t)}/" target="_blank" rel="noopener">Instagram #${esc(t)}</a>`)
          .join(' · ')} · <a href="https://ads.tiktok.com/business/creativecenter/inspiration/popular/hashtag/pc/pt?region=BR" target="_blank" rel="noopener">Tendências do TikTok (Creative Center)</a>`
  }

  async function saveSetup({ temas, hashtags, sobre }) {
    if (temas && !temas.length) return window.toast?.('Deixe pelo menos um tema.')
    const s = await send('POST', '/api/conteudo/temas', { temas: temas ?? store.topics, hashtags: hashtags ?? store.hashtags, sobre: sobre ?? store.about })
    store = { ...store, ...s, tags: s.hashtags.length ? s.hashtags : store.tags }
    load()
  }

  $('ct-topic-form').onsubmit = (e) => {
    e.preventDefault()
    const t = $('ct-topic').value.trim()
    if (!t) return
    if (store.topics.length >= 8) return window.toast?.('No máximo 8 temas.')
    $('ct-topic').value = ''
    saveSetup({ temas: [...store.topics, t] })
  }
  $('ct-tag-form').onsubmit = (e) => {
    e.preventDefault()
    const t = $('ct-tag').value.trim().replace(/^#/, '')
    if (!t) return
    if (store.hashtags.length >= 8) return window.toast?.('No máximo 8 hashtags.')
    $('ct-tag').value = ''
    saveSetup({ hashtags: [...store.hashtags, t] })
  }
  $('ct-about').onchange = () => saveSetup({ sobre: $('ct-about').value })

  // -------------------------------------------------------------------------
  // Buscar e filtrar
  // -------------------------------------------------------------------------

  $('ct-go').onclick = async () => {
    const btn = $('ct-go')
    btn.disabled = true
    if ($('ct-about').value !== store.about) await saveSetup({ sobre: $('ct-about').value }).catch(() => {})
    const plataformas = [...document.querySelectorAll('.ct-plat input:checked')].map((c) => c.value)
    if (!plataformas.length) {
      btn.disabled = false
      return window.toast?.('Escolha pelo menos uma rede.')
    }
    $('ct-status').textContent = `Buscando em ${plataformas.map((p) => NAMES[p]).join(', ')}…${plataformas.length > 1 ? ' (TikTok e Instagram podem levar até 2 minutos)' : ''}`
    try {
      setData(await send('POST', '/api/conteudo/buscar', { dias: Number($('ct-days').value), plataformas }))
      $('ct-filters-card').scrollIntoView({ behavior: 'smooth', block: 'start' })
    } catch (e) {
      $('ct-status').textContent = `Não deu: ${e.message}`
    } finally {
      btn.disabled = false
    }
  }

  function setData(d) {
    data = d
    const counts = Object.keys(NAMES)
      .map((p) => [p, d.items.filter((i) => i.platform === p).length])
      .filter(([, n]) => n)
    $('ct-status').textContent = `${d.items.length} conteúdos dos últimos ${d.days === 1 ? '1 dia' : `${d.days} dias`} (${counts.map(([p, n]) => `${NAMES[p]} ${n}`).join(', ') || 'nenhum'}).${d.notes?.length ? ` ${d.notes.join(' ')}` : ''}${d.errors?.length ? ` Falhou: ${d.errors.join('; ')}` : ''}`
    $('ct-f-plat').innerHTML = counts.map(([p]) => `<label><input type="checkbox" value="${p}" checked /> ${NAMES[p]}</label>`).join('')
    $('ct-f-plat').querySelectorAll('input').forEach((c) => (c.onchange = applyFilters))
    $('ct-filters-card').hidden = false
    $('ct-top-card').hidden = false
    applyFilters()
  }

  function applyFilters() {
    if (!data) return
    const format = $('ct-f-format').value
    const lang = $('ct-f-lang').value
    const min = Number($('ct-f-min').value)
    const ex = $('ct-f-ex').value.toLowerCase().split(',').map((w) => w.trim()).filter(Boolean)
    const plats = [...$('ct-f-plat').querySelectorAll('input:checked')].map((c) => c.value)
    const sort = $('ct-f-sort').value
    const key = sort === 'velocidade' ? perDay : sort === 'engajamento' ? engagement : (i) => i.views
    shown = data.items
      .filter(
        (i) =>
          plats.includes(i.platform) &&
          (format === 'todos' || i.format === format) &&
          (lang === 'todos' || i.lang !== 'en') &&
          i.views >= min &&
          !ex.some((w) => `${i.title} ${i.author}`.toLowerCase().includes(w))
      )
      .sort((a, b) => key(b) - key(a))
    $('ct-count').textContent = `${shown.length} conteúdos com esses filtros. As ideias usam os 45 primeiros da lista.`
    renderList()
  }
  ;['ct-f-format', 'ct-f-lang', 'ct-f-min', 'ct-f-sort'].forEach((id) => ($(id).onchange = applyFilters))
  $('ct-f-ex').oninput = applyFilters

  function renderList() {
    $('ct-videos').innerHTML = shown.length
      ? shown
          .slice(0, 80)
          .map((v) => {
            const eng = engagement(v)
            return `<li><a href="${esc(v.url)}" target="_blank" rel="noopener">${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="ct-noimg"></span>'}</a><div><a href="${esc(v.url)}" target="_blank" rel="noopener"><span class="ct-badge ${v.platform}">${NAMES[v.platform]}</span>${esc(v.title || '(sem legenda)')}</a><small class="ct-metrics">${views(v.views)} views · ${views(perDay(v))}/dia${eng ? ` · ${(eng * 100).toFixed(1).replace('.', ',')}% engajamento` : ''}</small><small>${v.ageDays === 999 ? '' : v.ageDays === 0 ? 'hoje · ' : `há ${v.ageDays} d · `}${v.format === 'curto' ? 'curto' : v.format === 'foto' ? 'foto/carrossel' : 'vídeo'}${v.author ? ` · ${esc(v.author)}` : ''} · ${esc(v.topic)}</small></div></li>`
          })
          .join('')
      : '<li class="muted">Nada com esses filtros.</li>'
  }

  // -------------------------------------------------------------------------
  // Melhor opção e ideias
  // -------------------------------------------------------------------------

  $('ct-ideas-go').onclick = async () => {
    if (!shown.length) return window.toast?.('Nada pra analisar com esses filtros.')
    const btn = $('ct-ideas-go')
    btn.disabled = true
    btn.textContent = 'Pensando…'
    try {
      const itens = shown.slice(0, 45).map(({ platform, id, title, author, views, likes, comments, ageDays, format, seconds, topic, lang }) => ({ platform, id, title: title.slice(0, 160), author, views, likes, comments, ageDays, format, seconds, topic, lang, url: '', thumb: '' }))
      renderAnalysis(await send('POST', '/api/conteudo/analisar', { itens, foco: $('ct-focus').value }))
      $('ct-best-card').scrollIntoView({ behavior: 'smooth', block: 'start' })
    } catch (e) {
      window.toast?.(`Não deu: ${e.message}`)
    } finally {
      btn.disabled = false
      btn.textContent = '✨ Achar a melhor opção'
    }
  }

  function ideaCard(i, n, mode) {
    const btn = mode === 'saved' ? '✕' : '☆'
    return `<div class="xm-idea ct-idea"><button type="button" data-n="${n}" title="${mode === 'saved' ? 'Apagar' : 'Salvar'}">${btn}</button>
      <small class="ct-kind">${esc(KIND[i.kind] ?? i.kind)}${i.platform ? ` · ${esc(i.platform)}` : ''}</small>
      <b>${esc(i.title)}</b>
      ${i.why ? `<p class="ct-why">${esc(i.why)}</p>` : ''}
      ${i.hook ? `<p><span class="ct-label">Gancho:</span> ${esc(i.hook)}</p>` : ''}
      ${i.script?.length ? `<ol>${i.script.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}
      ${i.caption ? `<p class="ct-caption">${esc(i.caption)}</p><button type="button" class="ct-copy" data-copy="${n}">Copiar legenda</button>` : ''}
      ${i.basedOn ? `<small>Inspirado em: ${esc(i.basedOn)}</small>` : ''}</div>`
  }

  function bindIdeas(box, ideas, saved) {
    box.querySelectorAll('[data-n]').forEach((b) => {
      const idea = ideas[Number(b.dataset.n)]
      b.onclick = saved
        ? () => send('DELETE', `/api/conteudo/ideias?id=${idea.id}`).then(load)
        : () =>
            send('POST', '/api/conteudo/ideias', idea).then(() => {
              b.textContent = '★'
              b.disabled = true
              load()
            })
    })
    box.querySelectorAll('[data-copy]').forEach((b) => {
      b.onclick = async () => {
        try {
          await navigator.clipboard.writeText(ideas[Number(b.dataset.copy)].caption)
          window.toast?.('Legenda copiada.')
        } catch {
          window.toast?.('Não deu para copiar automaticamente: selecione o texto.')
        }
      }
    })
  }

  function renderAnalysis(a) {
    $('ct-best-card').hidden = !a.best
    if (a.best) {
      $('ct-best').innerHTML = ideaCard(a.best, 0, 'new')
      bindIdeas($('ct-best'), [a.best], false)
    }
    $('ct-formats-card').hidden = !a.formats?.length && !a.summary
    $('ct-summary').textContent = a.summary ?? ''
    $('ct-formats').innerHTML = (a.formats ?? [])
      .map((f) => `<li><b>${esc(f.name)}</b>${f.avgViews ? ` <small>~${views(f.avgViews)} views</small>` : ''}${f.platforms ? ` <small>· ${esc(f.platforms)}</small>` : ''}<p>${esc(f.why)}</p>${f.examples?.length ? `<small>Ex.: ${f.examples.map((x) => `“${esc(x)}”`).join(' · ')}</small>` : ''}</li>`)
      .join('')
    $('ct-ideas-card').hidden = !a.ideas?.length
    $('ct-ideas').innerHTML = (a.ideas ?? []).map((i, n) => ideaCard(i, n, 'new')).join('')
    bindIdeas($('ct-ideas'), a.ideas ?? [], false)
  }

  function renderSaved() {
    const box = $('ct-saved')
    box.innerHTML = store.ideas.length ? store.ideas.map((i, n) => ideaCard(i, n, 'saved')).join('') : '<p class="muted small">Nenhuma ideia salva. Clique na ☆ das que gostar.</p>'
    bindIdeas(box, store.ideas, true)
  }

  window.KairosConteudo = {
    activate: load,
    deactivate() {},
    handle(event) {
      load()
      if (event.result) setData(event.result)
      if (event.analysis) renderAnalysis(event.analysis)
    }
  }
})()
