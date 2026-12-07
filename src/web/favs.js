// Favoritos na página: a lista vem do servidor e cada aba usa as estrelas daqui.
// window.KairosFavs.star(kind, item, name) devolve uma estrela que liga/desliga e se atualiza sozinha.

;(() => {
  let list = []
  const listeners = new Set()
  const stars = new Set()

  const ready = window
    .KairosApi('/api/favoritos')
    .then((r) => r.json())
    .then((l) => {
      list = Array.isArray(l) ? l : []
      notify()
    })
    .catch(() => {})

  function notify() {
    for (const s of stars) {
      if (!s.isConnected) {
        stars.delete(s)
        continue
      }
      paint(s)
    }
    for (const fn of listeners) fn(list)
  }

  const has = (kind, id) => list.some((f) => f.kind === kind && f.id === String(id))

  function paint(el) {
    const on = has(el.dataset.kind, el.dataset.id)
    el.classList.toggle('on', on)
    el.textContent = on ? '★' : '☆'
    el.title = on ? 'Tirar dos favoritos' : 'Adicionar aos favoritos'
    el.setAttribute('aria-pressed', String(on))
  }

  async function toggle(kind, item, name) {
    const id = String(item.id)
    if (has(kind, id)) {
      list = list.filter((f) => !(f.kind === kind && f.id === id))
      notify()
      await window.KairosApi(`/api/favoritos?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    } else {
      list = [{ kind, id, name, data: item, at: Date.now() }, ...list]
      notify()
      await window.KairosApi('/api/favoritos', { method: 'POST', body: JSON.stringify({ kind, id, name, data: item }) })
    }
  }

  /** Estrela clicável (span, para poder ficar dentro de cards que já são botões). */
  function star(kind, item, name, extraClass = '') {
    const el = document.createElement('span')
    el.className = `fav-star ${extraClass}`.trim()
    el.setAttribute('role', 'button')
    el.tabIndex = 0
    el.dataset.kind = kind
    el.dataset.id = String(item.id)
    const go = (e) => {
      e.stopPropagation()
      e.preventDefault()
      toggle(kind, item, name)
    }
    el.addEventListener('click', go)
    el.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && go(e))
    paint(el)
    stars.add(el)
    return el
  }

  window.KairosFavs = {
    ready,
    list: (kind) => (kind ? list.filter((f) => f.kind === kind) : list.slice()),
    has,
    toggle,
    star,
    onChange: (fn) => listeners.add(fn)
  }
})()
