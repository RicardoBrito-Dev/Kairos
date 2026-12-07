// Informações do PC para o card "Seu PC" e para a ferramenta status_do_pc.
//
//   Rápido (a cada 5 s):  processador e memória (Node), placa de vídeo NVIDIA (nvidia-smi)
//   Mais lento (30 s):    discos, apps que mais usam memória, bateria, rede, Windows (PowerShell)
//
// Tudo é opcional: o que não existir no PC (ex.: placa NVIDIA, bateria) simplesmente não aparece.

import { cpus, freemem, hostname, networkInterfaces, totalmem, uptime } from 'node:os'
import { isWindows, powershell, run } from './os.ts'

export interface Gpu {
  name: string
  usagePct: number
  vramUsedMb: number
  vramTotalMb: number
  tempC: number | null
}

export interface Disk {
  drive: string
  label: string
  totalGb: number
  freeGb: number
  usedPct: number
}

export interface App {
  name: string
  memoryMb: number
  count: number
}

export interface PcDetails {
  cpuPct: number
  cpuModel: string
  cores: number
  /** Temperatura do processador. "aproximada" = sensor térmico do Windows (costuma ser da placa-mãe). */
  cpuTemp: { c: number; source: 'sensor' | 'aproximada' } | null
  ramUsedGb: number
  ramTotalGb: number
  ramPct: number
  uptimeH: number
  hostname: string
  ip: string
  gpu: Gpu | null
  /** Nome da placa de vídeo quando não é NVIDIA (sem uso nem temperatura). */
  gpuName: string | null
  disks: Disk[]
  apps: App[]
  battery: { pct: number; charging: boolean } | null
  windows: string
  /** Velocidade da rede em KB/s (precisa de duas leituras; a primeira vem vazia). */
  net: { downKBs: number; upKBs: number } | null
}

// ---------------------------------------------------------------------------
// Processador (medido entre uma chamada e outra; o Windows não tem "loadavg")
// ---------------------------------------------------------------------------

function cpuTimes() {
  return cpus().reduce(
    (acc, c) => {
      const total = Object.values(c.times).reduce((a, b) => a + b, 0)
      return { idle: acc.idle + c.times.idle, total: acc.total + total }
    },
    { idle: 0, total: 0 }
  )
}

let lastCpu = cpuTimes()
async function cpuPct(): Promise<number> {
  let before = lastCpu
  let now = cpuTimes()
  // Se a última leitura é muito recente, espera um pouco para medir algo.
  if (now.total - before.total < 100) {
    before = now
    await new Promise((r) => setTimeout(r, 300))
    now = cpuTimes()
  }
  lastCpu = now
  return Math.round((1 - (now.idle - before.idle) / Math.max(1, now.total - before.total)) * 100)
}

function localIp(): string {
  for (const list of Object.values(networkInterfaces()))
    for (const net of list ?? []) if (net.family === 'IPv4' && !net.internal) return net.address
  return ''
}

// ---------------------------------------------------------------------------
// Placa de vídeo NVIDIA
// ---------------------------------------------------------------------------

