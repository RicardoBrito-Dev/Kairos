// Card Agenda do Painel: compromissos dos próximos 7 dias (Google Agenda pelo endereço iCal).

;(() => {
  const $ = (id) => document.getElementById(id)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const api = (path, init) =>
    window.KairosApi(path, init).then(async (r) => {
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d?.error ?? `erro ${r.status}`)
      return d
    })
  const hm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

  function dayLabel(t) {
    const d = new Date(t).setHours(0, 0, 0, 0)
    const today = new Date().setHours(0, 0, 0, 0)
    if (d === today) return 'Hoje'
    if (d === today + 86_400_000) return 'Amanhã'
    return new Date(t).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' })
  }

  function render(state) {
    $('agenda-setup').hidden = state.configured
    $('agenda-refresh').hidden = !state.configured
    $('agenda-add').hidden = !state.configured
    $('agenda-off').hidden = !state.configured
    const box = $('agenda-list')
    if (!state.configured) {
      box.innerHTML = ''
      $('agenda-hint').textContent = ''
      return
    }
    const until = new Date().setHours(0, 0, 0, 0) + 7 * 86_400_000
    const list = state.events.filter((e) => e.start < until)
    let html = ''
    let last = ''
    for (const e of list) {
      const label = dayLabel(Math.max(e.start, Date.now()))
      if (label !== last) {
        html += `<div class="agenda-day">${esc(label)}</div>`
        last = label
      }
      const now = !e.allDay && e.start <= Date.now() && e.end > Date.now()
      html += `<div class="agenda-ev ${now ? 'now' : ''}"><b>${e.allDay ? 'dia todo' : now ? 'agora' : `${hm(e.start)}–${hm(e.end)}`}</b><div><span>${esc(e.title)}</span>${e.place ? `<small>📍 ${esc(e.place)}</small>` : ''}</div></div>`
    }
    box.innerHTML = html || '<p class="muted small">Nada na agenda nos próximos 7 dias.</p>'
    const when = state.fetched ? `atualizada às ${hm(state.fetched)}` : 'ainda não baixou'
    $('agenda-hint').textContent = `${state.urls.length} ${state.urls.length === 1 ? 'agenda' : 'agendas'} · ${when}. Aviso antes de cada compromisso.${state.errors?.length ? ` Problema: ${state.errors.join('; ')}` : ''}`
  }

  async function load(focus = false) {
    try {
      render(await api('/api/agenda'))
      if (focus) $('card-agenda').scrollIntoView({ behavior: 'smooth', block: 'start' })
    } catch (e) {
      $('agenda-list').innerHTML = `<p class="muted small">Erro: ${esc(e.message)}</p>`
    }
  }

  $('agenda-form').onsubmit = async (e) => {
    e.preventDefault()
    const url = $('agenda-url').value.trim()
    if (!url) return
    $('agenda-hint').textContent = 'Baixando a agenda…'
    try {
      render(await api('/api/agenda', { method: 'POST', body: JSON.stringify({ url }) }))
      $('agenda-url').value = ''
    } catch (err) {
      $('agenda-hint').textContent = `Não deu: ${err.message}`
    }
  }
  $('agenda-add').onclick = () => {
    $('agenda-setup').hidden = !$('agenda-setup').hidden
    if (!$('agenda-setup').hidden) $('agenda-url').focus()
  }
  $('agenda-refresh').onclick = async () => render(await api('/api/agenda/atualizar', { method: 'POST' }).catch(() => ({ configured: true, events: [], urls: [], errors: ['sem conexão'] })))
  $('agenda-off').onclick = async () => {
    if (!confirm('Desligar a agenda? (o Kairos esquece o endereço; dá pra colar de novo depois)')) return
    render(await api('/api/agenda', { method: 'DELETE' }))
  }

  window.KairosAgenda = { load }
  load()
  // O "agora" e o "hoje" mudam com o tempo.
  setInterval(() => document.querySelector('[data-view="painel"]')?.classList.contains('active') && load(), 60_000)
})()
