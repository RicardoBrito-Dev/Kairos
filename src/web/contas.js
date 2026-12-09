// Card "Contas a pagar" do Painel: ler boleto (foto, print, PDF ou linha digitável), conferir,
// salvar, marcar como paga e copiar a linha para pagar no app do banco.

;(() => {
  const $ = (id) => document.getElementById(id)
  if (!$('card-bills')) return
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const api = (path, init) =>
    window.KairosApi(path, init).then(async (r) => {
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error ?? `erro ${r.status}`)
      return d
    })
  const post = (path, body) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const reais = (v) => (v == null ? 'valor não lido' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
  const data = (iso) => (iso ? iso.split('-').reverse().join('/') : 'sem vencimento')
  const today = () => new Date().toLocaleDateString('sv-SE')

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text)
      window.toast?.('Linha copiada. Cole no app do banco.')
    } catch {
      window.prompt?.('Copie a linha:', text)
    }
  }

  async function load() {
    try {
      const d = await api('/api/contas')
      const t = today()
      const total = d.open.reduce((s, c) => s + (c.valor ?? 0), 0)
      $('bills-total').textContent = d.open.length ? `${d.open.length} em aberto · ${reais(total)}` : ''
      $('bills-list').innerHTML = d.open.length
        ? d.open
            .map((c) => {
              const cls = c.vencimento && c.vencimento < t ? 'late' : c.vencimento === t ? 'today' : ''
              return `<li class="${cls}"><span>💸</span><div class="rem-main"><span>${esc(c.text)}</span>${c.linhaFormatada ? `<small><code>${esc(c.linhaFormatada)}</code>${c.conferido ? '' : ' · não conferida'}</small>` : ''}</div>${c.linhaFormatada ? `<button type="button" data-copy="${esc(c.linhaFormatada)}" title="Copiar a linha digitável">📋</button>` : ''}<button type="button" data-pay="${esc(c.id)}" title="Marcar como paga">✓</button><button type="button" data-del="${esc(c.id)}" title="Apagar">✕</button></li>`
            })
            .join('')
        : '<li class="muted">Nenhuma conta em aberto. Leia um boleto aqui embaixo ou cole a linha digitável.</li>'
      $('bills-paid').innerHTML = d.paid.length
        ? d.paid.map((c) => `<li><span>✅</span><div class="rem-main"><span>${esc(c.text)}</span></div><button type="button" data-unpay="${esc(c.id)}" title="Voltar para em aberto">↩</button></li>`).join('')
        : '<li class="muted">Nenhuma ainda.</li>'
      const card = $('card-bills')
      card.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => copy(b.dataset.copy.replace(/\D/g, ''))))
      card.querySelectorAll('[data-pay]').forEach((b) => (b.onclick = () => post('/api/contas/pagar', { id: b.dataset.pay }).then(load)))
      card.querySelectorAll('[data-unpay]').forEach((b) => (b.onclick = () => post('/api/contas/pagar', { id: b.dataset.unpay, paga: false }).then(load)))
      card.querySelectorAll('[data-del]').forEach(
        (b) =>
          (b.onclick = () => {
            if (window.confirm?.('Apagar esta conta?') !== false) api(`/api/contas?id=${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' }).then(load)
          })
      )
    } catch (e) {
      $('bills-list').innerHTML = `<li class="muted">Erro: ${esc(e.message)}</li>`
    }
  }

  function showReading(r) {
    const box = $('bills-read')
    box.hidden = false
    const status = r.conferido ? '<span class="ok">✓ Linha digitável conferida pelos dígitos verificadores.</span>' : r.tipo ? '<span class="warn">⚠ A linha não conferiu: confira o valor e o vencimento no papel.</span>' : '<span class="warn">⚠ Não achei a linha digitável.</span>'
    box.innerHTML = `
      <b>${esc(r.beneficiario || r.origem || 'Conta')}</b>
      <span>${reais(r.valor)} · vence ${data(r.vencimento)}${r.origem ? ` · ${esc(r.origem)}` : ''}</span>
      ${status}
      ${r.linhaFormatada ? `<code>${esc(r.linhaFormatada)}</code>` : ''}
      ${r.avisos.filter((a) => !/dígitos verificadores/.test(a)).map((a) => `<small class="warn">${esc(a)}</small>`).join('')}
      ${r.repetida ? `<small class="warn">Já está salva: ${esc(r.repetida)}</small>` : ''}
      <input id="bills-name" type="text" maxlength="80" value="${esc(r.beneficiario || r.origem || '')}" placeholder="De quem é (luz, internet, aluguel…)" />
      <label class="small">Vencimento <input id="bills-due" type="date" value="${esc(r.vencimento ?? '')}" /></label>
      <small class="muted">Lido por: ${esc(r.via)}</small>
      <div><button class="ghost small-btn" id="bills-save" type="button">Salvar conta</button> <button class="ghost small-btn" id="bills-cancel" type="button">Descartar</button></div>`
    $('bills-cancel').onclick = () => (box.hidden = true)
    $('bills-save').onclick = async () => {
      try {
        await post('/api/contas/salvar', { id: r.id, beneficiario: $('bills-name').value, vencimento: $('bills-due').value })
        box.hidden = true
        window.toast?.('Conta salva. Aviso na véspera e no dia do vencimento.')
        load()
      } catch (e) {
        window.toast?.(`Não deu: ${e.message}`)
      }
    }
  }

  async function read(body, label) {
    const box = $('bills-read')
    box.hidden = false
    box.innerHTML = `<span class="muted">${esc(label)}</span>`
    try {
      showReading(await post('/api/contas/ler', body))
    } catch (e) {
      box.innerHTML = `<span class="warn">Não deu: ${esc(e.message)}</span>`
    }
  }

  $('bills-file').onchange = () => {
    const f = $('bills-file').files?.[0]
    $('bills-file').value = ''
    if (!f) return
    if (f.size > 11 * 1024 * 1024) return window.toast?.('Arquivo grande demais (máximo 11 MB).')
    const fr = new FileReader()
    fr.onload = () => read({ b64: String(fr.result).split(',')[1] }, 'Lendo o boleto… (uns segundos)')
    fr.readAsDataURL(f)
  }
  $('bills-line').onsubmit = (e) => {
    e.preventDefault()
    const q = $('bills-line-q').value.trim()
    if (!q) return
    $('bills-line-q').value = ''
    read({ linha: q }, 'Conferindo a linha…')
  }

  window.KairosBills = { load }
  load()
})()
