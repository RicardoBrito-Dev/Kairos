// Planeta holográfico do Kairos (o visual do planeta do horizonte, em three.js): oceano escuro com
// grade, continentes em pontos que acendem de dia e apagam de noite, costa e fronteiras em neon,
// atmosfera, estrelas e brilho (bloom). Arrastar gira como no Google Earth (de lado em volta do
// eixo, de cima para baixo muda a latitude) e a roda aproxima indo para onde o cursor está.
//
// Ele fala a mesma "língua" do globe.gl que o globe.js já usava (pointsData, pathsData,
// htmlElementsData, pointOfView…): todas as camadas do Kairos continuam funcionando, só que
// desenhadas no estilo holograma. O que o globo antigo fazia e este não precisa (imagem do
// globo, relevo) é aceito e ignorado.

import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { LAND_DOTS_B64 } from './planeta-pontos.js'

/** Raio da Terra na cena (o mesmo do globe.gl: altitude 1 = um raio acima do chão). */
const R = 100
const WORLD_50M = 'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json'

const toVec = (lat, lon, r, out = new THREE.Vector3()) => {
  const p = (lat * Math.PI) / 180
  const l = (lon * Math.PI) / 180
  return out.set(r * Math.cos(p) * Math.cos(l), r * Math.sin(p), -r * Math.cos(p) * Math.sin(l))
}
const latLngOf = (v) => {
  const n = v.length() || 1
  return { lat: (Math.asin(THREE.MathUtils.clamp(v.y / n, -1, 1)) * 180) / Math.PI, lng: (Math.atan2(-v.z, v.x) * 180) / Math.PI }
}

/** Direção do Sol (ponto subsolar aproximado), para o lado da noite ficar mais apagado. */
function sunDir(d = new Date()) {
  const start = Date.UTC(d.getUTCFullYear(), 0, 0)
  const doy = (d.getTime() - start) / 86_400_000
  const decl = -23.44 * Math.cos(((2 * Math.PI) / 365) * (doy + 10))
  const hours = d.getUTCHours() + d.getUTCMinutes() / 60
  return toVec(decl, -15 * (hours - 12), 1).normalize()
}

// Qualquer cor do CSS (#hex, rgb(), rgba(), nomes) → [r, g, b, a] de 0 a 1.
const colorCtx = document.createElement('canvas').getContext('2d')
const colorCache = new Map()
function rgba(css) {
  if (Array.isArray(css)) return rgba(css[0])
  const key = String(css ?? '#ffffff')
  let c = colorCache.get(key)
  if (c) return c
  colorCtx.fillStyle = '#000'
  colorCtx.fillStyle = key
  const s = colorCtx.fillStyle
  if (s.startsWith('#')) c = [parseInt(s.slice(1, 3), 16) / 255, parseInt(s.slice(3, 5), 16) / 255, parseInt(s.slice(5, 7), 16) / 255, 1]
  else {
    const m = s.match(/[\d.]+/g)?.map(Number) ?? [255, 255, 255, 1]
    c = [m[0] / 255, m[1] / 255, m[2] / 255, m[3] ?? 1]
  }
  if (colorCache.size > 2000) colorCache.clear()
  colorCache.set(key, c)
  return c
}

// ---------------------------------------------------------------------------
// Shaders (do planeta do horizonte, ajustados para o raio 100)
// ---------------------------------------------------------------------------

const LAND_VERT = `
  uniform vec3 uSun;
  uniform float uScale;
  uniform float uReveal;
  uniform float uTime;
  uniform vec3 uHome;
  varying float vA;
  varying float vDay;
  void main() {
    vec3 n = normalize(position);
    vDay = smoothstep(-0.15, 0.25, dot(n, uSun));
    float far = acos(clamp(dot(n, uHome), -1.0, 1.0)) / 3.14159;
    float shown = smoothstep(uReveal, uReveal - 0.03, far);
    vA = shown * (0.9 + 0.1 * sin(uTime * 2.0 + position.x * 0.3));
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(0.85 * uScale / -mv.z, 1.0, 4.5);
    gl_Position = projectionMatrix * mv;
  }
`
const LAND_FRAG = `
  uniform float uNight;
  uniform float uOn;
  varying float vA;
  varying float vDay;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    vec3 day = vec3(0.35, 0.92, 1.0);
    vec3 night = vec3(0.05, 0.32, 0.45);
    gl_FragColor = vec4(mix(night, day, vDay), smoothstep(1.0, 0.4, d) * vA * mix(uNight, 0.95, vDay) * uOn);
  }
`
const OCEAN_VERT = `
  varying vec3 vN;
  varying vec3 vP;
  varying vec3 vView;
  void main() {
    vP = position;
    vN = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`
