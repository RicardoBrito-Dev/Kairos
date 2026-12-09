// Página do Kairos: conversa, passos das ferramentas, confirmações e a esfera animada.

const TOKEN = document.querySelector('meta[name="kairos-token"]').content
const $ = (id) => document.getElementById(id)
const messages = $('messages')
const input = $('input')
const sendButton = $('send')

/** O globo (globe.js) usa a mesma chamada, com o token. */
window.KairosApi = (path, options = {}) => api(path, options)

function api(path, options = {}) {
  return fetch(path, { ...options, headers: { 'Content-Type': 'application/json', 'X-Kairos-Token': TOKEN, ...options.headers } })
}

/** Nome amigável de cada ferramenta, para os passos na tela. */
const STEP_LABELS = {
  data_e_hora: 'Vendo a hora',
  previsao_do_tempo: 'Consultando o clima',
  globo: 'Olhando o globo',
  lembretes: 'Mexendo nos lembretes',
  resumo_do_dia: 'Montando o resumo do dia',
  futebol: 'Vendo os jogos',
  detetive_do_pc: 'Investigando o PC',
  tv_lg: 'Falando com a TV',
  encomendas: 'Rastreando encomendas',
  rede_de_casa: 'Olhando a rede de casa',
  samples: 'Mexendo nos samples',
  renomear_arquivos: 'Renomeando arquivos',
  resumir_video: 'Assistindo o vídeo',
  rotinas: 'Rodando a rotina',
  ler_tela: 'Olhando a tela',
  ler_imagem: 'Olhando a imagem',
  agenda: 'Vendo a agenda',
  timer_de_dormir: 'Ajustando o timer',
  xeque_mate: 'Cuidando da Xeque Mate',
  conteudo: 'Vendo o que está bombando',
  cotacoes: 'Vendo as cotações',
  radio: 'Procurando a rádio',
  tv: 'Procurando na TV',
  mapa_do_tempo: 'Abrindo o mapa do tempo',
  cameras: 'Abrindo as câmeras',
  ultimas_noticias: 'Lendo as notícias',
  pesquisar_web: 'Pesquisando na web',
  ler_pagina: 'Lendo a página',
  abrir_site: 'Abrindo o site',
  abrir_aplicativo: 'Abrindo o aplicativo',
  anotar: 'Anotando',
  buscar_notas: 'Lendo as notas',
  lembrar: 'Guardando na memória',
  esquecer: 'Apagando da memória',
  o_que_sei: 'Lendo a memória',
  status_do_pc: 'Checando o PC',
  energia: 'Energia do PC',
  executar_powershell: 'Rodando comando'
}

function stepLabel(tool, args) {
  const label = STEP_LABELS[tool] ?? tool
  const detail = (args.acao && (args.alvo || args.busca) ? `${args.acao}: ${args.alvo ?? args.busca}` : null) ?? args.consulta ?? args.cidade ?? args.nome ?? args.titulo ?? args.url ?? args.fato ?? args.assunto ?? args.acao ?? args.alvo ?? args.busca ?? ''
  return detail ? `${label}: ${detail}` : label
}

// ---------------------------------------------------------------------------
// Mensagens
// ---------------------------------------------------------------------------

function scrollDown() {
  messages.scrollTop = messages.scrollHeight
}

function hideWelcome() {
  $('welcome')?.remove()
}

function addUser(text, imageUrl) {
  hideWelcome()
  const el = document.createElement('div')
  el.className = 'msg user'
  el.textContent = text
  if (imageUrl) {
    const img = document.createElement('img')
    img.className = 'thumb'
    img.src = imageUrl
    el.append(img)
  }
  messages.append(el)
  scrollDown()
}

