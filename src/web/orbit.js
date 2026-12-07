// Contas do céu feitas na tela (sem biblioteca): posição dos satélites pela órbita e a linha
// entre o dia e a noite. É a mesma conta do servidor (src/space.ts).

;(() => {
  const MU = 398600.4418
  const RE = 6378.137
  const J2 = 1.08263e-3
  const rad = Math.PI / 180

  function siderealTime(when) {
    const d = when / 86_400_000 + 2440587.5 - 2451545
    return ((((280.46061837 + 360.98564736629 * d) % 360) + 360) % 360) * rad
  }

  /** s = [nome, NORAD, época, inclinação°, nodo°, excentricidade, perigeu°, anomalia°, voltas/dia] */
  function propagate(s, when = Date.now()) {
    const [, , epoch, incDeg, raanDeg, ecc, argpDeg, maDeg, revs] = s
    const n = (revs * 2 * Math.PI) / 86_400
    const a = Math.cbrt(MU / (n * n))
    const inc = incDeg * rad
    const p = a * (1 - ecc * ecc)
    const k = 1.5 * J2 * (RE / p) ** 2 * n
    const dt = (when - epoch) / 1000
    const sin2 = Math.sin(inc) ** 2
    const raan = raanDeg * rad - k * Math.cos(inc) * dt
    const argp = argpDeg * rad + k * (2 - 2.5 * sin2) * dt
    let M = maDeg * rad + (n + k * Math.sqrt(1 - ecc * ecc) * (1 - 1.5 * sin2)) * dt
    M = ((M % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
    let E = M
    for (let i = 0; i < 8; i++) E -= (E - ecc * Math.sin(E) - M) / (1 - ecc * Math.cos(E))
    const nu = 2 * Math.atan2(Math.sqrt(1 + ecc) * Math.sin(E / 2), Math.sqrt(1 - ecc) * Math.cos(E / 2))
    const r = a * (1 - ecc * Math.cos(E))
    const u = argp + nu
    const x = r * (Math.cos(raan) * Math.cos(u) - Math.sin(raan) * Math.sin(u) * Math.cos(inc))
    const y = r * (Math.sin(raan) * Math.cos(u) + Math.cos(raan) * Math.sin(u) * Math.cos(inc))
    const z = r * Math.sin(u) * Math.sin(inc)
    const g = siderealTime(when)
    const xe = x * Math.cos(g) + y * Math.sin(g)
    const ye = -x * Math.sin(g) + y * Math.cos(g)
    return {
      lat: Math.atan2(z, Math.hypot(xe, ye)) / rad,
      lng: ((Math.atan2(ye, xe) / rad + 540) % 360) - 180,
      altKm: r - RE,
      speedKmh: Math.round(Math.sqrt(MU * (2 / r - 1 / a)) * 3600),
      ecef: [xe, ye, z]
    }
  }

  function elevation(pos, lat, lng) {
    const la = lat * rad
    const lo = lng * rad
    const up = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]
    const d = [pos.ecef[0] - RE * up[0], pos.ecef[1] - RE * up[1], pos.ecef[2] - RE * up[2]]
    return Math.asin((d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / Math.hypot(...d)) / rad
  }

  function nextPass(s, lat, lng, hours = 24, minElev = 10) {
    let start = 0
    let peak = 0
    let maxElev = 0
    const t0 = Date.now()
    for (let t = t0; t < t0 + hours * 3_600_000; t += 20_000) {
      const e = elevation(propagate(s, t), lat, lng)
      if (e >= minElev) {
        start ||= t
        if (e > maxElev) {
          maxElev = e
          peak = t
        }
      } else if (start) break
    }
    return start ? { start, peak, maxElev: Math.round(maxElev) } : null
  }

  /** Uma volta inteira, a partir de agora. */
  function orbitPath(s, points = 90) {
    const period = (1440 / s[8]) * 60_000
    const now = Date.now()
    return Array.from({ length: points + 1 }, (_, i) => {
      const p = propagate(s, now + (i * period) / points)
      return { lat: p.lat, lng: p.lng, alt: p.altKm / RE }
    })
  }

  /** Ponto onde o Sol está a pino agora. */
  function subsolar(when = Date.now()) {
    const d = when / 86_400_000 + 2440587.5 - 2451545
    const g = (357.529 + 0.98560028 * d) * rad
    const q = 280.459 + 0.98564736 * d
    const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad
    const e = (23.439 - 0.00000036 * d) * rad
    const decl = Math.asin(Math.sin(e) * Math.sin(L))
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L))
    const gmst = siderealTime(when)
    const lng = (((ra - gmst) / rad + 540) % 360) - 180
    return { lat: decl / rad, lng }
  }

  /**
   * O lado da noite como um polígono (lat/lng): a linha do terminador de -180 a 180 e,
   * fechando, o polo que está no escuro.
   */
  function nightPolygon(when = Date.now()) {
    const sun = subsolar(when)
    const decl = (Math.abs(sun.lat) < 0.05 ? 0.05 : sun.lat) * rad
    const line = []
    for (let lng = -180; lng <= 180; lng += 3) {
      const h = (lng - sun.lng) * rad
      line.push([lng, Math.atan(-Math.cos(h) / Math.tan(decl)) / rad])
    }
    const pole = decl > 0 ? -90 : 90
    let ring = [...line, [180, pole], [-180, pole], line[0]]
    // O globo entende o sentido do contorno: horário = "a área de dentro"; anti-horário pinta
    // o resto do mundo (era isso que invertia dia e noite). Garante sempre o sentido horário.
    let area = 0
    for (let i = 0; i < ring.length - 1; i++) area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
    if (area > 0) ring = ring.reverse()
    return { sun, ring }
  }

  window.KairosOrbit = { propagate, elevation, nextPass, orbitPath, subsolar, nightPolygon }
})()