const OCEAN_FRAG = `
  uniform vec3 uSun;
  uniform float uReveal;
  uniform vec3 uHome;
  uniform float uNightLine;
  varying vec3 vN;
  varying vec3 vP;
  varying vec3 vView;
  void main() {
    vec3 n = normalize(vP);
    float lat = asin(clamp(n.y, -1.0, 1.0)) * 57.2958;
    float lon = atan(-n.z, n.x) * 57.2958;
    vec2 g = abs(fract(vec2(lat, lon) / 15.0) - 0.5);
    vec2 w = fwidth(vec2(lat, lon) / 15.0);
    float grid = max(1.0 - smoothstep(0.0, w.x * 1.3, g.x), 1.0 - smoothstep(0.0, w.y * 1.3, g.y)) * 0.12;
    float sd = dot(n, uSun);
    float day = smoothstep(-0.15, 0.25, sd);
    float rim = pow(1.0 - max(dot(vN, vView), 0.0), 3.0);
    float far = acos(clamp(dot(n, uHome), -1.0, 1.0)) / 3.14159;
    float shown = smoothstep(uReveal, uReveal - 0.03, far);
    // Linha do amanhecer/anoitecer (com a camada Dia e noite ligada).
    float dusk = uNightLine * smoothstep(0.012, 0.0, abs(sd)) * 0.3;
    vec3 col = vec3(0.003, 0.014, 0.024) + vec3(0.0, 0.03, 0.05) * day + vec3(0.0, 0.8, 1.0) * grid * shown + vec3(0.0, 0.5, 0.75) * rim * 0.28 + vec3(1.0, 0.75, 0.35) * dusk;
    gl_FragColor = vec4(col, 1.0);
  }
`
const ATM_VERT = `
  varying vec3 vP;
  varying vec3 vC;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vP = mv.xyz;
    vC = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    gl_Position = projectionMatrix * mv;
  }
`
const ATM_FRAG = `
  uniform float uPower;
  uniform float uR;
  uniform float uAtm;
  varying vec3 vP;
  varying vec3 vC;
  void main() {
    vec3 d = normalize(vP);
    float h = length(vC - d * dot(vC, d));
    float a = clamp((uAtm - h) / (uAtm - uR), 0.0, 1.0);
    gl_FragColor = vec4(0.0, 0.72, 1.0, pow(a, 3.2) * uPower * 0.5);
  }
`
/** Pontos das camadas (aviões de longe, rádios, queimadas, raios…): disco com halo. */
const PTS_VERT = `
  attribute float size;
  attribute vec4 tint;
  varying vec4 vColor;
  uniform float uScale;
  uniform float uMax;
  void main() {
    vColor = tint;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(size * uScale / -mv.z, 2.5, uMax);
    gl_Position = projectionMatrix * mv;
  }
`
const PTS_FRAG = `
  varying vec4 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float dotC = smoothstep(0.42, 0.12, d);
    float halo = (1.0 - d) * 0.2;
    gl_FragColor = vec4(vColor.rgb * (dotC * 0.95 + halo), (dotC + halo) * vColor.a);
  }
`
/** Linhas (rotas, cabos, órbitas, divisas, vento): cor por vértice e tracejado que anda. */
const PATH_VERT = `
  attribute vec4 tint;
  attribute vec4 dash;
  varying vec4 vColor;
  varying vec4 vDash;
  void main() {
    vColor = tint;
    vDash = dash;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const PATH_FRAG = `
  uniform float uTime;
  varying vec4 vColor;
  varying vec4 vDash;
  void main() {
    // vDash: (posição ao longo da linha 0..1, tamanho do traço, tamanho do vão, ms por volta)
    if (vDash.z > 0.0) {
      float period = vDash.y + vDash.z;
      float t = vDash.w > 0.0 ? uTime * 1000.0 / vDash.w : 0.0;
      float f = fract((vDash.x - t) / period);
      if (f * period > vDash.y) discard;
    }
    if (vColor.a < 0.01) discard;
    gl_FragColor = vColor;
  }
`
/** Anel que pulsa para fora (terremoto), num disco virado para fora da superfície. */
const PULSE_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const PULSE_FRAG = `
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uPhase;
  varying vec2 vUv;
  void main() {
    float r = length(vUv - 0.5) * 2.0;
    if (r > 1.0) discard;
    float a = 0.0;
    for (int k = 0; k < 2; k++) {
      float t = fract(uTime * 0.45 + uPhase + float(k) * 0.5);
      a += smoothstep(0.06, 0.0, abs(r - t)) * (1.0 - t);
    }
    a += smoothstep(0.22, 0.0, r) * 0.6;
    gl_FragColor = vec4(uColor, a);
  }