/** Bolha do Kairos. Devolve funções para ir preenchendo (passos, confirmação, texto). */
function addBot(initialText) {
  hideWelcome()
  const el = document.createElement('div')
  el.className = 'msg bot'
  el.innerHTML = '<div class="avatar"></div><div class="body"><div class="steps"></div><div class="text"></div></div>'
  const steps = el.querySelector('.steps')
  const text = el.querySelector('.text')
  if (initialText) text.textContent = initialText
  else text.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>'
  messages.append(el)
  scrollDown()

  return {
    step(tool, args, result) {
      const row = document.createElement('div')
      row.className = 'step' + (result === 'cancelado pelo usuário' ? ' cancel' : '')
      const details = document.createElement('details')
      const summary = document.createElement('summary')
      summary.textContent = stepLabel(tool, args)
      const raw = document.createElement('span')
      raw.className = 'raw'
      raw.textContent = result
      details.append(summary, raw)
      row.append(details)
      steps.append(row)
      scrollDown()
    },
    confirm(id, title, detail) {
      const box = document.createElement('div')
      box.className = 'confirm'
      const strong = document.createElement('strong')
      strong.textContent = title
      box.append(strong)
      if (detail) {
        const code = document.createElement('code')
        code.textContent = detail
        box.append(code)
      }
      const actions = document.createElement('div')
      actions.className = 'actions'
      const yes = document.createElement('button')
      yes.className = 'yes'
      yes.textContent = 'Sim, pode'
      const no = document.createElement('button')
      no.textContent = 'Não'
      actions.append(yes, no)
      box.append(actions)
      steps.after(box)
      setState('confirm', 'Esperando você')
      scrollDown()
      const answer = async (approved) => {
        box.classList.add('done')
        strong.textContent = `${title} · ${approved ? 'autorizado' : 'cancelado'}`
        setState('thinking', 'Pensando')
        await api('/api/confirm', { method: 'POST', body: JSON.stringify({ id, approved }) })
      }
      yes.onclick = () => answer(true)
      no.onclick = () => answer(false)
      yes.focus()
    },
    finish(answer, isError = false) {
      text.textContent = answer
      text.classList.toggle('error', isError)
      scrollDown()
    }
  }
}

// ---------------------------------------------------------------------------
// Enviar
// ---------------------------------------------------------------------------

let busy = false

async function send(text, extra = {}) {
  if (busy || (!text.trim() && !extra.image && !extra.tela)) return
  document.querySelectorAll('.last-reply').forEach((el) => (el.textContent = ''))
  busy = true
  sendButton.disabled = true
  addUser(text.trim() || (extra.tela ? '📸 O que tem na minha tela?' : 'O que tem nessa imagem?'), extra.image ? `data:${extra.image.type};base64,${extra.image.b64}` : '')
  const bubble = addBot()
  setState('thinking', extra.image || extra.tela ? 'Olhando' : 'Pensando')
  try {
    const res = await api('/api/ask', { method: 'POST', body: JSON.stringify({ text, ...extra }) })
    if (!res.ok) {
      const { error } = await res.json().catch(() => ({ error: `Erro ${res.status}` }))
      bubble.finish(error, true)
      return
    }
    // A resposta chega em pedaços: uma linha JSON por evento.
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop()
      for (const line of lines) if (line.trim()) handle(JSON.parse(line), bubble)
    }
  } catch (e) {
    bubble.finish(`Perdi a conexão com o Kairos. Ele ainda está rodando no terminal? (${e.message})`, true)
  } finally {
    busy = false
    sendButton.disabled = false
    setState('idle', 'Pronto')
    refreshFacts()
    input.focus()
  }
}

function handle(event, bubble) {
  if (event.type === 'step') bubble.step(event.tool, event.args, event.result)
  else if (event.type === 'confirm') bubble.confirm(event.id, event.title, event.detail)
  else if (event.type === 'answer') {
    setState('speaking', 'Respondendo')
    bubble.finish(event.text)
    // Fora da aba Conversa, a resposta aparece num cartão por cima da aba.
    document.querySelectorAll('.last-reply').forEach((el) => (el.textContent = event.text))
  } else if (event.type === 'error') bubble.finish(event.message, true)
}

