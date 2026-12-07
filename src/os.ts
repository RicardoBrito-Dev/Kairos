// Ajudantes para rodar programas do sistema. Sempre com execFile (sem shell):
// assim um texto vindo da IA nunca vira um comando escondido.

import { execFile } from 'node:child_process'

export const isWindows = process.platform === 'win32'

/** Roda um programa e devolve a saída (stdout + stderr). */
export function run(file: string, args: string[], timeoutMs = 60_000): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, maxBuffer: 5 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      resolve({ ok: !error, output: `${stdout}${stderr}`.trim() || (error ? error.message : '') })
    })
  })
}

/** Roda um script do PowerShell com saída em UTF-8 (senão os acentos chegam quebrados). */
export function powershell(script: string, timeoutMs = 60_000): Promise<{ ok: boolean; output: string }> {
  const utf8 = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; '
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', utf8 + script], timeoutMs)
}

/** Abre um endereço no navegador padrão. */
export async function openUrl(url: string): Promise<void> {
  // No Termux (Android), o Node se identifica como 'android'.
  const termux = (process.platform as string) === 'android' || process.env.PREFIX?.includes('com.termux')
  if (isWindows) await run('explorer.exe', [url]) // explorer devolve código 1 mesmo quando abre
  else {
    const r = await run(process.platform === 'darwin' ? 'open' : termux ? 'termux-open-url' : 'xdg-open', [url])
    if (!r.ok) throw new Error(r.output)
  }
}
