// Aba Casa: controle remoto da TV LG, encomendas e aparelhos da rede de casa.
// Funciona igual no celular (pareado), então o celular vira controle da TV.

;(() => {
  const $ = (id) => document.getElementById(id)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const api = (path, init) =>
    window.KairosApi(path, init).then(async (r) => {
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d?.error ?? `erro ${r.status}`)
      return d
    })
  const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body) })

  // -------------------------------------------------------------------------
  // TV LG
  // -------------------------------------------------------------------------

  let busy = false

  async function tv(acao, valor = '') {
    if (busy && acao !== 'botao') return
    busy = true
    $('tvlg-status').textContent = '…'
    try {
      const r = await post('/api/casa/tv', { acao, valor })
      $('tvlg-status').textContent = r.text
      if (acao === 'conectar') $('tvlg-pair').textContent = 'Reconectar'
    } catch (e) {
      $('tvlg-status').textContent = `Não deu: ${e.message}`
    } finally {
      busy = false
    }
  }

  async function loadTv(withStatus = true) {
    try {
      const t = await api('/api/casa/tv')
      $('tvlg-pair').textContent = t.paired ? 'Reconectar' : 'Conectar'
      if (!t.paired) {
        $('tvlg-status').textContent = 'Ainda não conectado. Com a TV ligada e "LG Connect Apps" ativo, clique em Conectar e aceite o pedido na tela da TV.'
        return
      }
      $('tvlg-status').textContent = `TV em ${t.ip}${t.mac ? '' : ' (MAC ainda desconhecido: "Ligar" só funciona depois de conectar com ela ligada)'}`
      if (withStatus) {
        const r = await post('/api/casa/tv', { acao: 'status' })
        $('tvlg-status').textContent = r.text
      }
    } catch (e) {
      $('tvlg-status').textContent = `Erro: ${e.message}`
    }
  }

  $('tvlg-pair').onclick = () => {
    $('tvlg-status').textContent = 'Procurando a TV… quando aparecer o pedido na tela dela, aceite com o controle.'
    tv('conectar')
  }
  $('tvlg-diag').onclick = () => {
    $('tvlg-status').textContent = 'Testando cada etapa… (uns 15 segundos; se aparecer um pedido na TV, aceite)'
    tv('diagnostico')
  }
  document.querySelectorAll('[data-tv]').forEach((b) => (b.onclick = () => tv(b.dataset.tv, b.dataset.val ?? '')))
  document.querySelectorAll('[data-btn]').forEach((b) => (b.onclick = () => tv('botao', b.dataset.btn)))
  document.querySelectorAll('[data-app]').forEach((b) => (b.onclick = () => tv('abrir_app', b.dataset.app)))
  document.querySelectorAll('[data-input]').forEach((b) => (b.onclick = () => tv('entrada', b.dataset.input)))
  $('tvlg-yt').onsubmit = (e) => {
    e.preventDefault()
    const q = $('tvlg-yt-q').value.trim()
    if (q) tv('youtube', q)
  }
  $('tvlg-msg').onsubmit = (e) => {
    e.preventDefault()
    const q = $('tvlg-msg-q').value.trim()
    if (!q) return
    tv('mensagem', q)
    $('tvlg-msg-q').value = ''
  }

  // -------------------------------------------------------------------------
  // Encomendas
  // -------------------------------------------------------------------------

  const ago = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '')

  async function loadPackages() {
    try {
      const d = await api('/api/casa/encomendas')
      const list = $('pkg-list')
      list.innerHTML = d.items.length
        ? d.items
            .map((p) => {
              const st = d.status[p.status] ?? p.status
              const cls = p.status === 'Delivered' ? 'ok' : /Exception|DeliveryFailure|Expired/.test(p.status) ? 'bad' : ''
              const last = p.last?.text ? `${esc(p.last.text)}${p.last.where ? ` · ${esc(p.last.where)}` : ''}${p.last.at ? ` · ${ago(p.last.at)}` : ''}` : ''
              return `<li><span>${p.status === 'Delivered' ? '✅' : '📦'}</span><div class="pkg-main"><span>${esc(p.name)} <small>${esc(p.code)}${p.carrier ? ` · ${esc(p.carrier)}` : ''}</small></span><span class="pkg-status ${cls}">${esc(st)}</span>${last ? `<small>${last}</small>` : ''}${p.error ? `<small>⚠ ${esc(p.error)}</small>` : ''}<small><a href="${esc(p.url)}" target="_blank" rel="noopener">ver no site</a></small></div><button type="button" data-del="${esc(p.code)}" title="Remover">✕</button></li>`
            })
            .join('')
        : '<li class="muted">Nenhuma encomenda. Adicione o código aqui ou diga: "rastreia o código AA123456789BR, é o tênis".</li>'
      list.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
          await api(`/api/casa/encomendas?codigo=${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' }).catch(() => {})
          loadPackages()
        }
      })
      $('pkg-refresh').hidden = !d.key
      $('pkg-hint').textContent = d.key
        ? 'Confiro sozinho de 2 em 2 horas e aviso quando o status mudar.'
        : 'Sem a chave grátis do 17TRACK eu só guardo a lista (o "ver no site" abre o rastreio). Veja "Encomendas" no README para ativar os avisos.'
    } catch (e) {
      $('pkg-list').innerHTML = `<li class="muted">Erro: ${esc(e.message)}</li>`
    }
  }

  $('pkg-form').onsubmit = async (e) => {
    e.preventDefault()
    try {
      await post('/api/casa/encomendas', { codigo: $('pkg-code').value, nome: $('pkg-name').value })
      $('pkg-code').value = ''
      $('pkg-name').value = ''
      loadPackages()
    } catch (err) {
      window.toast?.(`Não deu: ${err.message}`)
    }
  }
  $('pkg-refresh').onclick = async () => {
    $('pkg-refresh').disabled = true
    await post('/api/casa/encomendas/atualizar', {}).catch((e) => window.toast?.(`Não deu: ${e.message}`))
    $('pkg-refresh').disabled = false
    loadPackages()
  }

  // -------------------------------------------------------------------------
  // Rede de casa
  // -------------------------------------------------------------------------

  function renderNet(scan) {
    if (!scan) return
    const on = scan.devices.filter((d) => d.online).length
    $('net-status').textContent = `${on} aparelhos conectados agora na rede ${scan.iface.alias} (${scan.devices.length} vistos) · ${new Date(scan.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Clique no nome para dar um apelido.`
    $('net-list').innerHTML = scan.devices
      .map(
        (d) =>
          `<li><span class="net-dot ${d.online ? '' : 'off'}" title="${d.online ? 'conectado' : 'visto há pouco'}"></span><div class="net-main"><span class="net-name" data-mac="${esc(d.mac)}" title="Dar apelido">${esc(d.label)}${d.self ? ' (este PC)' : ''}${d.gateway ? ' (roteador)' : ''}</span><small>${esc(d.ip)} · ${esc(d.hostname && d.hostname !== d.label ? `${d.hostname} · ` : '')}${esc(d.vendor)}</small></div>${d.self || d.gateway ? '' : `<button type="button" data-wake="${esc(d.mac)}" title="Ligar pela rede (Wake-on-LAN)">⏻</button><button type="button" class="net-block" data-block="${esc(d.mac)}" title="Bloquear no roteador">🚫</button>`}</li>`
      )
      .join('')
    $('net-list').querySelectorAll('.net-name').forEach((el) => {
      el.onclick = async () => {
        const name = prompt('Apelido para este aparelho (vazio apaga):', el.textContent.replace(/ \((este PC|roteador)\)$/, ''))
        if (name === null) return
        await post('/api/casa/rede/apelido', { mac: el.dataset.mac, nome: name }).catch(() => {})
        el.firstChild.textContent = name || el.textContent
      }
    })
    $('net-list').querySelectorAll('[data-wake]').forEach((b) => {
      b.onclick = async () => {
        const r = await post('/api/casa/rede/ligar', { mac: b.dataset.wake }).catch((e) => ({ text: `Não deu: ${e.message}` }))
        window.toast?.(r.text)
      }
    })
    $('net-list').querySelectorAll('[data-block]').forEach((b) => {
      b.onclick = async () => {
        try {
          showBlock(await post('/api/casa/rede/bloquear', { mac: b.dataset.block }))
        } catch (e) {
          window.toast?.(`Não deu: ${e.message}`)
        }
      }
    })
  }

  $('net-scan').onclick = async () => {
    $('net-scan').disabled = true
    $('net-status').textContent = 'Procurando aparelhos na rede… (uns 15 segundos)'
    try {
      renderNet(await post('/api/casa/rede', {}))
    } catch (e) {
      $('net-status').textContent = `Não deu: ${e.message}`
    } finally {
      $('net-scan').disabled = false
    }
  }

  // -------------------------------------------------------------------------
  // Timer de dormir
  // -------------------------------------------------------------------------

  let sleepAt = 0
  let sleepTick = null
  function showTimer(t) {
    clearInterval(sleepTick)
    sleepAt = t?.at ?? 0
    $('sleep-cancel').hidden = !t
    if (!t) return ($('sleep-status').textContent = 'Nenhum timer ligado.')
    const names = { tv: 'TV', pc: t.pcMode === 'desligar' ? 'PC (desligar)' : 'PC (suspender)', radio: 'rádio/TV do Kairos' }
    const paint = () => {
      const s = Math.max(0, Math.round((sleepAt - Date.now()) / 1000))
      $('sleep-status').textContent = `Desligo ${t.targets.map((x) => names[x]).join(', ')} em ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} (às ${new Date(sleepAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}).`
    }
    paint()
    sleepTick = setInterval(paint, 1000)
  }
  document.querySelectorAll('[data-min]').forEach((b) => {
    b.onclick = async () => {
      const alvos = [...document.querySelectorAll('.sleep-targets input:checked')].map((i) => i.value)
      const pc = $('sleep-pc').value
      if (alvos.includes('pc') && pc === 'desligar' && !confirm(`Desligar o PC daqui a ${b.dataset.min} minutos?`)) return
      try {
        showTimer(await post('/api/timer', { minutos: Number(b.dataset.min), alvos, pc }))
      } catch (e) {
        window.toast?.(`Não deu: ${e.message}`)
      }
    }
  })
  $('sleep-cancel').onclick = async () => {
    await api('/api/timer', { method: 'DELETE' }).catch(() => {})
    showTimer(null)
  }

  function showBlock(info) {
    $('block-name').textContent = info.label
    $('block-mac').textContent = info.mac
    $('block-router').href = info.routerUrl
    $('block-router').textContent = info.routerUrl
    $('block-guide').textContent = info.guide
    $('block-dialog').hidden = false
  }
  $('block-copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('block-mac').textContent)
      window.toast?.('MAC copiado.')
    } catch {
      window.toast?.('Copie o MAC manualmente.')
    }
  }
  $('block-close').onclick = () => ($('block-dialog').hidden = true)
  $('block-dialog').onclick = (e) => {
    if (e.target === $('block-dialog')) $('block-dialog').hidden = true
  }

  // -------------------------------------------------------------------------
  // App do Kairos na TV (Modo Desenvolvedor)
  // -------------------------------------------------------------------------

  let installing = false
  async function loadTvApp() {
    try {
      const s = await api('/api/casa/tvapp')
      if (s.installed) {
        $('tvapp-go').textContent = 'Atualizar app'
        $('tvapp-status').textContent = `Instalado em ${new Date(s.installed).toLocaleDateString('pt-BR')}. Na TV, abra "Kairos" na lista de apps. Se o PC mudar de IP, clique em Atualizar.`
      }
    } catch {
      /* no celular essa parte é só pelo PC */
      $('tvapp').hidden = true
    }
  }
  $('tvapp-form').onsubmit = async (e) => {
    e.preventDefault()
    if (installing) return
    installing = true
    $('tvapp-go').disabled = true
    $('tvapp-status').textContent = 'Começando…'
    try {
      const r = await post('/api/casa/tvapp', { senha: $('tvapp-senha').value.trim() })
      $('tvapp-status').textContent = r.text
      if (r.ok) {
        $('tvapp-senha').value = ''
        loadTvApp()
      }
    } catch (err) {
      $('tvapp-status').textContent = `Não deu: ${err.message}`
    } finally {
      installing = false
      $('tvapp-go').disabled = false
    }
  }
  $('tvapp-ipk').onclick = (e) => {
    e.preventDefault()
    window.open(`/api/casa/tvapp/ipk?token=${encodeURIComponent(document.querySelector('meta[name="kairos-token"]').content)}`)
  }
  const tvAppStep = (step) => {
    if (installing) $('tvapp-status').textContent = step
  }

  window.KairosCasa = {
    tvAppStep,
    showTimer,
    activate() {
      api('/api/timer').then(showTimer).catch(() => {})
      loadTv(false)
      loadTvApp()
      loadPackages()
      api('/api/casa/rede').then(renderNet).catch(() => {})
    },
    deactivate() {},
    loadPackages,
    handle(event) {
      if (event.section === 'rede') api('/api/casa/rede').then(renderNet).catch(() => {})
      if (event.section === 'encomendas') loadPackages()
      const el = $(event.section === 'rede' ? 'card-net' : event.section === 'encomendas' ? 'card-pkgs' : 'card-tvlg')
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }
})()

// ---------------------------------------------------------------------------
// Controle completo da TV: tela cheia (no celular vira o controle remoto), mouse (touchpad),
// digitar na TV, apps instalados com ícone, o que está passando e o volume.
// ---------------------------------------------------------------------------

;(() => {
  const $ = (id) => document.getElementById(id)
  if (!$('tv-remote')) return
  const TOKEN = document.querySelector('meta[name="kairos-token"]').content
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const call = (path, body) =>
    window.KairosApi(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => {
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error ?? `erro ${r.status}`)
      return d
    })
  const oops = (e) => window.toast?.(`TV: ${e.message}`)
  const press = (btn) => call('/api/casa/tv', { acao: 'botao', valor: btn }).catch(oops)
  const remote = $('tv-remote')
  const isOpen = () => !remote.hidden

  // ----- o que está passando e o volume (no card e no controle) -----
  let volBusy = false
  let statusTimer = null
  async function loadStatus() {
    try {
      const s = await call('/api/casa/tv/status')
      $('tvlg-now').hidden = false
      const app = s.app ? `▶ ${s.app}` : 'Ligada'
      $('tvlg-app').textContent = app
      $('tvr-app').textContent = s.app || `TV ${s.model ?? 'LG'}`
      nowApp = s.appId || ''
      paintNow()
      if (!volBusy && s.volume != null) {
        $('tvlg-vol').value = $('tvr-vol').value = s.volume
        $('tvlg-vol-n').textContent = $('tvr-vol-n').textContent = s.muted ? '🔇' : String(s.volume)
      }
    } catch {
      $('tvlg-now').hidden = true
      $('tvr-app').textContent = 'TV desligada ou fora da rede'
    }
  }
  function watchStatus(on) {
    clearInterval(statusTimer)
    statusTimer = on ? setInterval(() => !document.hidden && loadStatus(), 5000) : null
    if (on) loadStatus()
  }
  for (const id of ['tvlg-vol', 'tvr-vol']) {
    const el = $(id)
    el.oninput = () => {
      volBusy = true
      $('tvlg-vol-n').textContent = $('tvr-vol-n').textContent = el.value
    }
    el.onchange = () => {
      call('/api/casa/tv/volume', { volume: Number(el.value) })
        .catch(oops)
        .finally(() => setTimeout(() => (volBusy = false), 800))
    }
  }

  // ----- abrir / fechar -----
  function open() {
    remote.hidden = false
    watchStatus(true)
    loadApps()
  }
  function close() {
    remote.hidden = true
    watchStatus(document.querySelector('.tab.active')?.dataset.tab === 'casa')
  }
  $('tvlg-full').onclick = open
  $('tvr-close').onclick = close
  const card = $('card-tvlg')
  for (const root of [remote, card]) {
    root.querySelectorAll('[data-r-btn]').forEach((b) => (b.onclick = () => press(b.dataset.rBtn)))
    root.querySelectorAll('[data-r-tv]').forEach((b) => (b.onclick = () => call('/api/casa/tv', { acao: b.dataset.rTv }).then((r) => window.toast?.(r.text)).catch(oops)))
  }

  // Status no card enquanto a aba Casa está aberta.
  const casa = window.KairosCasa
  if (casa) {
    const act = casa.activate
    const deact = casa.deactivate
    casa.activate = function (...a) {
      watchStatus(true)
      loadApps()
      return act?.apply(this, a)
    }
    casa.deactivate = function (...a) {
      if (!isOpen()) watchStatus(false)
      return deact?.apply(this, a)
    }
  }

  // ----- apps da TV (com o ícone que a própria TV mostra) -----
  let appsLoaded = false
  let appList = []
  let nowApp = ''
  /** Sem ícone (ou se ele não carregar): um quadradinho colorido com as iniciais. */
  const initials = (t) => t.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '▶'
  const tint = (t, color) => {
    if (color) return color
    let h = 0
    for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) % 360
    return `linear-gradient(145deg, hsl(${h} 70% 45%), hsl(${(h + 40) % 360} 70% 28%))`
  }
  const iconHtml = (a) =>
    `<span class="tvr-app-icon" style="--bg:${esc(tint(a.title, a.color))};--ibg:${esc(a.color || '#1b2333')}">${initials(a.title)}${a.icon ? `<img src="${esc(a.icon)}&token=${encodeURIComponent(TOKEN)}" alt="" loading="lazy" onload="this.parentNode.classList.add('ok')" onerror="this.remove()" />` : ''}</span>`
  function paintNow() {
    const a = appList.find((x) => x.id === nowApp)
    $('tvr-app-icon').innerHTML = a ? iconHtml(a).replace('tvr-app-icon', 'tvr-now-inner') : '📺'
    document.querySelectorAll('#tvr-apps .tvr-app, #tvc-apps .tvr-app').forEach((b) => b.classList.toggle('now', !!b.dataset.id && b.dataset.id === nowApp))
  }
  async function loadApps() {
    if (appsLoaded) return
    try {
      appList = await call('/api/casa/tv/apps')
      appsLoaded = true
      const tile = (a) => `<button type="button" class="tvr-app" data-id="${esc(a.id)}" data-app-id="${esc(a.title)}" title="${esc(a.title)}">${iconHtml(a)}<span>${esc(a.title.replace(/^Amazon Prime Video$|^Prime Video$/i, 'Prime'))}</span></button>`
      $('tvr-apps').innerHTML = appList.map(tile).join('')
      // No card: os 7 primeiros da TV (na ordem dela) + "Todos", que abre o controle na aba de apps.
      if (appList.length) {
        $('tvc-apps').innerHTML =
          appList.slice(0, 7).map(tile).join('') +
          `<button type="button" class="tvr-app tvc-more" title="Todos os apps"><span class="tvr-app-icon">⋯</span><span>Todos</span></button>`
        $('tvc-apps').querySelector('.tvc-more').onclick = () => {
          open()
          $('tvr-tabs').querySelector('[data-pane="apps"]')?.click()
        }
      }
      document.querySelectorAll('#tvr-apps [data-app-id], #tvc-apps [data-app-id]').forEach(
        (b) =>
          (b.onclick = () =>
            call('/api/casa/tv', { acao: 'abrir_app', valor: b.dataset.appId })
              .then(() => {
                nowApp = b.dataset.id
                paintNow()
                setTimeout(loadStatus, 1500)
              })
              .catch(oops))
      )
      paintNow()
    } catch (e) {
      $('tvr-apps').innerHTML = `<span class="muted small">Não deu para listar: ${esc(e.message)}</span>`
    }
  }

  // ----- abas no celular (Controle, Touchpad, Apps) -----
  $('tvr-tabs').querySelectorAll('[data-pane]').forEach(
    (b) =>
      (b.onclick = () => {
        $('tvr-tabs').querySelectorAll('[data-pane]').forEach((x) => x.classList.toggle('on', x === b))
        remote.querySelectorAll('.tvr-pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === b.dataset.pane))
      })
  )

  // ----- touchpad (mouse da TV) -----
  const pad = $('tvr-touch')
  const touches = new Map()
  let acc = { dx: 0, dy: 0, scroll: 0 }
  let sending = false
  let start = null
  let moved = 0
  const SPEED = 1.6
  async function flush() {
    if (sending) return
    const { dx, dy, scroll } = acc
    if (!dx && !dy && !scroll) return
    acc = { dx: 0, dy: 0, scroll: 0 }
    sending = true
    try {
      if (scroll) await call('/api/casa/tv/mouse', { tipo: 'scroll', dy: scroll })
      if (dx || dy) await call('/api/casa/tv/mouse', { tipo: 'move', dx, dy })
    } catch (e) {
      oops(e)
    } finally {
      sending = false
    }
  }
  setInterval(flush, 45)
  pad.addEventListener('pointerdown', (e) => {
    pad.setPointerCapture(e.pointerId)
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
    pad.classList.add('active')
    if (touches.size === 1) {
      start = { t: performance.now() }
      moved = 0
    }
  })
  pad.addEventListener('pointermove', (e) => {
    const p = touches.get(e.pointerId)
    if (!p) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
    moved += Math.abs(dx) + Math.abs(dy)
    // Dois dedos: rolar. Um: mexer a setinha.
    if (touches.size >= 2) acc.scroll += dy / touches.size
    else {
      acc.dx += dx * SPEED
      acc.dy += dy * SPEED
    }
  })
  const up = (e) => {
    touches.delete(e.pointerId)
    if (!touches.size) {
      pad.classList.remove('active')
      // Toque rápido sem arrastar = clique.
      if (start && moved < 8 && performance.now() - start.t < 300) {
        flush().then(() => call('/api/casa/tv/mouse', { tipo: 'click' }).catch(oops))
      }
      start = null
    }
  }
  pad.addEventListener('pointerup', up)
  pad.addEventListener('pointercancel', up)
  pad.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      acc.scroll += Math.sign(e.deltaY) * 3
    },
    { passive: false }
  )

  // ----- digitar na TV -----
  const typed = $('tvr-text')
  let sentLive = ''
  $('tvr-type').onsubmit = (e) => {
    e.preventDefault()
    const text = typed.value
    if ($('tvr-live').checked) {
      call('/api/casa/tv/texto', { texto: '', enter: true }).catch(oops)
    } else if (text) call('/api/casa/tv/texto', { texto: text, enter: true }).then(() => window.toast?.('Enviado para a TV.')).catch(oops)
    typed.value = ''
    sentLive = ''
  }
  // "Enviar enquanto digito": manda só a diferença (letras novas ou apagadas).
  typed.addEventListener('input', () => {
    if (!$('tvr-live').checked) return
    const now = typed.value
    let common = 0
    while (common < now.length && common < sentLive.length && now[common] === sentLive[common]) common++
    const erase = sentLive.length - common
    const add = now.slice(common)
    sentLive = now
    if (erase || add) call('/api/casa/tv/texto', { texto: add, apagar: erase }).catch(oops)
  })
  $('tvr-erase').onclick = () => call('/api/casa/tv/texto', { texto: '', apagar: 1 }).catch(oops)
  $('tvr-enter').onclick = () => call('/api/casa/tv/texto', { texto: '', enter: true }).catch(oops)

  // ----- teclado do PC manda para a TV (com o controle aberto) -----
  const KEYS = { ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT', Enter: 'ENTER', Backspace: 'BACK', Home: 'HOME', '+': 'VOLUMEUP', '=': 'VOLUMEUP', '-': 'VOLUMEDOWN', ' ': 'PAUSE', m: 'MUTE' }
  document.addEventListener('keydown', (e) => {
    if (!isOpen()) return
    if (e.key === 'Escape') return close()
    if (e.target === typed) return
    const btn = KEYS[e.key] ?? (/^[0-9]$/.test(e.key) ? e.key : '')
    if (!btn) return
    e.preventDefault()
    press(btn)
  })
})()