$('composer').addEventListener('submit', (e) => {
  e.preventDefault()
  const text = input.value
  const image = pendingImage
  if (!text.trim() && !image) return
  input.value = ''
  autosize()
  clearImage()
  send(text, image ? { image } : {})
})

// ---------------------------------------------------------------------------
// Imagem colada (Win+Shift+S e Ctrl+V) ou arrastada, e o botão 📸 (print da tela)
// ---------------------------------------------------------------------------

let pendingImage = null

/** Diminui para no máximo 1600 px e JPEG (a imagem vai menor e mais rápida). */
function shrink(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const scale = Math.min(1, 1600 / img.width)
      const c = document.createElement('canvas')
      c.width = Math.round(img.width * scale)
      c.height = Math.round(img.height * scale)
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(url)
      resolve({ b64: c.toDataURL('image/jpeg', 0.85).split(',')[1], type: 'image/jpeg' })
    }
    img.onerror = () => reject(new Error('não consegui abrir a imagem'))
    img.src = url
  })
}

async function takeImage(file) {
  if (!file || !file.type.startsWith('image/')) return false
  try {
    pendingImage = await shrink(file)
    $('attach-img').src = `data:image/jpeg;base64,${pendingImage.b64}`
    $('attach').hidden = false
    input.focus()
  } catch (e) {
    toast(e.message)
  }
  return true
}

function clearImage() {
  pendingImage = null
  $('attach').hidden = true
  $('attach-img').removeAttribute('src')
}

$('attach-x').onclick = clearImage
input.addEventListener('paste', (e) => {
  const file = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'))?.getAsFile()
  if (file) {
    e.preventDefault()
    takeImage(file)
  }
})
$('composer').addEventListener('dragover', (e) => e.preventDefault())
$('composer').addEventListener('drop', (e) => {
  const file = [...(e.dataTransfer?.files ?? [])].find((f) => f.type.startsWith('image/'))
  if (file) {
    e.preventDefault()
    takeImage(file)
  }
})

// 📸: contagem de 3 s para a pessoa deixar na frente o que quer mostrar, depois o print.
$('shot').onclick = () => {
  if (busy) return
  const question = input.value
  input.value = ''
  autosize()
  let n = 3
  toast(`📸 Print em ${n}… deixe na frente o que quer que eu veja`)
  const t = setInterval(() => {
    n--
    if (n > 0) toast(`📸 Print em ${n}…`)
    else {
      clearInterval(t)
      send(question, { tela: true })
    }
  }, 1000)
}

input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    $('composer').requestSubmit()
  }
})

function autosize() {
  input.style.height = 'auto'
  input.style.height = Math.min(input.scrollHeight, 160) + 'px'
}
input.addEventListener('input', autosize)

document.querySelectorAll('[data-say]').forEach((b) => (b.onclick = () => send(b.dataset.say)))

$('clear').onclick = async () => {
  if (busy) return
  const res = await api('/api/clear', { method: 'POST' })
  if (res.ok) location.reload()
}

// ---------------------------------------------------------------------------
// Abas
// ---------------------------------------------------------------------------

const SOON = {}
/** Abas com código próprio (cada uma liga e desliga suas atualizações). */
const MODULES = { globo: () => window.KairosGlobe, painel: () => window.KairosPainel, notas: () => window.KairosNotas, cameras: () => window.KairosCameras, tv: () => window.KairosTv, casa: () => window.KairosCasa, conteudo: () => window.KairosConteudo }

// openTab é global (função no topo do script): o globo também usa, no botão "Abrir na aba Câmeras".
function openTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name))
  const viewName = SOON[name] ? 'soon' : name
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.dataset.view === viewName))
  if (SOON[name]) $('soon-title').textContent = SOON[name]
  for (const [tab, get] of Object.entries(MODULES)) {
    if (tab === name) get()?.activate()
    else get()?.deactivate()
  }
  if (name === 'conversa') scrollDown()
}

document.querySelectorAll('.tab').forEach((t) => (t.onclick = () => openTab(t.dataset.tab)))

