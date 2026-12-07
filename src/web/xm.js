// Aba Xeque Mate: pedidos, estoque, ideias de estampa e legendas.

;(() => {
  const $ = (id) => document.getElementById(id)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const brl = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  const api = (path, init) =>
    window.KairosApi(path, init).then(async (r) => {
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d?.error ?? `erro ${r.status}`)
      return d
    })
  const send = (method, path, body) => api(path, { method, body: JSON.stringify(body ?? {}) })
  const fail = (e) => window.toast?.(`Não deu: ${e.message}`)

  let data = null
  const STATUS_LABEL = { novo: '🆕 novo', produzindo: '🧵 produzindo', pronto: '📦 pronto', enviado: '🚚 enviado', entregue: '✅ entregue', cancelado: '✖ cancelado' }

  async function reload() {
    try {
      data = await api('/api/xm')
      render()
    } catch (e) {
      $('xm-summary').textContent = `Erro: ${e.message}`
    }
  }

  function render() {
    const s = data.summary
    $('xm-summary').textContent = `Este mês: ${s.monthOrders} pedidos · ${brl(s.monthRevenue)} vendidos · ${brl(s.toReceive)} a receber · ${s.open} em aberto${s.lowStock.length ? ` · acabando: ${s.lowStock.slice(0, 3).join(', ')}` : ''}`
    renderOrders()
    renderStock()
    renderIdeas($('xm-idea-saved'), data.ideas, true)
  }

  function renderOrders() {
    const showDone = $('xm-show-done').checked
    const list = data.orders
      .filter((o) => showDone || !['entregue', 'cancelado'].includes(o.status))
      .sort((a, b) => b.created - a.created)
    $('xm-order-list').innerHTML = list.length
      ? list
          .map(
            (o) => `<li data-id="${esc(o.id)}"><div class="xm-main"><span><b>${esc(o.client)}</b> · ${esc(o.items)}</span><small>#${esc(o.id)} · ${new Date(o.created).toLocaleDateString('pt-BR')} · ${brl(o.value)}${o.note ? ` · ${esc(o.note)}` : ''}</small></div>
            <select data-status>${data.statuses.map((st) => `<option value="${st}" ${st === o.status ? 'selected' : ''}>${STATUS_LABEL[st] ?? st}</option>`).join('')}</select>
            <button type="button" class="paid ${o.paid ? 'ok' : ''}" data-paid>${o.paid ? '✔ pago' : '$ falta pagar'}</button>
            <button type="button" class="del" data-del title="Apagar">✕</button></li>`
          )
          .join('')
      : '<li class="muted">Nenhum pedido em aberto.</li>'
    $('xm-order-list').querySelectorAll('li[data-id]').forEach((li) => {
      const id = li.dataset.id
      li.querySelector('[data-status]').onchange = (e) => send('PATCH', `/api/xm/pedido?id=${id}`, { status: e.target.value }).then(reload, fail)
      li.querySelector('[data-paid]').onclick = () => send('PATCH', `/api/xm/pedido?id=${id}`, { pago: !data.orders.find((o) => o.id === id)?.paid }).then(reload, fail)
      li.querySelector('[data-del]').onclick = () => confirm('Apagar este pedido?') && send('DELETE', `/api/xm/pedido?id=${id}`).then(reload, fail)
    })
  }

  function renderStock() {
    const sizes = data.sizes
    const t = $('xm-stock-table')
    if (!data.stock.length) {
      t.innerHTML = '<tr><td class="muted">Nenhum modelo. Cadastre abaixo.</td></tr>'
      return
    }
    t.innerHTML =
      `<tr><th>Modelo</th>${sizes.map((z) => `<th>${z}</th>`).join('')}<th>Total</th><th></th></tr>` +
      data.stock
        .map((i) => {
          const total = sizes.reduce((n, z) => n + (i.sizes[z] ?? 0), 0)
          return `<tr data-id="${esc(i.id)}"><td>${esc(i.model)}${i.color ? ` <small class="muted">${esc(i.color)}</small>` : ''}${i.price ? `<br><small class="muted">${brl(i.price)}</small>` : ''}</td>${sizes
            .map((z) => {
              const n = i.sizes[z] ?? 0
              return `<td class="${n === 0 ? 'zero' : n <= 2 ? 'low' : ''}"><span class="qty"><button type="button" data-z="${z}" data-d="-1">−</button>${n}<button type="button" data-z="${z}" data-d="1">+</button></span></td>`
            })
            .join('')}<td><b>${total}</b></td><td><button type="button" class="del" data-del title="Apagar modelo">✕</button></td></tr>`
        })
        .join('')
    t.querySelectorAll('tr[data-id]').forEach((tr) => {
      const id = tr.dataset.id
      tr.querySelectorAll('[data-z]').forEach((b) => (b.onclick = () => send('PATCH', `/api/xm/estoque?id=${id}`, { tamanho: b.dataset.z, delta: Number(b.dataset.d) }).then(reload, fail)))
      tr.querySelector('[data-del]').onclick = () => confirm('Apagar este modelo do estoque?') && send('DELETE', `/api/xm/estoque?id=${id}`).then(reload, fail)
    })
  }

  function renderIdeas(box, ideas, saved) {
    box.innerHTML = ideas.length
      ? ideas
          .map(
            (i, n) => `<div class="xm-idea"><button type="button" data-n="${n}" title="${saved ? 'Apagar' : 'Salvar'}">${saved ? '✕' : '☆'}</button><b>${esc(i.title)}</b>${i.phrase ? `<q>${esc(i.phrase)}</q>` : ''}<p>${esc(i.concept)}</p><small>🎨 ${esc(i.colors)}</small><small>📍 ${esc(i.placement)}</small></div>`
          )
          .join('')
      : saved
      ? '<p class="muted small">Nenhuma ideia salva. Gere algumas e clique na ☆.</p>'
      : ''
    box.querySelectorAll('[data-n]').forEach((b) => {
      const idea = ideas[Number(b.dataset.n)]
      b.onclick = saved
        ? () => send('DELETE', `/api/xm/ideias?id=${idea.id}`).then(reload, fail)
        : () =>
            send('POST', '/api/xm/ideias', idea).then(() => {
              b.textContent = '★'
              b.disabled = true
              reload()
            }, fail)
    })
  }

  $('xm-show-done').onchange = renderOrders
  $('xm-order-form').onsubmit = (e) => {
    e.preventDefault()
    send('POST', '/api/xm/pedido', { cliente: $('xm-o-client').value, itens: $('xm-o-items').value, valor: $('xm-o-value').value, pago: $('xm-o-paid').checked }).then(() => {
      ;['xm-o-client', 'xm-o-items', 'xm-o-value'].forEach((id) => ($(id).value = ''))
      $('xm-o-paid').checked = false
      reload()
    }, fail)
  }
  $('xm-stock-form').onsubmit = (e) => {
    e.preventDefault()
    send('POST', '/api/xm/estoque', { modelo: $('xm-s-model').value, cor: $('xm-s-color').value, preco: $('xm-s-price').value, tamanhos: {} }).then(() => {
      ;['xm-s-model', 'xm-s-color', 'xm-s-price'].forEach((id) => ($(id).value = ''))
      reload()
    }, fail)
  }
  $('xm-idea-form').onsubmit = async (e) => {
    e.preventDefault()
    const btn = e.submitter ?? $('xm-idea-form').querySelector('button')
    btn.disabled = true
    $('xm-idea-new').innerHTML = '<p class="muted small">Pensando nas estampas…</p>'
    try {
      renderIdeas($('xm-idea-new'), await send('POST', '/api/xm/ideias/gerar', { tema: $('xm-idea-theme').value }), false)
    } catch (err) {
      $('xm-idea-new').innerHTML = `<p class="muted small">Não deu: ${esc(err.message)}</p>`
    } finally {
      btn.disabled = false
    }
  }
  $('xm-cap-form').onsubmit = async (e) => {
    e.preventDefault()
    $('xm-cap-out').value = 'Escrevendo…'
    try {
      $('xm-cap-out').value = (await send('POST', '/api/xm/legenda', { produto: $('xm-cap-product').value, tom: $('xm-cap-tone').value })).text
    } catch (err) {
      $('xm-cap-out').value = `Não deu: ${err.message}`
    }
  }
  $('xm-cap-copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('xm-cap-out').value)
      window.toast?.('Legenda copiada.')
    } catch {
      $('xm-cap-out').select()
      document.execCommand('copy')
    }
  }

  window.KairosXm = {
    activate: reload,
    deactivate() {},
    reload() {
      if (document.querySelector('[data-view="xm"]').classList.contains('active')) reload()
    },
    handle(event) {
      reload()
      if (event.ideas) {
        renderIdeas($('xm-idea-new'), event.ideas, false)
        $('xm-ideas').scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
      if (event.caption) {
        $('xm-cap-out').value = event.caption
        $('xm-caption').scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    }
  }
})()
