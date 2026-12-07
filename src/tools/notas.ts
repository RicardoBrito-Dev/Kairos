// Notas em arquivos Markdown (.md), uma por assunto.
// Ficam em Documentos\Kairos\Notas (ou na pasta de KAIROS_NOTES_DIR no .env).

import { mkdir, readdir, readFile, stat, writeFile, appendFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { normalize, text, tool } from './tool.ts'

export const notesDir = (): string => process.env.KAIROS_NOTES_DIR?.trim() || join(homedir(), 'Documents', 'Kairos', 'Notas')

/** Título → nome de arquivo seguro: "Ideias de beat!" → "ideias-de-beat.md". */
const fileName = (title: string): string => (normalize(title).replace(/ /g, '-').slice(0, 60) || 'nota') + '.md'

export const anotar = tool(
  'anotar',
  'Salva uma anotação. Se já existir uma nota com esse título, acrescenta no fim dela.',
  {
    titulo: text('Assunto da nota, curto (ex.: "ideias de beat", "estampas xeque mate", "cortes da semana")'),
    texto: text('O que anotar')
  },
  ['titulo', 'texto'],
  async ({ titulo, texto }) => {
    const dir = notesDir()
    await mkdir(dir, { recursive: true })
    const path = join(dir, fileName(String(titulo)))
    const stamp = new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
    const entry = `- ${String(texto).trim()} _(${stamp})_\n`
    if (existsSync(path)) {
      await appendFile(path, entry, 'utf-8')
      return `Acrescentei na nota "${titulo}".`
    }
    await writeFile(path, `# ${String(titulo).trim()}\n\n${entry}`, 'utf-8')
    return `Criei a nota "${titulo}" em ${path}.`
  }
)

export const buscarNotas = tool(
  'buscar_notas',
  'Lê as anotações. Sem consulta, lista as notas mais recentes; com consulta, procura no título e no texto.',
  { consulta: text('Palavra ou assunto para procurar (opcional)') },
  [],
  async ({ consulta }) => {
    const dir = notesDir()
    if (!existsSync(dir)) return 'Ainda não há nenhuma nota.'
    const files = (await readdir(dir)).filter((f) => f.endsWith('.md'))
    const notes = await Promise.all(
      files.map(async (f) => ({ file: f, text: await readFile(join(dir, f), 'utf-8'), at: (await stat(join(dir, f))).mtimeMs }))
    )
    notes.sort((a, b) => b.at - a.at)
    const q = normalize(String(consulta ?? ''))
    const hits = q ? notes.filter((n) => q.split(' ').every((w) => normalize(n.file + ' ' + n.text).includes(w))) : notes
    if (!hits.length) return q ? `Nenhuma nota fala de "${consulta}".` : 'Ainda não há nenhuma nota.'
    // Manda o conteúdo (cortado) para a IA responder com base nele.
    return hits
      .slice(0, 5)
      .map((n) => n.text.trim().slice(0, 1500))
      .join('\n\n---\n\n')
  }
)