// ---------------------------------------------------------------------------
// Memória e estado
// ---------------------------------------------------------------------------

let knownFacts = new Set()

function renderFacts(facts, highlight = []) {
  const list = $('facts')
  list.innerHTML = ''
  for (const fact of facts.slice().reverse()) {
    const li = document.createElement('li')
    li.textContent = fact
    if (highlight.includes(fact) || (knownFacts.size && !knownFacts.has(fact))) li.classList.add('new')
    list.append(li)
  }
  knownFacts = new Set(facts)
  $('fact-count').textContent = facts.length
  $('facts-empty').style.display = facts.length ? 'none' : ''
}

async function refreshFacts(highlight) {
  const res = await api('/api/state')
  if (res.ok) renderFacts((await res.json()).facts, highlight)
}

async function load() {
  const res = await api('/api/state')
  if (!res.ok) return
  const { history, facts } = await res.json()
  knownFacts = new Set(facts)
  renderFacts(facts)
  for (const m of history) {
    if (m.role === 'user') addUser(m.content)
    else addBot(m.content)
  }
  input.focus()
}

let toastTimer
function toast(text) {
  const el = $('toast')
  el.textContent = text
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('show'), 5000)
}

// Eventos gerais do Kairos (ex.: o que ele aprendeu sozinho em segundo plano).
const events = new EventSource(`/api/events?token=${TOKEN}`)
events.onmessage = (e) => {
  const event = JSON.parse(e.data)
  if (event.type === 'ui') {
    // Uma ferramenta pediu para mostrar algo (ex.: globo nos terremotos).
    // switch: false = só atualiza a aba, sem trocar (ex.: cotação pedida no meio da conversa).
    if (event.switch === false) return window.KairosPainel?.refresh()
    if (event.player === 'stop') window.KairosRadio?.stop()
    if (event.tv === 'stop') window.KairosTv?.handle(event)
    if (event.radio) window.KairosRadio?.play(event.radio)
    if (event.reminder) window.KairosReminders?.show(event.reminder)
    if (event.reminders) window.KairosReminders?.load()
    if (event.avisos) window.KairosReminders?.loadWatchers()
    if (event.contas) window.KairosBills?.load()
    if (event.update) showUpdate(event.update)
    if (event.toast) toast(event.toast)
    if (event.packages) window.KairosCasa?.loadPackages()
    if (event.tvapp) window.KairosCasa?.tvAppStep(event.tvapp)
    if (event.agenda) window.KairosAgenda?.load(event.agenda === 'focus')
    if ('timer' in event) window.KairosCasa?.showTimer(event.timer)
    if (event.routines) window.KairosReminders?.loadRoutines()
    if (!event.tab) return
    openTab(event.tab)
    if (event.tab === 'globo') window.KairosGlobe?.handle(event)
    if (event.tab === 'cameras') window.KairosCameras?.handle(event)
    if (event.tab === 'painel') window.KairosPainel?.handle(event)
    if (event.tab === 'tv') window.KairosTv?.handle(event)
    if (event.tab === 'casa') window.KairosCasa?.handle(event)
    if (event.tab === 'conteudo') window.KairosConteudo?.handle(event)
  } else if (event.type === 'learn') {
    toast(`🧠 Aprendi: ${event.facts.join('; ')}`)
    refreshFacts(event.facts)
  }
}

// ---------------------------------------------------------------------------
// Esfera
// ---------------------------------------------------------------------------

const canvas = $('orb')
const ctx = canvas.getContext('2d')
let orbState = 'idle'

function setState(state, label) {
  orbState = state
  const status = $('status')
  status.textContent = label
  status.className = 'status is-' + state
}

// Pontos espalhados por igual numa esfera (espiral de Fibonacci).
const POINT_COUNT = 380
const POINTS = Array.from({ length: POINT_COUNT }, (_, i) => {
  const y = 1 - (i / (POINT_COUNT - 1)) * 2
  const r = Math.sqrt(1 - y * y)
  const theta = i * Math.PI * (3 - Math.sqrt(5))
  return [Math.cos(theta) * r, y, Math.sin(theta) * r]
})

