// Abrir aplicativos do Windows pelo nome ("abre o Ableton").
//
// Pega a lista do menu Iniciar com o Get-StartApps (pega também apps da Microsoft Store)
// e abre pelo ID do app com explorer.exe shell:AppsFolder\<ID>.

import { isWindows, powershell, run } from '../os.ts'
import { normalize, text, tool } from './tool.ts'

interface App {
  name: string
  id: string
}

let cache: { at: number; apps: App[] } | null = null

async function installedApps(): Promise<App[]> {
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache.apps
  const { output } = await powershell('Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress')
  try {
    const raw = JSON.parse(output)
    const apps = (Array.isArray(raw) ? raw : [raw])
      .filter((a) => a?.Name && a?.AppID)
      .map((a) => ({ name: String(a.Name).trim(), id: String(a.AppID).trim() }))
    cache = { at: Date.now(), apps }
    return apps
  } catch {
    return []
  }
}

/** Atalhos que não servem para abrir (desinstalar, ajuda, leia-me). */
const JUNK = /uninstall|desinstal|readme|leia me|help|ajuda|documentation|manual/

/** Nomes do dia a dia → nome no menu Iniciar. */
const ALIASES: Record<string, string> = {
  vscode: 'visual studio code',
  'vs code': 'visual studio code',
  zap: 'whatsapp',
  ableton: 'ableton live'
}

export function findApp(apps: App[], query: string): App | null {
  let q = normalize(query)
  q = ALIASES[q] ?? q
  if (!q) return null
  const usable = apps.filter((a) => !JUNK.test(normalize(a.name)))
  const by = (test: (n: string) => boolean) =>
    usable.filter((a) => test(normalize(a.name))).sort((a, b) => a.name.length - b.name.length)[0]
  // Primeiro o nome exato, depois o que começa igual, depois o que contém.
  return by((n) => n === q) ?? by((n) => n.startsWith(q)) ?? by((n) => n.includes(q)) ?? by((n) => q.split(' ').every((w) => n.includes(w))) ?? null
}

/** Sugestões quando não acha: apps com alguma palavra parecida. */
function suggestions(apps: App[], query: string): string[] {
  const words = normalize(query).split(' ').filter((w) => w.length >= 3)
  return apps
    .filter((a) => words.some((w) => normalize(a.name).includes(w.slice(0, 4))))
    .map((a) => a.name)
    .slice(0, 5)
}

export const abrirAplicativo = tool(
  'abrir_aplicativo',
  'Abre um aplicativo instalado no PC pelo nome (ex.: Ableton, Chrome, Spotify, Discord, VS Code, Calculadora).',
  { nome: text('Nome do aplicativo') },
  ['nome'],
  async ({ nome }) => {
    if (!isWindows) return 'Abrir aplicativos só funciona no Windows por enquanto.'
    const apps = await installedApps()
    if (!apps.length) return 'Não consegui ler a lista de aplicativos do menu Iniciar.'
    const app = findApp(apps, String(nome))
    if (!app) {
      const similar = suggestions(apps, String(nome))
      return `Não encontrei "${nome}" no menu Iniciar.${similar.length ? ` Parecidos: ${similar.join(', ')}.` : ''}`
    }
    await run('explorer.exe', [`shell:AppsFolder\\${app.id}`])
    return `Abri o ${app.name}.`
  }
)
