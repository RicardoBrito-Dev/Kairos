// Janela "Celular" (só no PC): liga o modo celular e mostra o QR code para parear.

;(() => {
  const $ = (id) => document.getElementById(id)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const QR_LIB = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js'
  const onPhone = !['127.0.0.1', 'localhost'].includes(location.hostname)

  // No celular, não há o que configurar.
  if (onPhone) {
    $('mobile-open')?.remove()
    document.body.classList.add('on-phone')
    return
  }

  let status = null
  let chosen = 0

  function loadQr() {
    if (window.qrcode) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = QR_LIB
      s.onload = resolve
      s.onerror = reject
      document.head.append(s)
    })
  }

  async function api(method = 'GET', path = '/api/celular', body) {
    const res = await window.KairosApi(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) })
    return res.json()
  }

  async function render() {
    const s = status
    $('mobile-toggle').checked = s.enabled
    $('mobile-body').hidden = !s.enabled
    $('mobile-error').textContent = s.error ? `Não consegui ligar: ${s.error}` : ''
    if (!s.enabled) return
    if (!s.addresses.length) {
      $('mobile-qr').innerHTML = '<p class="muted">Este PC não está conectado a nenhuma rede.</p>'
      return
    }
    chosen = Math.min(chosen, s.addresses.length - 1)
    $('mobile-addrs').innerHTML = s.addresses
      .map((a, i) => `<button class="chip-btn${i === chosen ? ' on' : ''}" data-i="${i}">${a.kind === 'wifi' ? '📶 Wi-Fi de casa' : a.kind === 'tailscale' ? '🌐 Tailscale (de qualquer lugar)' : 'Outra rede'} · ${esc(a.ip)}</button>`)
      .join('')
    $('mobile-addrs')
      .querySelectorAll('button')
      .forEach((b) => (b.onclick = () => ((chosen = Number(b.dataset.i)), render())))
    const url = s.addresses[chosen].url
    $('mobile-url').textContent = url
    try {
      await loadQr()
      const qr = window.qrcode(0, 'M')
      qr.addData(url)
      qr.make()
      $('mobile-qr').innerHTML = qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true })
    } catch {
      $('mobile-qr').innerHTML = '<p class="muted">Sem internet para desenhar o QR: digite o endereço abaixo no navegador do celular.</p>'
    }
    $('mobile-devices').textContent = s.devices.length ? `${s.devices.length} aparelho(s) conectado(s): ${s.devices.map((d) => d.device).join(', ')}` : 'Nenhum aparelho conectado ainda.'
  }

  let refreshTimer = null
  async function open() {
    $('mobile-dialog').hidden = false
    status = await api()
    render()
    // Enquanto a janela está aberta, mostra o celular aparecendo quando ele conecta.
    clearInterval(refreshTimer)
    refreshTimer = setInterval(async () => {
      if ($('mobile-dialog').hidden) return clearInterval(refreshTimer)
      const fresh = await api()
      if (JSON.stringify(fresh.devices) !== JSON.stringify(status.devices)) {
        status = fresh
        render()
      }
    }, 3000)
  }

  $('mobile-open').onclick = open
  $('mobile-close').onclick = () => ($('mobile-dialog').hidden = true)
  $('mobile-dialog').addEventListener('click', (e) => e.target.id === 'mobile-dialog' && ($('mobile-dialog').hidden = true))
  $('mobile-toggle').onchange = async (e) => {
    status = await api('POST', '/api/celular', { ligar: e.target.checked })
    render()
  }
  $('mobile-disconnect').onclick = async () => {
    status = await api('POST', '/api/celular/desconectar')
    render()
  }
})()