let noNvidia = false
async function nvidia(): Promise<Gpu | null> {
  if (noNvidia) return null
  const r = await run('nvidia-smi', ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu', '--format=csv,noheader,nounits'], 5000)
  if (!r.ok) {
    noNvidia = true // não tem NVIDIA (ou o driver não instalou o nvidia-smi): não tenta de novo
    return null
  }
  const [name, usage, used, total, temp] = r.output.split('\n')[0].split(',').map((s) => s.trim())
  const num = (s: string) => (Number.isFinite(Number(s)) ? Number(s) : 0)
  return { name, usagePct: num(usage), vramUsedMb: num(used), vramTotalMb: num(total), tempC: Number.isFinite(Number(temp)) ? Number(temp) : null }
}

// ---------------------------------------------------------------------------
// O resto, pelo PowerShell (num script só, para ser rápido)
// ---------------------------------------------------------------------------

const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$os = Get-CimInstance Win32_OperatingSystem
$disks = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object { @{ d = $_.DeviceID; l = $_.VolumeName; t = [int64]$_.Size; f = [int64]$_.FreeSpace } })
$apps = @(Get-Process | Group-Object ProcessName | ForEach-Object { @{ n = $_.Name; m = [int64](($_.Group | Measure-Object WorkingSet64 -Sum).Sum); c = $_.Count } } | Sort-Object { $_.m } -Descending | Select-Object -First 6)
$bat = Get-CimInstance Win32_Battery | Select-Object -First 1
$net = Get-NetAdapterStatistics | Measure-Object ReceivedBytes, SentBytes -Sum
$gpu = (Get-CimInstance Win32_VideoController | Select-Object -First 1).Name
# Temperatura do processador: LibreHardwareMonitor > OpenHardwareMonitor > sensor térmico do Windows (aproximado)
$temp = $null; $tsrc = ''
foreach ($ns in @('root/LibreHardwareMonitor', 'root/OpenHardwareMonitor')) {
  if ($temp -ne $null) { break }
  $sensors = @(Get-CimInstance -Namespace $ns -ClassName Sensor -ErrorAction SilentlyContinue | Where-Object { $_.SensorType -eq 'Temperature' -and $_.Identifier -match 'cpu' })
  if ($sensors.Count) {
    $best = $sensors | Where-Object { $_.Name -match 'Package|Tctl|Tdie|Core Average|CPU Total' } | Select-Object -First 1
    if (-not $best) { $best = $sensors | Sort-Object Value -Descending | Select-Object -First 1 }
    $temp = [math]::Round([double]$best.Value, 1); $tsrc = if ($ns -match 'Libre') { 'lhm' } else { 'ohm' }
  }
}
if ($temp -eq $null) {
  $zone = Get-CimInstance Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction SilentlyContinue | Sort-Object HighPrecisionTemperature -Descending | Select-Object -First 1
  if ($zone -and $zone.HighPrecisionTemperature -gt 0) { $temp = [math]::Round($zone.HighPrecisionTemperature / 10 - 273.15, 1); $tsrc = 'acpi' }
}
@{
  os = "$($os.Caption) $($os.Version)"
  disks = $disks
  apps = $apps
  bat = if ($bat) { @{ p = [int]$bat.EstimatedChargeRemaining; s = [int]$bat.BatteryStatus } } else { $null }
  rx = [int64]($net | Where-Object Property -eq 'ReceivedBytes').Sum
  tx = [int64]($net | Where-Object Property -eq 'SentBytes').Sum
  gpu = $gpu
  temp = $temp
  tsrc = $tsrc
} | ConvertTo-Json -Compress -Depth 4
`

interface Slow {
  cpuTemp: PcDetails['cpuTemp']
  windows: string
  disks: Disk[]
  apps: App[]
  battery: PcDetails['battery']
  gpuName: string | null
  rx: number
  tx: number
  at: number
}

let slow: Slow | null = null
let slowLoading: Promise<Slow | null> | null = null
let prevNet: { rx: number; tx: number; at: number } | null = null
let netSpeed: PcDetails['net'] = null

const GB = 1024 ** 3

async function loadSlow(): Promise<Slow | null> {
  if (!isWindows) return null
  const r = await powershell(SCRIPT, 20_000)
  try {
    const d = JSON.parse(r.output.slice(r.output.indexOf('{')))
    const list = (x: unknown) => (Array.isArray(x) ? x : x ? [x] : [])
    const temp = Number(d.temp)
    const result: Slow = {
      // Abaixo de 5 °C ou acima de 120 °C é leitura errada do sensor: ignora.
      cpuTemp: d.temp != null && temp > 5 && temp < 120 ? { c: Math.round(temp), source: d.tsrc === 'acpi' ? 'aproximada' : 'sensor' } : null,
      windows: String(d.os ?? '').replace('Microsoft ', '').trim(),
      disks: list(d.disks)
        .filter((k: any) => k.t > 0)
        .map((k: any) => ({
          drive: String(k.d),
          label: String(k.l ?? ''),
          totalGb: Math.round(k.t / GB),
          freeGb: Math.round(k.f / GB),
          usedPct: Math.round((1 - k.f / k.t) * 100)
        })),
      apps: list(d.apps)
        .filter((a: any) => a.n && !/^(idle|system|memory compression|registry)$/i.test(a.n))
        .slice(0, 5)
        .map((a: any) => ({ name: String(a.n), memoryMb: Math.round(a.m / 1024 ** 2), count: Number(a.c) || 1 })),
      // BatteryStatus 2 = na tomada; 6–9 = carregando
      battery: d.bat ? { pct: d.bat.p, charging: [2, 6, 7, 8, 9].includes(d.bat.s) } : null,
      gpuName: d.gpu ? String(d.gpu) : null,
      rx: Number(d.rx) || 0,
      tx: Number(d.tx) || 0,
      at: Date.now()
    }
    // Velocidade da rede: diferença de bytes entre duas leituras.
    if (prevNet && result.rx >= prevNet.rx && result.at > prevNet.at) {
      const s = (result.at - prevNet.at) / 1000
      netSpeed = { downKBs: Math.round((result.rx - prevNet.rx) / 1024 / s), upKBs: Math.round((result.tx - prevNet.tx) / 1024 / s) }
    }
    if (result.rx) prevNet = { rx: result.rx, tx: result.tx, at: result.at }
    return result
  } catch {
    return null
  }
}

/** Dispara a leitura lenta em segundo plano quando ela está velha (o card não espera por ela). */
function refreshSlow(maxAgeMs: number): Promise<Slow | null> {
  if (slow && Date.now() - slow.at < maxAgeMs) return Promise.resolve(slow)
  slowLoading ??= loadSlow()
    .then((s) => (slow = s ?? slow))
    .finally(() => (slowLoading = null))
  return slowLoading
}

/** wait: espera a leitura lenta (ferramenta); sem wait, usa a última (card que atualiza a cada 5 s). */
export async function pcDetails(wait = false): Promise<PcDetails> {
  const slowPromise = refreshSlow(wait ? 15_000 : 10_000)
  if (wait || !slow) await Promise.race([slowPromise, new Promise((r) => setTimeout(r, wait ? 20_000 : 4_000))])
  const [cpu, gpu] = await Promise.all([cpuPct(), nvidia()])
  const used = totalmem() - freemem()
  return {
    cpuPct: cpu,
    cpuModel: cpus()[0]?.model.trim() ?? '',
    cores: cpus().length,
    cpuTemp: slow?.cpuTemp ?? null,
    ramUsedGb: Math.round((used / GB) * 10) / 10,
    ramTotalGb: Math.round((totalmem() / GB) * 10) / 10,
    ramPct: Math.round((used / totalmem()) * 100),
    uptimeH: Math.floor(uptime() / 3600),
    hostname: hostname(),
    ip: localIp(),
    gpu,
    gpuName: gpu ? gpu.name : slow?.gpuName ?? null,
    disks: slow?.disks ?? [],
    apps: slow?.apps ?? [],
    battery: slow?.battery ?? null,
    windows: slow?.windows ?? '',
    net: netSpeed
  }
}

/** Texto para a IA (ferramenta status_do_pc). */
export function pcAsText(p: PcDetails): string {
  const lines = [
    `Processador: ${p.cpuPct}% (${p.cpuModel}, ${p.cores} núcleos)${p.cpuTemp ? `, ${p.cpuTemp.source === 'aproximada' ? 'cerca de ' : ''}${p.cpuTemp.c} °C` : ''}.`,
    `Memória: ${p.ramUsedGb} de ${p.ramTotalGb} GB (${p.ramPct}%).`,
    p.gpu ? `Placa de vídeo: ${p.gpu.name}, ${p.gpu.usagePct}% de uso, ${p.gpu.vramUsedMb} de ${p.gpu.vramTotalMb} MB de VRAM${p.gpu.tempC != null ? `, ${p.gpu.tempC} °C` : ''}.` : p.gpuName ? `Placa de vídeo: ${p.gpuName}.` : '',
    p.disks.length ? `Discos: ${p.disks.map((d) => `${d.drive} ${d.freeGb} GB livres de ${d.totalGb} GB`).join('; ')}.` : '',
    p.apps.length ? `Apps que mais usam memória: ${p.apps.map((a) => `${a.name} ${a.memoryMb >= 1024 ? `${(a.memoryMb / 1024).toFixed(1)} GB` : `${a.memoryMb} MB`}`).join(', ')}.` : '',
    p.battery ? `Bateria: ${p.battery.pct}%${p.battery.charging ? ' (carregando)' : ''}.` : '',
    p.net ? `Rede agora: ↓ ${p.net.downKBs} KB/s, ↑ ${p.net.upKBs} KB/s.` : '',
    `${p.windows ? p.windows + ', ' : ''}ligado há ${p.uptimeH} h.`
  ]
  return lines.filter(Boolean).join('\n')
}
