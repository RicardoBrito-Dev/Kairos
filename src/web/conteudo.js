// Aba Conteúdo: temas acompanhados, o que está bombando no YouTube, formatos que dão views
// e ideias de reels/shorts/posts (com gancho, roteiro e legenda).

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
  const views = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} mi` : n >= 1e3 ? `${Math.round(n / 1e3)} mil` : String(n))
  const KIND = { reels: '🎞 Reels', short: '📱 Short', video: '▶ Vídeo', post: '🖼 Post', carrossel: '🗂 Carrossel' }

  let store = { topics: [], about: '', ideas: [] }
  let result = null
  let filter = 'all'

  async function load() {
    try {
      store = await api('/api/conteudo')
      renderSetup()
      renderSaved()
    } catch (e) {
      $('ct-status').textContent = `Erro: ${e.message}`
    }
  }

  function renderSetup() {
    $('ct-chips').innerHTML = store.topics.map((t, i) => `<span class="ct-chip">${esc(t)}<button type="button" data-i="${i}" title="Tirar">×</button></span>`).join('')
    $('ct-chips').querySelectorAll('[data-i]').forEach((b) => {
      b.onclick = () => saveTopics(store.topics.filter((_, i) => i !== Number(b.dataset.i)))
    })
    if (document.activeElement !== $('ct-about')) $('ct-about').value = store.about
  }

  async function saveTopics(topics, about) {
    if (!topics.length) return window.toast?.('Deixe pelo menos um tema.')
    store = await send('POST', '/api/conteudo/temas', { temas: topics, sobre: about })
    renderSetup()
  }

  $('ct-topic-form').onsubmit = (e) => {
    e.preventDefault()
    const t = $('ct-topic').value.trim()
    if (!t) return
    if (store.topics.length >= 8) return window.toast?.('No máximo 8 temas.')
    $('ct-topic').value = ''
    saveTopics([...store.topics, t])
  }
  // "Sobre você" salva sozinho ao sair do campo.
  $('ct-about').onchange = () => saveTopics(store.topics, $('ct-about').value)

  function ideaCard(i, n, saved) {
    return `<div class="xm-idea ct-idea"><button type="button" data-n="${n}" title="${saved ? 'Apagar' : 'Salvar'}">${saved ? '✕' : '☆'}</button>
      <small class="ct-kind">${esc(KIND[i.kind] ?? i.kind)}${i.platform ? ` · ${esc(i.platform)}` : ''}</small>
      <b>${esc(i.title)}</b>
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

  function renderSaved() {
    const box = $('ct-saved')
    box.innerHTML = store.ideas.length ? store.ideas.map((i, n) => ideaCard(i, n, true)).join('') : '<p class="muted small">Nenhuma ideia salva. Analise e clique na ☆ das que gostar.</p>'
    bindIdeas(box, store.ideas, true)
  }

  function renderVideos() {
    if (!result) return
    const list = result.videos.filter((v) => filter === 'all' || (filter === 'short' ? v.short : !v.short))
    $('ct-videos').innerHTML = list.length
      ? list
          .map(
            (v) => `<li><a href="${esc(v.url)}" target="_blank" rel="noopener"><img src="${esc(v.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer"></a><div><a href="${esc(v.url)}" target="_blank" rel="noopener">${esc(v.title)}</a><small>${views(v.views)} views · ${v.ageDays === 0 ? 'hoje' : `há ${v.ageDays} d`}${v.short ? ' · SHORT' : ''}${v.channel ? ` · ${esc(v.channel)}` : ''} · ${esc(v.topic)}</small></div></li>`
          )
          .join('')
      : '<li class="muted">Nada nesse filtro.</li>'
  }

  function renderResult(r) {
    result = r
    $('ct-status').textContent = `${r.videos.length} vídeos dos últimos ${r.days} dias analisados.${r.errors?.length ? ` Falhou: ${r.errors.join('; ')}` : ''}`
    $('ct-formats-card').hidden = !r.formats?.length && !r.summary
    $('ct-summary').textContent = r.summary ?? ''
    $('ct-formats').innerHTML = (r.formats ?? [])
      .map((f) => `<li><b>${esc(f.name)}</b>${f.avgViews ? ` <small>~${views(f.avgViews)} views</small>` : ''}<p>${esc(f.why)}</p>${f.examples?.length ? `<small>Ex.: ${f.examples.map((x) => `“${esc(x)}”`).join(' · ')}</small>` : ''}</li>`)
      .join('')
    $('ct-ideas-card').hidden = !r.ideas?.length
    $('ct-ideas').innerHTML = (r.ideas ?? []).map((i, n) => ideaCard(i, n, false)).join('')
    bindIdeas($('ct-ideas'), r.ideas ?? [], false)
    $('ct-top-card').hidden = !r.videos.length
    renderVideos()
  }

  document.querySelectorAll('#ct-filter button').forEach((b) => {
    b.onclick = () => {
      filter = b.dataset.f
      document.querySelectorAll('#ct-filter button').forEach((x) => x.classList.toggle('on', x === b))
      renderVideos()
    }
  })

  $('ct-go').onclick = async () => {
    const btn = $('ct-go')
    btn.disabled = true
    if ($('ct-about').value !== store.about) await saveTopics(store.topics, $('ct-about').value).catch(() => {})
    $('ct-status').textContent = 'Olhando os mais vistos e pensando nas ideias… (uns 20 segundos)'
    try {
      renderResult(await send('POST', '/api/conteudo/analisar', { dias: Number($('ct-days').value), foco: $('ct-focus').value }))
      $('ct-formats-card').scrollIntoView({ behavior: 'smooth', block: 'start' })
    } catch (e) {
      $('ct-status').textContent = `Não deu: ${e.message}`
    } finally {
      btn.disabled = false
    }
  }

  window.KairosConteudo = {
    activate: load,
    deactivate() {},
    handle(event) {
      load()
      if (event.result) renderResult(event.result)
    }
  }
})()