const SPEED = { idle: 0.0025, thinking: 0.014, confirm: 0.004, speaking: 0.007 }
const COLOR = { idle: [56, 225, 255], thinking: [56, 225, 255], confirm: [255, 181, 71], speaking: [124, 200, 255] }
let angle = 0
let speed = SPEED.idle
let color = [...COLOR.idle]
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

function resize() {
  const dpr = window.devicePixelRatio || 1
  const { width, height } = canvas.getBoundingClientRect()
  canvas.width = width * dpr
  canvas.height = height * dpr
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
}
window.addEventListener('resize', resize)
resize()

function draw(time) {
  const { width, height } = canvas.getBoundingClientRect()
  const cx = width / 2
  const cy = height / 2
  // Muda devagar de velocidade e de cor (sem trancos).
  speed += ((SPEED[orbState] ?? SPEED.idle) - speed) * 0.05
  color = color.map((c, i) => c + ((COLOR[orbState] ?? COLOR.idle)[i] - c) * 0.06)
  if (!reduceMotion) angle += speed
  const pulse = orbState === 'thinking' ? 1 + Math.sin(time / 180) * 0.04 : orbState === 'speaking' ? 1 + Math.sin(time / 110) * 0.025 : 1 + Math.sin(time / 1400) * 0.01
  const radius = Math.min(width, height) * 0.33 * pulse
  const [r, g, b] = color.map(Math.round)

  ctx.clearRect(0, 0, width, height)

  // Brilho de fundo.
  const halo = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius * 1.5)
  halo.addColorStop(0, `rgba(${r},${g},${b},0.18)`)
  halo.addColorStop(1, `rgba(${r},${g},${b},0)`)
  ctx.fillStyle = halo
  ctx.fillRect(0, 0, width, height)

  // Anel em volta.
  ctx.strokeStyle = `rgba(${r},${g},${b},0.25)`
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.ellipse(cx, cy, radius * 1.32, radius * 0.34, -0.35, 0, Math.PI * 2)
  ctx.stroke()

  // Pontos da esfera, girando em dois eixos.
  const cosA = Math.cos(angle)
  const sinA = Math.sin(angle)
  const tilt = 0.4
  const cosT = Math.cos(tilt)
  const sinT = Math.sin(tilt)
  for (const [x, y, z] of POINTS) {
    const x1 = x * cosA - z * sinA
    const z1 = x * sinA + z * cosA
    const y2 = y * cosT - z1 * sinT
    const z2 = y * sinT + z1 * cosT
    const depth = (z2 + 1) / 2 // 0 = atrás, 1 = na frente
    ctx.fillStyle = `rgba(${r},${g},${b},${0.12 + depth * 0.85})`
    ctx.beginPath()
    ctx.arc(cx + x1 * radius, cy + y2 * radius, 0.6 + depth * 1.6, 0, Math.PI * 2)
    ctx.fill()
  }

  // Núcleo.
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 0.35)
  core.addColorStop(0, `rgba(230,250,255,0.9)`)
  core.addColorStop(0.4, `rgba(${r},${g},${b},0.35)`)
  core.addColorStop(1, `rgba(${r},${g},${b},0)`)
  ctx.fillStyle = core
  ctx.beginPath()
  ctx.arc(cx, cy, radius * 0.35, 0, Math.PI * 2)
  ctx.fill()

  requestAnimationFrame(draw)
}
requestAnimationFrame(draw)

load()

// ---------------------------------------------------------------------------
// Fechar o Kairos de vez (aberto pelo ícone, não tem terminal para dar Ctrl+C)
// ---------------------------------------------------------------------------