`

// ---------------------------------------------------------------------------
// Blocos de mapa (foto de satélite, mapa escuro, ruas), do satelliteLayer do horizonte:
// cada bloco Web Mercator vira um pedaço de esfera já na latitude certa da projeção.
// ---------------------------------------------------------------------------

const mercLat = (yf, n) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * yf) / n))) * 180) / Math.PI
function tileXY(z, lat, lon) {
  const n = 2 ** z
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180)
  return { fx: ((lon + 180) / 360) * n, fy: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n }
}

function createTileLayer(scene, camera, anisotropy) {
  const BASE_Z = 3
  const MAX_TILES = 160
  const MAX_LOADING = 6
  const R_TILE = R * 1.0008
  const group = new THREE.Group()
  group.visible = false
  scene.add(group)
  const tiles = new Map()
  let queue = []
  let loading = 0
  let lastPick = 0
  const camLast = new THREE.Vector3(NaN, NaN, NaN)
  let wanted = new Set()
  let tick = 0
  let urlFn = null
  let maxZ = 18
  let gen = 0
  const v = new THREE.Vector3()
  const key = (z, x, y) => `${z}/${x}/${y}`

  function geometry(z, x, y) {
    const n = 2 ** z
    const S = z <= 4 ? 16 : z <= 8 ? 8 : 3
    const pos = new Float32Array((S + 1) * (S + 1) * 3)
    const uv = new Float32Array((S + 1) * (S + 1) * 2)
    for (let j = 0; j <= S; j++)
      for (let i = 0; i <= S; i++) {
        const k = j * (S + 1) + i
        toVec(mercLat(y + j / S, n), ((x + i / S) / n) * 360 - 180, R_TILE, v).toArray(pos, k * 3)
        uv[k * 2] = i / S
        uv[k * 2 + 1] = j / S
      }
    const idx = []
    for (let j = 0; j < S; j++)
      for (let i = 0; i < S; i++) {
        const a = j * (S + 1) + i
        idx.push(a, a + S + 1, a + 1, a + 1, a + S + 1, a + S + 2)
      }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    g.setIndex(idx)
    g.computeBoundingSphere()
    return g
  }

  function drop(t) {
    if (t.mesh) {
      group.remove(t.mesh)
      t.mesh.geometry.dispose()
      t.mesh.material.dispose()
    }
    t.tex?.dispose()
    t.bmp?.close?.()
    tiles.delete(t.key)
  }

  function load(z, x, y) {
    const k = key(z, x, y)
    const t = { key: k, z, x, y, mesh: null, tex: null, bmp: null, used: tick, state: 'loading', gen }
    tiles.set(k, t)
    loading++
    fetch(urlFn(x, y, z), { signal: AbortSignal.timeout(20_000) })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.blob()
      })
      .then((b) => createImageBitmap(b))
      .then((bmp) => {
        if (tiles.get(k) !== t || t.gen !== gen) return bmp.close?.()
        const tex = new THREE.Texture(bmp)
        tex.flipY = false
        tex.colorSpace = THREE.SRGBColorSpace
        tex.anisotropy = anisotropy
        tex.needsUpdate = true
        const mat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(0.82, 0.86, 0.9), depthWrite: false, side: THREE.DoubleSide })
        const mesh = new THREE.Mesh(geometry(z, x, y), mat)
        mesh.renderOrder = 1 + z / 100
        mesh.visible = wanted.has(k)
        group.add(mesh)
        Object.assign(t, { mesh, tex, bmp, state: 'ready' })
      })
      .catch(() => {
        if (tiles.get(k) === t) t.state = 'fail'
      })
      .finally(() => {
        loading--
        pump()
      })
  }

  function pump() {
    while (loading < MAX_LOADING && queue.length) {
      const q = queue.shift()
      if (!tiles.has(key(q.z, q.x, q.y))) load(q.z, q.x, q.y)
    }
  }

  function around(z, lat, lon, halfKm) {
    const n = 2 ** z
    const { fx, fy } = tileXY(z, lat, lon)
    const tileKm = (40075 * Math.cos((lat * Math.PI) / 180)) / n
    const k = Math.min(3, Math.ceil(halfKm / Math.max(tileKm, 1e-3)))
    const out = []
    for (let dy = -k; dy <= k; dy++)
      for (let dx = -k; dx <= k; dx++) {
        const x = (((Math.floor(fx) + dx) % n) + n) % n
        const y = Math.floor(fy) + dy
        if (y < 0 || y >= n) continue
        out.push({ z, x, y, pri: Math.hypot(Math.floor(fx) + dx + 0.5 - fx, y + 0.5 - fy) })
      }
    return out
  }

  function pick(alt) {
    tick++
    const want = new Map()
    const n0 = 2 ** BASE_Z
    for (let x = 0; x < n0; x++) for (let y = 0; y < n0; y++) want.set(key(BASE_Z, x, y), { z: BASE_Z, x, y, pri: 100 })
    v.copy(camera.position).normalize()
    const lat = (Math.asin(v.y) * 180) / Math.PI
    const lon = (Math.atan2(-v.z, v.x) * 180) / Math.PI
    const h = Math.max(alt, 0.00005)
    const halfKm = h * 6371 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * Math.max(1, camera.aspect)
    const z = Math.round(THREE.MathUtils.clamp(Math.log2((40075 * Math.cos((lat * Math.PI) / 180)) / Math.max(halfKm / 2, 0.05)), BASE_Z, maxZ))
    if (z > BASE_Z + 1) {
      for (const t of around(z, lat, lon, halfKm)) want.set(key(t.z, t.x, t.y), t)
      const zc = Math.max(BASE_Z + 1, z - 3)
      for (const t of around(zc, lat, lon, halfKm)) want.set(key(t.z, t.x, t.y), { ...t, pri: t.pri + 0.5 })
    }
    wanted = new Set(want.keys())
    for (const k of wanted) {
      const t = tiles.get(k)
      if (t) t.used = tick
    }
    queue = [...want.entries()].filter(([k]) => !tiles.has(k)).map(([, t]) => t).sort((a, b) => a.pri - b.pri || b.z - a.z)
    pump()
    for (const t of tiles.values()) if (t.mesh) t.mesh.visible = wanted.has(t.key)
    if (tiles.size > MAX_TILES) {
      const old = [...tiles.values()].filter((t) => t.z !== BASE_Z && !wanted.has(t.key) && t.state !== 'loading').sort((a, b) => a.used - b.used)
      for (const t of old.slice(0, tiles.size - MAX_TILES)) drop(t)
    }
  }

  return {
    get on() {
      return Boolean(urlFn)
    },
    setUrl(fn, max) {
      if (fn === urlFn) return
      // Trocou de mapa: os blocos do outro saem.
      gen++
      queue = []
      for (const t of [...tiles.values()]) drop(t)
      urlFn = fn || null
      maxZ = max || 18
      group.visible = Boolean(urlFn)
      lastPick = 0
    },
    setMax(max) {
      maxZ = max || 18
    },
    update(alt) {
      if (!urlFn) return
      const now = performance.now()
      if (now - lastPick < 350) return
      if (lastPick !== 0 && camLast.distanceToSquared(camera.position) < 1e-8) return
      lastPick = now
      camLast.copy(camera.position)
      pick(alt)
    }
  }
}

// ---------------------------------------------------------------------------
// Costa e fronteiras (world-atlas 50 m, TopoJSON decodificado aqui)
// ---------------------------------------------------------------------------

function topoArcs(topo) {
  const [sx, sy] = topo.transform?.scale ?? [1, 1]
  const [tx, ty] = topo.transform?.translate ?? [0, 0]
  return topo.arcs.map((arc) => {
    let x = 0
    let y = 0
    const out = []
    for (const [dx, dy] of arc) {
      x += dx
      y += dy
      out.push(x * sx + tx, y * sy + ty)
    }
    return out
  })
}

// ---------------------------------------------------------------------------
// O planeta
// ---------------------------------------------------------------------------

export function createPlanet(host) {
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative'
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  // Resolução um pouco abaixo da tela em monitores de alta densidade: o brilho e os pontos pesavam.
  const PIXEL_RATIO = Math.min(window.devicePixelRatio, 1.25)
  renderer.setPixelRatio(PIXEL_RATIO)
  renderer.setClearColor(0x000000, 0)
  renderer.debug.checkShaderErrors = false
  renderer.domElement.style.display = 'block'
  renderer.domElement.style.touchAction = 'none'
  host.appendChild(renderer.domElement)
  // Marcadores HTML por cima do canvas (o globe.js cria os elementos).
  const overlay = document.createElement('div')
  overlay.className = 'planet-html'
  overlay.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none'
  host.appendChild(overlay)
  const tip = document.createElement('div')
  tip.className = 'planet-tip'
  tip.style.cssText = 'position:absolute;pointer-events:none;z-index:5;display:none'
  host.appendChild(tip)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(45, 1, 0.04, 20000)
  camera.position.set(0, 0, R * 3.4)
  camera.lookAt(0, 0, 0)

  const composer = new EffectComposer(renderer)
  composer.addPass(new RenderPass(scene, camera))
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.42, 0.35, 0.22)
  // Fundo transparente: o brilho só acrescenta luz, sem pintar uma névoa na transparência.
  bloom.blendMaterial.blending = THREE.CustomBlending
  bloom.blendMaterial.blendEquation = THREE.AddEquation
  bloom.blendMaterial.blendSrc = THREE.SrcAlphaFactor
  bloom.blendMaterial.blendDst = THREE.OneFactor
  bloom.blendMaterial.blendEquationAlpha = THREE.AddEquation
  bloom.blendMaterial.blendSrcAlpha = THREE.ZeroFactor
  bloom.blendMaterial.blendDstAlpha = THREE.OneFactor
  bloom.blendMaterial.uniforms.opacity.value = 0.45
  composer.addPass(bloom)
  composer.addPass(new OutputPass())

  const sun = sunDir()
  const startDir = new THREE.Vector3(0, 0, 1)
  const uTime = { value: 0 }

  // ---------- Terra ----------
  const earth = new THREE.Group()
  scene.add(earth)
  const oceanMat = new THREE.ShaderMaterial({
    uniforms: { uSun: { value: sun }, uReveal: { value: 0 }, uHome: { value: startDir }, uNightLine: { value: 0 } },
    vertexShader: OCEAN_VERT,
    fragmentShader: OCEAN_FRAG
  })
  earth.add(new THREE.Mesh(new THREE.SphereGeometry(R * 0.995, 128, 96), oceanMat))

  const dotsRaw = (() => {
    const bin = atob(LAND_DOTS_B64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new Int16Array(bytes.buffer)
  })()
  const landPos = new Float32Array((dotsRaw.length / 2) * 3)
  const v = new THREE.Vector3()
  for (let i = 0; i < dotsRaw.length / 2; i++) toVec(dotsRaw[i * 2] / 100, dotsRaw[i * 2 + 1] / 100, R * 1.002, v).toArray(landPos, i * 3)
  const landGeo = new THREE.BufferGeometry()
  landGeo.setAttribute('position', new THREE.BufferAttribute(landPos, 3))
  const landMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uSun: { value: sun }, uScale: { value: 300 }, uReveal: { value: 0 }, uTime, uHome: { value: startDir }, uNight: { value: 0.55 }, uOn: { value: 1 } },
    vertexShader: LAND_VERT,
    fragmentShader: LAND_FRAG
  })
  earth.add(new THREE.Points(landGeo, landMat))

  const atmMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uPower: { value: 0 }, uR: { value: R }, uAtm: { value: R * 1.07 } },
    vertexShader: ATM_VERT,
    fragmentShader: ATM_FRAG
  })
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(R * 1.13, 96, 64), atmMat))
  {
    const axis = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -R * 1.35, 0), new THREE.Vector3(0, R * 1.35, 0)])
    scene.add(new THREE.Line(axis, new THREE.LineBasicMaterial({ color: '#7df3ff', transparent: true, opacity: 0.18 })))
  }

  // Costa e fronteiras: chegam da internet (world-atlas); até lá só os pontos.
  const coastMat = new THREE.LineBasicMaterial({ color: '#9ff6ff', transparent: true, opacity: 0.36, blending: THREE.AdditiveBlending, depthWrite: false })
  const borderGlow = new THREE.LineBasicMaterial({ color: '#00e5ff', transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false })
  const segGeo = (lines, r) => {
    const pts = []
    for (const l of lines)
      for (let i = 0; i + 3 < l.length; i += 2) {
        toVec(l[i + 1], l[i], r, v)
        pts.push(v.x, v.y, v.z)
        toVec(l[i + 3], l[i + 2], r, v)
        pts.push(v.x, v.y, v.z)
      }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
    return g
  }
  fetch(WORLD_50M)
    .then((r) => r.json())
    .then((topo) => {
      const arcs = topoArcs(topo)
      // Quantos países usam cada trecho: dois = fronteira (ganha brilho), um = costa.
      const uses = new Uint8Array(arcs.length)
      for (const g of topo.objects.countries.geometries) {
        const rings = g.type === 'Polygon' ? g.arcs : g.type === 'MultiPolygon' ? g.arcs.flat() : []
        for (const ring of rings) for (const a of ring) uses[a < 0 ? ~a : a]++
      }
      earth.add(new THREE.LineSegments(segGeo(arcs, R * 1.0011), coastMat))
      earth.add(new THREE.LineSegments(segGeo(arcs.filter((_, i) => uses[i] > 1), R * 1.0045), borderGlow))
    })
    .catch(() => {})

  // Estrelas.
  {
    const n = 2400
    const pos = new Float32Array(n * 3)
    const col = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      const u = Math.random() * 2 - 1
      const a = Math.random() * Math.PI * 2
      const s = Math.sqrt(1 - u * u)
      pos.set([Math.cos(a) * s * 9000, u * 9000, Math.sin(a) * s * 9000], i * 3)
      const b = 0.35 + Math.random() * 0.65
      const c = Math.random()
      col.set(c < 0.12 ? [b, b * 0.75, b * 0.45] : c < 0.3 ? [b * 0.6, b * 0.85, b] : [b, b, b], i * 3)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.75, depthWrite: false })))
  }

  // Blocos de mapa e nuvens.
  const tilesLayer = createTileLayer(scene, camera, renderer.capabilities.getMaxAnisotropy())
  let cloudMesh = null

  // ---------- Camadas (a "língua" do globe.gl) ----------
  const cfg = {}
  /** Acessor que é nome de campo ("lat") ou função. */
  const field = (name, d, fallback) => {
    const a = cfg[name]
    if (typeof a === 'function') return a(d)
    if (typeof a === 'string') return d?.[a]
    return a ?? fallback
  }

  // Pontos (tudo numa geometria só).
  const ptsMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uScale: { value: 300 }, uMax: { value: 18 } },
    vertexShader: PTS_VERT,
    fragmentShader: PTS_FRAG
  })
  const ptsGeo = new THREE.BufferGeometry()
  const ptsObj = new THREE.Points(ptsGeo, ptsMat)
  ptsObj.frustumCulled = false
  ptsObj.renderOrder = 4
  scene.add(ptsObj)
  function setPoints(list) {
    const n = list.length
    const pos = new Float32Array(n * 3)
    const size = new Float32Array(n)
    const tint = new Float32Array(n * 4)
    list.forEach((d, i) => {
      const lat = field('pointLat', d, d.lat)
      const lng = field('pointLng', d, d.lng)
      const alt = Number(field('pointAltitude', d, 0.004)) || 0
      toVec(lat, lng, R * (1 + Math.max(alt, 0.0025)), v).toArray(pos, i * 3)
      const rad = Number(field('pointRadius', d, 0.055)) || 0.055
      // Raio em graus → diâmetro no mundo (dobrado: os pontos do holograma são discos com halo).
      size[i] = ((rad * Math.PI) / 180) * R * 6
      const c = rgba(field('pointColor', d, '#ffffff'))
      tint.set([c[0], c[1], c[2], c[3]], i * 4)
    })
    ptsGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    ptsGeo.setAttribute('size', new THREE.BufferAttribute(size, 1))
    ptsGeo.setAttribute('tint', new THREE.BufferAttribute(tint, 4))
    ptsGeo.setDrawRange(0, n)
  }

  // Linhas (todas numa geometria de segmentos, com cor e tracejado por vértice).
  const pathMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime },
    vertexShader: PATH_VERT,
    fragmentShader: PATH_FRAG
  })
  const pathGeo = new THREE.BufferGeometry()
  const pathObj = new THREE.LineSegments(pathGeo, pathMat)
  pathObj.frustumCulled = false
  pathObj.renderOrder = 3
  scene.add(pathObj)
  /** Para achar a linha sob o mouse: cada uma com os pontos dela. */
  let pathIndex = []
  function setPaths(list) {
    const pos = []
    const tint = []
    const dash = []
    pathIndex = []
    for (const p of list) {
      const raw = field('pathPoints', p, p.points) ?? []
      if (raw.length < 2) continue
      const pts = raw.map((q) => {
        const lat = cfg.pathPointLat ? field('pathPointLat', q) : q.lat ?? q[0]
        const lng = cfg.pathPointLng ? field('pathPointLng', q) : q.lng ?? q[1]
        const alt = cfg.pathPointAlt ? Number(field('pathPointAlt', q)) : q.alt ?? 0.001
        return toVec(lat, lng, R * (1 + Math.max(alt, 0.0012)), new THREE.Vector3())
      })
      const color = field('pathColor', p, '#38e1ff')
      const c0 = rgba(Array.isArray(color) ? color[0] : color)
      const c1 = rgba(Array.isArray(color) ? color[color.length - 1] : color)
      const dl = Number(field('pathDashLength', p, 1)) || 1
      const gap = Number(field('pathDashGap', p, 0)) || 0
      const anim = Number(field('pathDashAnimateTime', p, 0)) || 0
      // Distância ao longo da linha (0 no começo, 1 no fim) para o tracejado.
      const acc = [0]
      for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + pts[i].distanceTo(pts[i - 1]))
      const total = acc[acc.length - 1] || 1
      const at = (i) => {
        const t = acc[i] / total
        return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t, c0[3] + (c1[3] - c0[3]) * t]
      }
      const start = pos.length / 3
      for (let i = 0; i + 1 < pts.length; i++) {
        // Não liga dois pontos do outro lado do mundo (linha que cruza a emenda dos 180°).
        if (pts[i].distanceTo(pts[i + 1]) > R * 0.6) continue
        pos.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z)
        tint.push(...at(i), ...at(i + 1))
        dash.push(acc[i] / total, dl, gap, anim, acc[i + 1] / total, dl, gap, anim)
      }
      pathIndex.push({ p, pts, start, count: pos.length / 3 - start })
    }
    pathGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    pathGeo.setAttribute('tint', new THREE.Float32BufferAttribute(tint, 4))
    pathGeo.setAttribute('dash', new THREE.Float32BufferAttribute(dash, 4))
    pathGeo.setDrawRange(0, pos.length / 3)
  }

  // Polígonos: os países ficam para a mira e o clique; o escolhido e o sob a mira ganham contorno
  // aceso (âmbar e claro, como no horizonte). O cone dos furacões vira um contorno fraco.
  let polygons = []
  let hoverPoly = null
  const polyLineMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
  const polyGeo = new THREE.BufferGeometry()
  const polyObj = new THREE.LineSegments(polyGeo, polyLineMat)
  polyObj.frustumCulled = false
  polyObj.renderOrder = 5
  earth.add(polyObj)
  const ringsOf = (f) => {
    const g = f.geometry
    if (!g) return []
    return g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : []
  }
  function restylePolys() {
    const pos = []
    const col = []
    for (const f of polygons) {
      if (f.kind === 'night') continue
      let c = null
      if (f.kind === 'cone') c = [0.43, 0.66, 1, 0.55]
      else {
        const stroke = rgba(field('polygonStrokeColor', f, 'rgba(0,0,0,0)'))
        if (stroke[3] >= 0.9) c = [1, 0.71, 0.278, 1]
        else if (f === hoverPoly) c = [1, 0.906, 0.76, 0.9]
      }
      if (!c) continue
      for (const ring of ringsOf(f))
        for (let i = 0; i + 1 < ring.length; i++) {
          toVec(ring[i][1], ring[i][0], R * 1.0016, v)
          pos.push(v.x, v.y, v.z)
          toVec(ring[i + 1][1], ring[i + 1][0], R * 1.0016, v)
          pos.push(v.x, v.y, v.z)
          col.push(c[0], c[1], c[2], c[3], c[0], c[1], c[2], c[3])
        }
    }
    polyGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    polyGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4))
  }
  // Caixa de cada país (acha o país sob o mouse sem testar todos).
  const bboxes = new WeakMap()
  function bbox(f) {
    let b = bboxes.get(f)
    if (b) return b
    b = [180, 90, -180, -90]
    for (const ring of ringsOf(f))
      for (const [x, y] of ring) {
        if (x < b[0]) b[0] = x
        if (y < b[1]) b[1] = y
        if (x > b[2]) b[2] = x
        if (y > b[3]) b[3] = y
      }
    bboxes.set(f, b)
    return b
  }
  function inRing(lat, lng, ring) {
    let hit = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]
      const [xj, yj] = ring[j]
      if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit
    }
    return hit
  }
  function polygonAt(lat, lng) {
    for (const f of polygons) {
      if (f.kind) continue
      const b = bbox(f)
      if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) continue
      const g = f.geometry
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []
      for (const poly of polys) if (inRing(lat, lng, poly[0]) && !poly.slice(1).some((h) => inRing(lat, lng, h))) return f
    }
    return null
  }

  // Anéis (terremotos fortes).
  const ringGroup = new THREE.Group()
  ringGroup.renderOrder = 6
  earth.add(ringGroup)
  const discGeo = new THREE.PlaneGeometry(1, 1)
  function setRings(list) {
    for (const m of ringGroup.children) m.material.dispose()
    ringGroup.clear()
    list.forEach((d, i) => {
      const lat = field('ringLat', d, d.lat)
      const lng = field('ringLng', d, d.lng)
      const maxR = Number(field('ringMaxRadius', d, 2)) || 2
      const colorFn = cfg.ringColor ? cfg.ringColor(d) : null
      const c = rgba(typeof colorFn === 'function' ? colorFn(0) : colorFn ?? '#ff6a3d')
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime, uColor: { value: new THREE.Color(c[0], c[1], c[2]) }, uPhase: { value: (i * 0.37) % 1 } },
        vertexShader: PULSE_VERT,
        fragmentShader: PULSE_FRAG
      })
      const m = new THREE.Mesh(discGeo, mat)
      const p = toVec(lat, lng, R * 1.002)
      m.position.copy(p)
      m.lookAt(p.clone().multiplyScalar(2))
      const s = ((maxR * Math.PI) / 180) * R * 2
      m.scale.set(s, s, 1)
      ringGroup.add(m)
    })
  }

  // Marcadores HTML.
  let htmlList = []
  const htmlEls = new Map()
  function setHtml(list) {
    htmlList = list
    const keep = new Set()
    for (const d of list) {
      const el = cfg.htmlElement ? cfg.htmlElement(d) : null
      if (!el) continue
      keep.add(el)
      if (el.parentNode !== overlay) {
        el.style.position = 'absolute'
        el.style.left = '0'
        el.style.top = '0'
        overlay.appendChild(el)
      }
      htmlEls.set(d, el)
    }
    for (const el of [...overlay.children]) if (!keep.has(el)) el.remove()
    for (const d of [...htmlEls.keys()]) if (!list.includes(d)) htmlEls.delete(d)
    placeHtml(true)
  }
  const proj = new THREE.Vector3()
  const camDir = new THREE.Vector3()
  let viewW = 1
  let viewH = 1
  const lastCam = new THREE.Vector3(NaN, 0, 0)
  let htmlDirty = true
  function placeHtml(force = false) {
    // Marcadores só se mexem quando a câmera mexe ou a lista muda.
    if (!force && !htmlDirty && lastCam.distanceToSquared(camera.position) < 1e-10) return
    lastCam.copy(camera.position)
    htmlDirty = false
    camDir.copy(camera.position).normalize()
    const dist = camera.position.length()
    const horizon = R / dist
    for (const d of htmlList) {
      const el = htmlEls.get(d)
      if (!el) continue
      const lat = field('htmlLat', d, d.lat)
      const lng = field('htmlLng', d, d.lng)
      const alt = Number(field('htmlAltitude', d, 0)) || 0
      toVec(lat, lng, R * (1 + alt), proj)
      // Do outro lado da Terra: some (o mesmo teste do horizonte).
      const n = proj.clone().normalize()
      const visible = n.dot(camDir) > horizon - alt * 0.5
      proj.project(camera)
      const x = (proj.x * 0.5 + 0.5) * viewW
      const y = (-proj.y * 0.5 + 0.5) * viewH
      el.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
      if (cfg.htmlElementVisibilityModifier) cfg.htmlElementVisibilityModifier(el, visible)
      else el.style.opacity = visible ? '' : '0'
      if (force) el.style.zIndex = String(Math.round(1000 - proj.z * 500))
    }
  }

  // ---------- Câmera: arrastar, roda, pinça, voo ----------
  const listeners = { change: new Set(), end: new Set(), start: new Set() }
  const controls = {
    autoRotate: true,
    autoRotateSpeed: 0.35,
    zoomSpeed: 1,
    minDistance: R * 1.0015,
    maxDistance: R * 9,
    enabled: true,
    addEventListener: (n, f) => listeners[n]?.add(f),
    removeEventListener: (n, f) => listeners[n]?.delete(f),
    update() {}
  }
  const emit = (n) => {
    for (const f of listeners[n] ?? []) {
      try {
        f()
      } catch (e) {
        console.warn(e)
      }
    }
  }
  let endTimer = null
  const changed = (user) => {
    emit('change')
    if (user) {
      clearTimeout(endTimer)
      endTimer = setTimeout(() => emit('end'), 250)
    }
  }
  const minAlt = () => Math.max(0.00012, controls.minDistance / R - 1 - 0.0015)
  const altNow = () => camera.position.length() / R - 1
  let fly = null
  let wheelGoal = null
  let spinV = null
  const pointers = new Map()
  let down = null
  let lastDrag = { x: 0, y: 0, t: 0 }
  let pinch = null
  const el = renderer.domElement
  const dragRay = new THREE.Raycaster()
  const ground = new THREE.Sphere(new THREE.Vector3(), R)
  const groundAt = (cx, cy, out) => {
    const r = el.getBoundingClientRect()
    dragRay.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), camera)
    return Boolean(dragRay.ray.intersectSphere(ground, out))
  }
  const stopAuto = () => {
    fly = null
    spinV = null
    controls.autoRotate = false
  }
  const UP = new THREE.Vector3(0, 1, 0)

  function rotateBy(dx, dy) {
    const r = el.getBoundingClientRect()
    const alt = altNow()
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)
    const discPx = (Math.tan(Math.asin(Math.min(0.999, R / camera.position.length()))) / tanHalf) * (r.height / 2)
    const k = Math.max((alt * 2 * tanHalf) / r.height, Math.PI / (2 * discPx))
    const yaw = -dx * k
    const right = new THREE.Vector3().crossVectors(UP, camera.position).normalize()
    camera.position.applyAxisAngle(UP, yaw)
    const pitched = camera.position.clone().applyAxisAngle(right, -dy * k)
    if (Math.abs(pitched.clone().normalize().dot(UP)) < 0.985) camera.position.copy(pitched)
    camera.lookAt(0, 0, 0)
    return yaw
  }

  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture?.(e.pointerId)
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()]
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), alt: altNow() }
      down = null
      return
    }
    down = { x: e.clientX, y: e.clientY, moved: false }
    lastDrag = { x: e.clientX, y: e.clientY, t: performance.now() }
    spinV = null
    wheelGoal = null
    fly = null
  })
  el.addEventListener('pointermove', (e) => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      const alt = THREE.MathUtils.clamp(pinch.alt * (pinch.d / Math.max(d, 1)), minAlt(), controls.maxDistance / R - 1)
      camera.position.setLength(R * (1 + alt))
      stopAuto()
      changed(true)
      return
    }
    if (!down) return hoverAt(e)
    if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) return
    if (!down.moved) {
      down.moved = true
      stopAuto()
      emit('start')
    }
    const yaw = rotateBy(e.clientX - lastDrag.x, e.clientY - lastDrag.y)
    const now = performance.now()
    const dtm = Math.max(1, now - lastDrag.t) / 1000
    spinV = yaw ? { angle: yaw / dtm } : null
    lastDrag = { x: e.clientX, y: e.clientY, t: now }
    changed(true)
  })
  const release = (e) => {
    pointers.delete(e.pointerId)
    if (pinch) {
      if (pointers.size < 2) pinch = null
      return
    }
    const was = down
    down = null
    if (spinV && performance.now() - lastDrag.t > 80) spinV = null
    if (spinV) spinV.angle = THREE.MathUtils.clamp(spinV.angle, -2.5, 2.5)
    if (was && !was.moved && e.type === 'pointerup' && e.button === 0) clickAt(e)
  }
  el.addEventListener('pointerup', release)
  el.addEventListener('pointercancel', release)
  el.addEventListener('pointerleave', () => {
    hoverPoly && setHover(null)
    tip.style.display = 'none'
  })
  el.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      stopAuto()
      const fromDir = wheelGoal ? wheelGoal.dir.clone() : camera.position.clone().normalize()
      const fromAlt = wheelGoal ? wheelGoal.alt : altNow()
      const step = Math.exp(THREE.MathUtils.clamp(e.deltaY, -240, 240) * 0.0022 * (controls.zoomSpeed || 1))
      const alt1 = THREE.MathUtils.clamp(fromAlt * step, minAlt(), controls.maxDistance / R - 1)
      const dir = fromDir.clone()
      const p = new THREE.Vector3()
      // Aproxima indo para onde o cursor está (o ponto sob ele fica no lugar).
      if (groundAt(e.clientX, e.clientY, p)) {
        const target = p.normalize()
        const ang = fromDir.angleTo(target)
        const f = 1 - alt1 / fromAlt
        if (ang > 1e-6 && Number.isFinite(f)) dir.applyAxisAngle(fromDir.clone().cross(target).normalize(), ang * THREE.MathUtils.clamp(f, -1, 0.95))
      }
      wheelGoal = { dir: dir.normalize(), alt: alt1 }
    },
    { passive: false }
  )
  el.addEventListener('dragstart', (e) => e.preventDefault())
  el.addEventListener('dblclick', (e) => {
    const p = new THREE.Vector3()
    if (!groundAt(e.clientX, e.clientY, p)) return
    stopAuto()
    const { lat, lng } = latLngOf(p)
    pointOfView({ lat, lng, altitude: Math.max(minAlt(), altNow() * 0.45) }, 700)
  })

  // ---------- Mira: país e linhas sob o mouse ----------
  let hoverPath = null
  let hoverPending = null
  let hoverAt0 = 0
  function setHover(f) {
    if (f === hoverPoly) return
    hoverPoly = f
    cfg.onPolygonHover?.(f, null)
    restylePolys()
  }
  function nearestPath(cx, cy, maxPx = 7) {
    const r = el.getBoundingClientRect()
    const x = cx - r.left
    const y = cy - r.top
    let best = null
    let bestD = maxPx * maxPx
    camDir.copy(camera.position).normalize()
    const horizon = R / camera.position.length()
    for (const it of pathIndex) {
      if (!it.p.key && !field('pathLabel', it.p, '')) continue
      for (let i = 0; i < it.pts.length; i++) {
        const q = it.pts[i]
        if (q.dot(camDir) / q.length() < horizon - 0.02) continue
        proj.copy(q).project(camera)
        const px = (proj.x * 0.5 + 0.5) * r.width
        const py = (-proj.y * 0.5 + 0.5) * r.height
        const d = (px - x) ** 2 + (py - y) ** 2
        if (d < bestD) {
          bestD = d
          best = it.p
        }
      }
    }
    return best
  }
  function hoverAt(e) {
    hoverPending = { x: e.clientX, y: e.clientY }
  }
  function doHover() {
    const h = hoverPending
    hoverPending = null
    if (!h) return
    const r = el.getBoundingClientRect()
    const p = new THREE.Vector3()
    hoverPath = pathIndex.length < 4000 ? nearestPath(h.x, h.y) : null
    const f = !hoverPath && groundAt(h.x, h.y, p) ? polygonAt(latLngOf(p).lat, latLngOf(p).lng) : null
    setHover(f)
    const label = hoverPath ? field('pathLabel', hoverPath, '') : f ? field('polygonLabel', f, '') : ''
    if (label) {
      tip.innerHTML = label
      tip.style.display = 'block'
      tip.style.left = `${h.x - r.left + 14}px`
      tip.style.top = `${h.y - r.top + 10}px`
    } else tip.style.display = 'none'
    el.style.cursor = hoverPath?.key ? 'pointer' : ''
  }
  function clickAt(e) {
    const path = nearestPath(e.clientX, e.clientY, 8)
    if (path?.key && cfg.onPathClick) return cfg.onPathClick(path, e)
    const p = new THREE.Vector3()
    if (!groundAt(e.clientX, e.clientY, p)) return
    const { lat, lng } = latLngOf(p)
    const f = polygonAt(lat, lng)
    if (f && cfg.onPolygonClick) cfg.onPolygonClick(f, e, { lat, lng })
    else cfg.onGlobeClick?.({ lat, lng }, e)
  }

  // ---------- Voo da câmera ----------
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
  function pointOfView(pov, ms = 0) {
    if (!pov) {
      const { lat, lng } = latLngOf(camera.position)
      return { lat, lng, altitude: altNow() }
    }
    const cur = latLngOf(camera.position)
    const to = { lat: pov.lat ?? cur.lat, lng: pov.lng ?? cur.lng, altitude: THREE.MathUtils.clamp(pov.altitude ?? altNow(), minAlt(), controls.maxDistance / R - 1) }
    const dirTo = toVec(to.lat, to.lng, 1).normalize()
    wheelGoal = null
    spinV = null
    if (!ms) {
      camera.position.copy(dirTo).multiplyScalar(R * (1 + to.altitude))
      camera.lookAt(0, 0, 0)
      fly = null
      changed(false)
      return api
    }
    fly = { from: camera.position.clone().normalize(), to: dirTo, a0: altNow(), a1: to.altitude, t0: performance.now(), ms }
    return api
  }

  // ---------- Quadro a quadro ----------
  let ready = false
  let introT = 0
  let last = performance.now()
  let sunAt = 0
  let running = true
  function frame(now) {
    if (!running) return
    requestAnimationFrame(frame)
    if (document.hidden) return
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    uTime.value += dt
    // Abertura: a Terra acende de dentro para fora (como a varredura do horizonte).
    if (introT < 1) {
      introT = Math.min(1, introT + dt / 2.2)
      const k = ease(introT)
      oceanMat.uniforms.uReveal.value = k * 1.05
      landMat.uniforms.uReveal.value = k * 1.05
      atmMat.uniforms.uPower.value = k
    }
    if (now - sunAt > 60_000) {
      sunAt = now
      sun.copy(sunDir())
    }
    let moved = false
    if (fly) {
      const t = Math.min(1, (now - fly.t0) / fly.ms)
      const k = ease(t)
      const dir = fly.from.clone()
      const ang = fly.from.angleTo(fly.to)
      if (ang > 1e-6) dir.applyAxisAngle(fly.from.clone().cross(fly.to).normalize(), ang * k)
      // Altura em escala log (subir e descer na mesma velocidade de longe e de perto), com um
      // "pulo" no meio do voo quando é longe.
      const hop = Math.sin(Math.PI * k) * Math.min(1.2, ang * 0.6) * (fly.a0 + fly.a1 > 1 ? 0.6 : 0.25)
      const alt = Math.exp(Math.log(fly.a0) + (Math.log(fly.a1) - Math.log(fly.a0)) * k) + hop * Math.max(fly.a0, fly.a1)
      camera.position.copy(dir.normalize()).multiplyScalar(R * (1 + alt))
      camera.lookAt(0, 0, 0)
      moved = true
      if (t >= 1) {
        fly = null
        emit('end')
      }
    } else if (wheelGoal) {
      const cur = camera.position.clone().normalize()
      const k = 1 - Math.exp(-dt * 12)
      const ang = cur.angleTo(wheelGoal.dir)
      if (ang > 1e-7) cur.applyAxisAngle(cur.clone().cross(wheelGoal.dir).normalize(), ang * k)
      const a = Math.exp(Math.log(altNow()) + (Math.log(wheelGoal.alt) - Math.log(altNow())) * k)
      camera.position.copy(cur).multiplyScalar(R * (1 + a))
      camera.lookAt(0, 0, 0)
      moved = true
      if (ang < 1e-6 && Math.abs(Math.log(a / wheelGoal.alt)) < 0.002) {
        wheelGoal = null
        emit('end')
      }
    } else if (spinV && !down) {
      camera.position.applyAxisAngle(UP, spinV.angle * dt)
      camera.lookAt(0, 0, 0)
      spinV.angle *= Math.exp(-dt * 3)
      moved = true
      if (Math.abs(spinV.angle) < 0.01) {
        spinV = null
        emit('end')
      }
    } else if (controls.autoRotate && !down && !pinch) {
      camera.position.applyAxisAngle(UP, ((2 * Math.PI) / 60) * controls.autoRotateSpeed * dt)
      camera.lookAt(0, 0, 0)
      moved = true
    }
    if (moved) changed(false)
    const alt = altNow()
    // De perto, a linha de 50 m da costa e o brilho das fronteiras somem (a do mapa em blocos manda).
    borderGlow.opacity = 0.08 * THREE.MathUtils.clamp((alt - 0.25) / 0.35, 0, 1)
    coastMat.opacity = 0.36 * (tilesLayer.on ? 0.6 : 1)
    landMat.uniforms.uOn.value = tilesLayer.on ? THREE.MathUtils.clamp((alt - 1.2) / 0.6, 0, 1) : 1
    if (cloudMesh) cloudMesh.material.opacity = 0.55 * THREE.MathUtils.clamp((alt - 0.05) / 0.25, 0, 1)
    tilesLayer.update(alt)
    if (hoverPending && !down && now - hoverAt0 > 120) {
      hoverAt0 = now
      doHover()
    }
    placeHtml(false)
    composer.render()
    if (!ready) {
      ready = true
    }
  }
  requestAnimationFrame(frame)

  function size(w, h) {
    viewW = w
    viewH = h
    renderer.setSize(w, h)
    composer.setSize(w, h)
    // O brilho em meia resolução (fica igual e custa um quarto).
    bloom.setSize(Math.round((w * PIXEL_RATIO) / 2), Math.round((h * PIXEL_RATIO) / 2))
    camera.aspect = w / Math.max(h, 1)
    camera.updateProjectionMatrix()
    const px = PIXEL_RATIO
    const scale = (h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2))) * px
    landMat.uniforms.uScale.value = h * 0.62 * px
    ptsMat.uniforms.uScale.value = scale
    ptsMat.uniforms.uMax.value = 18 * px
  }
  new ResizeObserver(() => host.clientWidth > 0 && host.clientHeight > 0 && size(host.clientWidth, host.clientHeight)).observe(host)
  size(host.clientWidth || 800, host.clientHeight || 600)

  // ---------- A "língua" do globe.gl ----------
  const methods = {
    isHolo: true,
    controls: () => controls,
    pointOfView,
    width: (w) => (w === undefined ? viewW : (w > 0 && size(w, viewH), api)),
    height: (h) => (h === undefined ? viewH : (h > 0 && size(viewW, h), api)),
    pointsData: (list) => (list ? (setPoints(list), api) : []),
    pathsData: (list) => (list ? (setPaths(list), api) : []),
    polygonsData: (list) => {
      if (!list) return polygons
      polygons = list
      if (hoverPoly && !list.includes(hoverPoly)) hoverPoly = null
      restylePolys()
      return api
    },
    ringsData: (list) => (list ? (setRings(list), api) : []),
    htmlElementsData: (list) => (list ? (setHtml(list), api) : htmlList),
    globeTileEngineUrl: (fn) => {
      if (fn === undefined) return null
      tilesLayer.setUrl(fn, cfg.globeTileEngineMaxZoom)
      return api
    },
    globeTileEngineMaxZoom: (m) => {
      cfg.globeTileEngineMaxZoom = m
      tilesLayer.setMax(m)
      return api
    },
    /** Nuvens: textura branca com transparência (canvas) numa casca logo acima do chão. */
    cloudsLayer: (canvas) => {
      if (cloudMesh) {
        scene.remove(cloudMesh)
        cloudMesh.material.map?.dispose()
        cloudMesh.material.dispose()
        cloudMesh = null
      }
      if (canvas) {
        const tex = new THREE.CanvasTexture(canvas)
        tex.colorSpace = THREE.SRGBColorSpace
        cloudMesh = new THREE.Mesh(
          new THREE.SphereGeometry(R * 1.006, 96, 64),
          new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(0.75, 0.9, 1), transparent: true, opacity: 0.55, depthWrite: false })
        )
        cloudMesh.renderOrder = 2
        scene.add(cloudMesh)
      }
      return api
    },
    /** Dia e noite ligado: noite mais escura e a linha do amanhecer acesa. */
    nightLayer: (on) => {
      landMat.uniforms.uNight.value = on ? 0.2 : 0.55
      oceanMat.uniforms.uNightLine.value = on ? 1 : 0
      return api
    },
    /** Ponto da Terra sob a tela (para quem precisar). */
    toGlobeCoords: (x, y) => {
      const r = el.getBoundingClientRect()
      const p = new THREE.Vector3()
      return groundAt(x + r.left, y + r.top, p) ? latLngOf(p) : null
    },
    pauseAnimation: () => {
      running = false
      return api
    },
    resumeAnimation: () => {
      if (!running) {
        running = true
        last = performance.now()
        requestAnimationFrame(frame)
      }
      return api
    }
  }
  // Re-desenha quando muda o estilo (o globe.js passa as mesmas funções para redesenhar).
  const redrawOn = { polygonCapColor: restylePolys, polygonStrokeColor: restylePolys, polygonAltitude: restylePolys }
  const api = new Proxy(methods, {
    get(target, name) {
      if (name in target) return target[name]
      // "then": sem isso, o await acharia que o planeta é uma promessa e ficaria esperando para sempre.
      if (typeof name !== 'string' || name === 'then' || name === 'toJSON') return undefined
      // Qualquer outro ajuste do globe.gl: guarda e devolve (encadeável); sem argumento, lê.
      return (...args) => {
        if (!args.length) return cfg[name]
        cfg[name] = args[0]
        redrawOn[name]?.()
        return api
      }
    }
  })
  window.__planeta = { scene, camera, atmMat, oceanMat, landMat, tilesLayer }
  return api
}
