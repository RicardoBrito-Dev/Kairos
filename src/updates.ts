// Atualizações do Kairos (trazido do horizonte): o Kairos roda da pasta do repositório (git), então
// confere no GitHub, a cada 30 min, se o main de lá andou. Se andou, avisa (notificação do Windows
// e a faixa no topo da janela, com o que mudou) e, com um clique, atualiza sozinho: git pull,
// npm install se as dependências mudaram, e reabre o Kairos (a janela recarrega sozinha).
// O repositório é privado: a conferência usa o login do git deste PC (o mesmo do git pull).

import { execFile, spawn } from 'node:child_process'
import { existsSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dataDir } from './memory.ts'
import { windowsToast } from './reminders.ts'
import { emitUi } from './ui.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

export interface UpdateInfo {
  available: boolean
  count: number
  items: { sha: string; subject: string }[]
  state: 'idle' | 'updating' | 'error'
  step?: string
  error?: string
  head?: string
  /** Novidades desde a última vez que este Kairos abriu (depois de atualizar). */
  news?: string[]
}

function run(cmd: string, args: string[], timeout = 120_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      // Sem perguntar senha (não há terminal): sem login, a conferência só não acontece.
      { cwd: ROOT, timeout, windowsHide: true, maxBuffer: 20 * 2 ** 20, shell: cmd === 'npm', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim().split('\n').slice(-3).join(' '))) : resolve(stdout.trim()))
    )
  })
}
const git = (...args: string[]) => run('git', args)
/** Teste: KAIROS_UPDATE_TEST_BASE=HEAD~2 finge que esta cópia está atrás (mostra o aviso; não atualiza). */
const base = () => process.env.KAIROS_UPDATE_TEST_BASE || 'HEAD'

let info: UpdateInfo = { available: false, count: 0, items: [], state: 'idle' }
let notified = ''

const send = () => emitUi({ tab: '', update: info })
export const updateInfo = (): UpdateInfo => info

const branch = async () => (await git('rev-parse', '--abbrev-ref', 'HEAD').catch(() => 'main')) || 'main'

/** Confere se o GitHub tem commits que esta cópia não tem. */
export async function checkUpdates(): Promise<UpdateInfo> {
  if (info.state === 'updating' || !existsSync(join(ROOT, '.git'))) return info
  try {
    const b = await branch()
    await run('git', ['fetch', '--quiet', 'origin', b], 90_000)
    const count = Number(await git('rev-list', '--count', `${base()}..origin/${b}`))
    if (!count) {
      if (info.available) {
        info = { ...info, available: false, count: 0, items: [] }
        send()
      }
      return info
    }
    const head = await git('rev-parse', `origin/${b}`)
    const log = await git('log', '--format=%h%x09%s', '-n', '8', `${base()}..origin/${b}`)
    const items = log
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [sha, ...msg] = l.split('\t')
        return { sha, subject: msg.join('\t') }
      })
    info = { ...info, available: true, count, items, head, state: info.state === 'error' ? 'error' : 'idle' }
    send()
    if (notified !== head) {
      notified = head
      const first = items[0]?.subject ?? 'Versão nova'
      windowsToast('Atualização do Kairos', `${first.slice(0, 160)}${count > 1 ? ` (e mais ${count - 1})` : ''}. Abra o Kairos e clique em Atualizar.`)
    }
  } catch {
    /* sem internet, sem git ou sem acesso: tenta na próxima */
  }
  return info
}

/** Reabre o Kairos: um processo novo (o mesmo comando) espera a porta liberar; este fecha. */
function relaunch(): void {
  let log: number | 'ignore' = 'ignore'
  try {
    log = openSync(join(dataDir(), 'kairos-atualizado.log'), 'w')
  } catch {
    /* sem log: segue */
  }
  const child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
    cwd: ROOT,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', log, log],
    // A janela que já está aberta recarrega sozinha: não precisa abrir outra.
    env: { ...process.env, KAIROS_RESTART: '1', KAIROS_NO_WINDOW: '1' }
  })
  child.unref()
  setTimeout(() => process.exit(0), 300)
}

/** Baixa a versão nova e reabre. */
export async function applyUpdate(): Promise<UpdateInfo> {
  if (info.state === 'updating') return info
  const step = (s: string) => {
    info = { ...info, state: 'updating', step: s, error: undefined }
    send()
  }
  try {
    if (process.env.KAIROS_UPDATE_TEST_BASE) throw new Error('modo de teste do aviso: nada foi atualizado')
    step('Conferindo a pasta do Kairos…')
    // Arquivo do repositório mexido nesta cópia: o pull poderia brigar com ele.
    const dirty = (await git('status', '--porcelain', '--untracked-files=no')).split('\n').filter(Boolean)
    if (dirty.length) throw new Error(`há ${dirty.length} arquivo(s) alterado(s) nesta pasta (${dirty.slice(0, 3).map((l) => l.slice(3)).join(', ')}). Atualize pelo terminal com git pull.`)
    const before = await git('rev-parse', 'HEAD')
    step('Baixando a versão nova…')
    await run('git', ['pull', '--ff-only', 'origin', await branch()], 180_000)
    const changed = await git('diff', '--name-only', before, 'HEAD')
    if (/^package(-lock)?\.json$/m.test(changed)) {
      step('Instalando as dependências novas…')
      await run('npm', ['install', '--no-audit', '--no-fund'], 15 * 60_000).catch(() => '')
    }
    step('Reabrindo o Kairos…')
    setTimeout(relaunch, 500)
  } catch (e) {
    info = { ...info, state: 'error', step: undefined, error: (e as Error).message }
    send()
  }
  return info
}

/** O que mudou desde a última vez que este Kairos abriu (git pull à mão ou pelo botão). */
async function whatsNew(): Promise<string[]> {
  const head = await git('rev-parse', 'HEAD')
  const file = join(dataDir(), 'versao-vista.json')
  let prev = ''
  try {
    prev = JSON.parse(readFileSync(file, 'utf-8')).head ?? ''
  } catch {
    /* primeira vez: só guarda */
  }
  writeFileSync(file, JSON.stringify({ head, at: Date.now() }))
  if (!prev || prev === head) return []
  if (!(await git('merge-base', '--is-ancestor', prev, head).then(() => true, () => false))) return []
  return (await git('log', '--format=%s', '-n', '12', `${prev}..${head}`)).split('\n').filter(Boolean)
}

export function startUpdates(): void {
  if (!existsSync(join(ROOT, '.git'))) return
  whatsNew()
    .then((news) => {
      if (!news.length) return
      info = { ...info, news }
      // Espera a janela conectar.
      setTimeout(send, 4000)
    })
    .catch(() => {})
  setTimeout(() => void checkUpdates(), 60_000)
  setInterval(() => void checkUpdates(), 30 * 60_000)
}