$('quit').onclick = async () => {
  if (!confirm('Fechar o Kairos de vez? Lembretes, alarmes, o celular e a TV param até você abrir de novo pelo ícone.\n\n(Para só esconder, feche a janela: o Kairos continua rodando.)')) return
  try {
    await api('/api/sair', { method: 'POST' })
  } catch {
    /* já fechou */
  }
  document.body.innerHTML = '<p style="margin:auto;padding:40px;color:#9fb3c8;font:16px system-ui;text-align:center">O Kairos foi fechado. Para abrir de novo, clique no ícone do Kairos.</p>'
  setTimeout(() => window.close(), 800)
}

// ---------------------------------------------------------------------------
// Atualização do Kairos: faixa no topo com o que mudou e o botão de atualizar
// ---------------------------------------------------------------------------

let updateDismissed = ''
let waitingRestart = false
function showUpdate(u) {
  const bar = $('update-bar')
  if (!bar || !['127.0.0.1', 'localhost'].includes(location.hostname)) return
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  if (u.state === 'updating') {
    bar.hidden = false
    bar.innerHTML = `<span>⏳</span><div class="txt">${esc(u.step || 'Atualizando…')}<small>A janela recarrega sozinha quando terminar.</small></div>`
    if (/Reabrindo/.test(u.step || '')) waitForRestart()
    return
  }
  if (u.state === 'error' && u.error) {
    bar.hidden = false
    bar.innerHTML = `<span>⚠️</span><div class="txt">Não deu para atualizar sozinho.<small>${esc(u.error)}</small></div><button class="ghost small-btn" id="upd-close" type="button">Fechar</button>`
    $('upd-close').onclick = () => (bar.hidden = true)
    return
  }
  if (u.available && updateDismissed !== u.head) {
    bar.hidden = false
    bar.innerHTML = `<span>🆕</span><div class="txt"><b>Atualização do Kairos</b> (${u.count} ${u.count === 1 ? 'mudança' : 'mudanças'})<ul>${u.items.slice(0, 4).map((i) => `<li>${esc(i.subject)}</li>`).join('')}</ul></div><button class="ghost small-btn" id="upd-go" type="button">Atualizar agora</button><button class="ghost small-btn" id="upd-later" type="button">Depois</button>`
    $('upd-go').onclick = () => window.KairosApi('/api/atualizacao/aplicar', { method: 'POST' }).then((r) => r.json()).then(showUpdate).catch((e) => toast(e.message))
    $('upd-later').onclick = () => {
      updateDismissed = u.head
      bar.hidden = true
    }
    return
  }
  let seen = ''
  try {
    seen = localStorage.getItem('kairos.newsSeen') || ''
  } catch {
    /* sem armazenamento */
  }
  if (u.news?.length && seen !== u.news.join('|')) {
    bar.hidden = false
    bar.innerHTML = `<span>✨</span><div class="txt"><b>Novidades desta versão</b><ul>${u.news.slice(0, 6).map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div><button class="ghost small-btn" id="upd-ok" type="button">OK</button>`
    $('upd-ok').onclick = () => {
      try {
        localStorage.setItem('kairos.newsSeen', u.news.join('|'))
      } catch {
        /* vale só agora */
      }
      bar.hidden = true
    }
    return
  }
  bar.hidden = true
}

/** O Kairos fechou para reabrir: espera ele voltar e recarrega (a página nova traz a chave nova). */
function waitForRestart() {
  if (waitingRestart) return
  waitingRestart = true
  const started = Date.now()
  const tick = async () => {
    try {
      const r = await fetch('/', { cache: 'no-store' })
      const html = await r.text()
      if (r.ok && html.includes('kairos-token') && !html.includes(TOKEN)) return location.reload()
    } catch {
      /* ainda fechado */
    }
    if (Date.now() - started < 120_000) setTimeout(tick, 1500)
    else $('update-bar').innerHTML = '<span>⚠️</span><div class="txt">O Kairos não voltou sozinho.<small>Clique no ícone do Kairos para abrir de novo.</small></div>'
  }
  setTimeout(tick, 2500)
}

window.KairosApi('/api/atualizacao').then((r) => (r.ok ? r.json() : null)).then((u) => u && showUpdate(u)).catch(() => {})
