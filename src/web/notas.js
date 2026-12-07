// Aba Notas: as notas .md que o Kairos anota. Lista, busca, edita (salva sozinho), cria e apaga.

;(() => {
  const $ = (id) => document.getElementById(id)
  const api = (path, options) => window.KairosApi(path, options)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

  let notes = []
  let current = null // nome do arquivo aberto
  let saved = ''
  let saveTimer = null
  let preview = false

  // -------------------------------------------------------------------------
  // Markdown simples para a prévia (sempre escapando o texto antes).
  // -------------------------------------------------------------------------

  function inline(s) {
    return esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|\W)_(.+?)_(?=\W|$)/g, '$1<em>$2</em>')
      .replace(/`(.+?)`/g, '<code>$1</code>')
  }

  function markdown(text) {
    const out = []
    let list = null
    for (const line of text.split('\n')) {
      const item = line.match(/^\s*[-*]\s+(\[( |x)\]\s+)?(.*)$/i)
      if (item) {
        if (!list) out.push((list = '<ul>'))
        const box = item[1] ? `<input type="checkbox" disabled ${item[2].toLowerCase() === 'x' ? 'checked' : ''}> ` : ''
        out.push(`<li>${box}${inline(item[3])}</li>`)
        continue
      }
      if (list) {
        out.push('</ul>')
        list = null
      }
      const h = line.match(/^(#{1,3})\s+(.*)$/)
      if (h) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`)
      else if (line.trim()) out.push(`<p>${inline(line)}</p>`)
    }
    if (list) out.push('</ul>')
    return out.join('')
  }

  // -------------------------------------------------------------------------
  // Lista
  // -------------------------------------------------------------------------

  async function loadList() {
    const res = await api('/api/notas')
    notes = res.ok ? await res.json() : []
    renderList()
  }

  function renderList() {
    const q = $('notes-search').value.trim().toLowerCase()
    const ul = $('notes-items')
    ul.innerHTML = ''
    const shown = notes.filter((n) => !q || (n.title + ' ' + n.preview).toLowerCase().includes(q))
    for (const n of shown) {
      const li = document.createElement('li')
      li.className = n.file === current ? 'active' : ''
      li.innerHTML = `<b>${esc(n.title)}</b><small>${esc(n.preview || 'Vazia')}</small><time>${new Date(n.modified).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</time>`
      li.onclick = () => open(n.file)
      ul.append(li)
    }
    if (!shown.length) ul.innerHTML = `<li class="none">${q ? 'Nada encontrado.' : 'Nenhuma nota ainda.'}</li>`
  }

  // -------------------------------------------------------------------------
  // Editor
  // -------------------------------------------------------------------------

  function setStatus(text) {
    $('note-status').textContent = text
  }

  function showEditor(on) {
    $('note-empty').hidden = on
    $('note-bar').hidden = !on
    $('note-text').hidden = !on || preview
    $('note-preview').hidden = !on || !preview
  }

  async function open(file) {
    await flush()
    const res = await api(`/api/notas/arquivo?nome=${encodeURIComponent(file)}`)
    if (!res.ok) return setStatus('Não consegui abrir.')
    const { texto } = await res.json()
    current = file
    saved = texto
    $('note-text').value = texto
    $('note-file').textContent = file
    $('note-preview').innerHTML = markdown(texto)
    setStatus('')
    showEditor(true)
    renderList()
    if (!preview) $('note-text').focus()
  }

  async function save() {
    if (!current) return
    const text = $('note-text').value
    if (text === saved) return
    setStatus('Salvando…')
    const res = await api(`/api/notas/arquivo?nome=${encodeURIComponent(current)}`, { method: 'PUT', body: JSON.stringify({ texto: text }) })
    if (res.ok) {
      saved = text
      setStatus('Salvo')
      const n = notes.find((x) => x.file === current)
      if (n) {
        n.modified = Date.now()
        n.title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? n.title
        n.preview = text.replace(/^#.*$/m, '').replace(/[#*_`>-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
        notes.sort((a, b) => b.modified - a.modified)
        renderList()
      }
    } else setStatus('Erro ao salvar')
  }

  /** Salva o que estiver pendente antes de trocar de nota ou de aba. */
  async function flush() {
    clearTimeout(saveTimer)
    await save()
  }

  $('note-text').addEventListener('input', () => {
    setStatus('Editando…')
    clearTimeout(saveTimer)
    saveTimer = setTimeout(save, 1000)
  })

  $('note-text').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault()
      flush()
    }
  })

  $('note-toggle').onclick = async () => {
    await flush()
    preview = !preview
    $('note-toggle').textContent = preview ? 'Editar' : 'Visualizar'
    $('note-preview').innerHTML = markdown($('note-text').value)
    showEditor(Boolean(current))
  }

  $('notes-search').addEventListener('input', renderList)

  $('notes-new').onclick = async () => {
    const res = await api('/api/notas/nova', { method: 'POST', body: JSON.stringify({ titulo: `Nota de ${new Date().toLocaleDateString('pt-BR')}` }) })
    if (!res.ok) return
    const { nome } = await res.json()
    await loadList()
    preview = false
    $('note-toggle').textContent = 'Visualizar'
    await open(nome)
    // Cursor no fim do título para já renomear.
    const ta = $('note-text')
    ta.setSelectionRange(ta.value.indexOf('\n'), ta.value.indexOf('\n'))
  }

  // Apagar pede um segundo clique (sem janela de confirmação do navegador).
  let deleteArmed = null
  $('note-delete').onclick = async () => {
    if (!current) return
    if (!deleteArmed) {
      $('note-delete').textContent = 'Confirmar?'
      deleteArmed = setTimeout(() => {
        $('note-delete').textContent = 'Apagar'
        deleteArmed = null
      }, 3000)
      return
    }
    clearTimeout(deleteArmed)
    deleteArmed = null
    $('note-delete').textContent = 'Apagar'
    const res = await api(`/api/notas/arquivo?nome=${encodeURIComponent(current)}`, { method: 'DELETE' })
    if (!res.ok) return setStatus('Não consegui apagar.')
    current = null
    saved = ''
    showEditor(false)
    loadList()
  }

  window.KairosNotas = {
    activate() {
      loadList()
    },
    deactivate() {
      flush()
    }
  }
})()
