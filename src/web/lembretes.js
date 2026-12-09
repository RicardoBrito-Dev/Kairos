// Lembretes e alarmes: o aviso que aparece na hora (em qualquer aba, no PC e no celular),
// o som do alarme e o card do Painel para criar, ver e apagar.

;(() => {
  const $ = (id) => document.getElementById(id)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const api = (path, init) => window.KairosApi(path, init).then(async (r) => {
    const d = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(d.error ?? `erro ${r.status}`)
    return d
  })
  const post = (path, body) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  // -------------------------------------------------------------------------
  // Aviso na hora
  // -------------------------------------------------------------------------

  let current = null
  let audio = null
  let beepTimer = null
  let stopTimer = null
  const queue = []
  const baseTitle = document.title

  /** Bipe de alarme (sem arquivo de som): dois toques a cada segundo, por até 2 minutos. */
  function startAlarm() {
    try {
      audio ??= new (window.AudioContext || window.webkitAudioContext)()
      audio.resume?.()
    } catch {
      return
    }
    const beep = (delay) => {
      const o = audio.createOscillator()
      const g = audio.createGain()
      o.type = 'square'
      o.frequency.value = 880
      g.gain.setValueAtTime(0.0001, audio.currentTime + delay)
      g.gain.exponentialRampToValueAtTime(0.25, audio.currentTime + delay + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + delay + 0.18)
      o.connect(g).connect(audio.destination)
      o.start(audio.currentTime + delay)
      o.stop(audio.currentTime + delay + 0.2)
    }
    stopAlarm()
    beepTimer = setInterval(() => {
      beep(0)
      beep(0.25)
      document.title = document.title === baseTitle ? '⏰ ALARME' : baseTitle
    }, 1000)
    stopTimer = setTimeout(stopAlarm, 120_000)
  }

  function stopAlarm() {
    clearInterval(beepTimer)
    clearTimeout(stopTimer)
    document.title = baseTitle
  }

  /** Um toque curto para lembrete comum. */
  function chime() {
    try {
      audio ??= new (window.AudioContext || window.webkitAudioContext)()
      const o = audio.createOscillator()
      const g = audio.createGain()
      o.frequency.value = 660
      g.gain.setValueAtTime(0.2, audio.currentTime)
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.6)
      o.connect(g).connect(audio.destination)
      o.start()
      o.stop(audio.currentTime + 0.6)
    } catch {
      /* sem som */
    }
  }

  function show(r) {
    if (current) return queue.push(r)
    current = r
    const pop = $('reminder-pop')
    $('reminder-title').textContent = r.title || '🔔 Lembrete'
    $('reminder-text').textContent = r.text
    $('reminder-snooze').hidden = !r.id
    $('reminder-snooze').textContent = r.kind === 'timer' ? 'Cancelar timer' : 'Adiar 10 min'
    pop.classList.toggle('alarm', Boolean(r.alarm))
    pop.hidden = false
    $('reminder-ok').focus()
    if (r.alarm) startAlarm()
    else chime()
  }

  function close() {
    stopAlarm()
    $('reminder-pop').hidden = true
    current = null
    if (queue.length) show(queue.shift())
  }

  $('reminder-ok').onclick = close
  $('reminder-snooze').onclick = async () => {
    if (current?.kind === 'timer') {
      close()
      await api('/api/timer', { method: 'DELETE' }).catch(() => {})
      return window.toast?.('Timer de dormir cancelado.')
    }
    const id = current?.id
    close()
    if (id) await post('/api/lembretes/adiar', { id, minutos: 10 }).catch(() => {})
    window.toast?.('Adiado 10 minutos.')
  }

  // -------------------------------------------------------------------------
  // Card do Painel
  // -------------------------------------------------------------------------

  const REPEAT = { nao: '', diario: 'todo dia', dias_uteis: 'seg a sex', semanal: 'toda semana' }

  function whenText(at) {
    const d = new Date(at)
    const day = d.toDateString()
    const hm = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    if (day === new Date().toDateString()) return `hoje ${hm}`
    if (day === new Date(Date.now() + 86_400_000).toDateString()) return `amanhã ${hm}`
    return `${d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })} ${hm}`
  }

  async function load() {
    if (!$('rem-list')) return
    try {
      const d = await api('/api/lembretes')
      const list = $('rem-list')
      list.innerHTML = d.items.length
        ? d.items
            .map(
              (r) =>
                `<li><span>${r.alarm ? '⏰' : '🔔'}</span><div class="rem-main"><span>${esc(r.text)}</span><small>${esc(whenText(r.at))}${r.repeat !== 'nao' ? ` · ${REPEAT[r.repeat]}` : ''}</small></div><button type="button" data-del="${esc(r.id)}" title="Apagar">✕</button></li>`
            )
            .join('')
        : '<li class="muted">Nenhum lembrete. Crie aqui ou peça: "me lembra às 18h de mandar o beat".</li>'
      list.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
          await api(`/api/lembretes?id=${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' }).catch(() => {})
          load()
        }
      })
      if (document.activeElement !== $('rem-briefing-time')) $('rem-briefing-time').value = d.briefingTime || ''
      $('rem-hint').textContent = d.ntfy
        ? 'Os avisos chegam aqui, no Windows e no app ntfy do celular.'
        : 'Os avisos chegam aqui e no Windows. Pra receber no celular mesmo com o Kairos fechado, veja "Avisos no celular" no README.'
    } catch (e) {
      $('rem-list').innerHTML = `<li class="muted">Erro: ${esc(e.message)}</li>`
    }
  }

  /** Daqui a 1 hora, arredondado, como sugestão. */
  function defaultWhen() {
    const d = new Date(Date.now() + 3_600_000)
    d.setMinutes(0, 0, 0)
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
  }

  $('rem-when').value = defaultWhen()
  $('rem-form').onsubmit = async (e) => {
    e.preventDefault()
    // Destrava o som no navegador (ele só deixa tocar depois de um clique na página).
    try {
      audio ??= new (window.AudioContext || window.webkitAudioContext)()
      audio.resume?.()
    } catch {}
    try {
      await post('/api/lembretes', { texto: $('rem-text').value, quando: $('rem-when').value, repetir: $('rem-repeat').value, alarme: $('rem-alarm').checked })
      $('rem-text').value = ''
      $('rem-alarm').checked = false
      $('rem-when').value = defaultWhen()
      load()
    } catch (err) {
      window.toast?.(`Não deu: ${err.message}`)
    }
  }
  $('rem-briefing-save').onclick = async () => {
    const d = await post('/api/lembretes/briefing', { horario: $('rem-briefing-time').value }).catch(() => null)
    window.toast?.(d?.briefingTime ? `Resumo do dia todo dia às ${d.briefingTime}.` : 'Resumo automático desligado.')
    load()
  }

  // Qualquer clique destrava o som do alarme (os navegadores bloqueiam som antes disso).
  document.addEventListener(
    'pointerdown',
    () => {
      try {
        audio ??= new (window.AudioContext || window.webkitAudioContext)()
        audio.resume?.()
      } catch {}
    },
    { once: true }
  )

  // Rotinas (card do Painel)
  async function loadRoutines() {
    const list = $('routine-list')
    if (!list) return
    try {
      const items = await api('/api/rotinas')
      list.innerHTML = items.length
        ? items
            .map(
              (r) =>
                `<li><button type="button" class="run" data-run="${esc(r.id)}" title="Rodar agora">▶</button><div class="rem-main"><span>${esc(r.name)}</span><small>${esc(r.text.slice(r.name.length + 2))}</small></div><button type="button" data-del-r="${esc(r.id)}" title="Apagar">✕</button></li>`
            )
            .join('')
        : '<li class="muted">Nenhuma rotina ainda.</li>'
      list.querySelectorAll('[data-run]').forEach((b) => {
        b.onclick = async () => {
          b.disabled = true
          const r = await post('/api/rotinas/rodar', { id: b.dataset.run }).catch((e) => ({ lines: [`erro: ${e.message}`] }))
          b.disabled = false
          window.toast?.(r.lines.join(' · ').slice(0, 300))
        }
      })
      list.querySelectorAll('[data-del-r]').forEach((b) => {
        b.onclick = async () => {
          if (!confirm('Apagar esta rotina?')) return
          await api(`/api/rotinas?id=${encodeURIComponent(b.dataset.delR)}`, { method: 'DELETE' }).catch(() => {})
          loadRoutines()
        }
      })
    } catch (e) {
      list.innerHTML = `<li class="muted">Erro: ${esc(e.message)}</li>`
    }
  }

  // "Me avisa quando…": o que o Kairos está acompanhando.
  async function loadWatchers() {
    const list = $('watch-list')
    if (!list) return
    try {
      const items = await api('/api/avisos')
      list.innerHTML = items.length
        ? items
            .map(
              (w) =>
                `<li><span>👀</span><div class="rem-main"><span>${esc(w.label)}</span><small>${esc(w.text.slice(w.label.length).replace(/^ \(|\)$/g, ''))}${w.lastCheck ? ` · conferiu às ${new Date(w.lastCheck).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}</small>${w.lastAnswer ? `<small>${esc(w.lastAnswer.slice(0, 140))}</small>` : ''}${w.error ? `<small class="err">${esc(w.error.slice(0, 120))}</small>` : ''}</div><button type="button" data-del-w="${esc(w.id)}" title="Parar">✕</button></li>`
            )
            .join('')
        : '<li class="muted">Nada sendo acompanhado. Peça no chat: "me avisa quando o Flamengo fizer gol" ou "fica de olho no preço do Serum".</li>'
      list.querySelectorAll('[data-del-w]').forEach((b) => {
        b.onclick = async () => {
          await api(`/api/avisos?id=${encodeURIComponent(b.dataset.delW)}`, { method: 'DELETE' }).catch(() => {})
          loadWatchers()
        }
      })
    } catch (e) {
      list.innerHTML = `<li class="muted">Erro: ${esc(e.message)}</li>`
    }
  }

  window.KairosReminders = { show, load, loadRoutines, loadWatchers }
  load()
  loadRoutines()
  loadWatchers()
})()
