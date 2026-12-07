// Ferramentas de produção e arquivos: samples, renomear em lote e resumo de vídeo.

import { dirname, join } from 'node:path'
import { describeSample, loadIndex, organizeCopy, organizePlan, scanSamples, searchSamples, summarize } from '../samples.ts'
import { applyPlan, planRename, previewText, undoLast, type Mode } from '../rename.ts'
import { summarizeVideo } from '../videoSummary.ts'
import { isWindows, run } from '../os.ts'
import { choice, text, tool } from './tool.ts'

const samplesDir = (given: string) => given.trim() || process.env.KAIROS_SAMPLES?.trim() || loadIndex()?.root || ''

export const samples = tool(
  'samples',
  'Biblioteca de samples e drumkits do usuário: escanear uma pasta (separa por tipo — kick, snare, 808, hi-hat, loop… — e acha BPM e tom pelo nome ou ouvindo o .wav), buscar ("808 em F", "loop 90 bpm em Lá menor", "snare dark"), mostrar um sample no Explorer, ou organizar copiando tudo para uma pasta nova separada por tipo/BPM/tom (não move nem apaga nada).',
  {
    acao: choice('O que fazer', ['escanear', 'resumo', 'buscar', 'mostrar', 'organizar']),
    pasta: text('escanear: a pasta dos samples (vazio = KAIROS_SAMPLES do .env ou a última). organizar: a pasta de DESTINO.'),
    busca: text('buscar: o que procurar. mostrar: o caminho do sample (como veio na busca).')
  },
  ['acao'],
  async ({ acao, pasta, busca }) => {
    try {
      if (acao === 'escanear') {
        const dir = samplesDir(String(pasta ?? ''))
        if (!dir) return 'Qual pasta escanear? (Dica: ponha a pasta dos samples em KAIROS_SAMPLES no .env.)'
        const index = await scanSamples(dir)
        return summarize(index)
      }
      const index = loadIndex()
      if (!index) return 'Ainda não escaneei seus samples. Diga a pasta (ex.: "escaneia meus samples em D:\\Samples").'
      if (acao === 'resumo') return summarize(index)
      if (acao === 'buscar') {
        const r = searchSamples(String(busca ?? ''))
        if (!r || !r.total) return `Nenhum sample bate com "${busca}".`
        return `${r.total} encontrados (mostrando ${r.hits.length}), na pasta ${r.root}:\n${r.hits.map((s) => `- ${describeSample(s)}`).join('\n')}`
      }
      if (acao === 'mostrar') {
        const rel = String(busca ?? '').trim()
        const hit = index.files.find((f) => f.path === rel) ?? index.files.find((f) => f.path.toLowerCase().includes(rel.toLowerCase()))
        if (!hit) return `Não achei "${rel}" no índice.`
        const full = join(index.root, hit.path)
        if (isWindows) await run('explorer.exe', [`/select,${full}`])
        return `Abri a pasta ${dirname(full)} com o arquivo selecionado.`
      }
      if (acao === 'organizar') {
        const dest = String(pasta ?? '').trim()
        if (!dest) return 'Para qual pasta copiar os samples organizados?'
        const r = await organizeCopy(dest)
        return `Copiei ${r.copied} samples para ${dest}, separados por tipo (e loops por BPM, melódicos por tom).${r.skipped ? ` ${r.skipped} ficaram de fora (já existiam ou deram erro).` : ''} Os originais continuam onde estavam.`
      }
      return `Ação desconhecida: ${acao}`
    } catch (e) {
      return `Não deu: ${(e as Error).message}`
    }
  },
  ({ acao, pasta }) => {
    if (acao !== 'organizar') return null
    try {
      const p = organizePlan(String(pasta ?? ''))
      return { title: `Copiar ${p.count} samples organizados para "${pasta}"`, detail: `${(p.bytes / 1e9).toFixed(2).replace('.', ',')} GB. Os originais em ${p.root} não são mexidos.` }
    } catch {
      return { title: `Copiar os samples organizados para "${pasta}"` }
    }
  }
)

const MODES: Mode[] = ['limpar', 'samples', 'numerar', 'data', 'substituir', 'prefixo', 'minusculas']

export const renomearArquivos = tool(
  'renomear_arquivos',
  'Renomeia em lote os arquivos de UMA pasta (não entra em subpastas). Modos: limpar (tira "(1)", "- Cópia", _ e espaços repetidos), samples (Tipo - nome - BPM - tom, ouvindo o áudio), numerar (01 - …), data (AAAA-MM-DD - … pela data do arquivo), substituir (troca um texto por outro), prefixo, minusculas. Sempre faça "previa" primeiro e mostre ao usuário; "aplicar" pede confirmação. "desfazer" volta a última leva.',
  {
    acao: choice('previa, aplicar ou desfazer', ['previa', 'aplicar', 'desfazer']),
    pasta: text('A pasta'),
    modo: choice('Como renomear', MODES),
    de: text('substituir: o texto que sai'),
    para: text('substituir: o texto que entra (pode ser vazio). prefixo: o texto do prefixo.')
  },
  ['acao'],
  async ({ acao, pasta, modo, de, para }) => {
    try {
      if (acao === 'desfazer') return await undoLast()
      const plan = await planRename(String(pasta ?? ''), (modo as Mode) || 'limpar', { de: de ? String(de) : undefined, para: String(para ?? ''), texto: String(para ?? '') })
      if (acao === 'previa') return `Prévia (nada mudou ainda):\n${previewText(plan)}\nPara aplicar, confirme com o usuário e chame de novo com acao "aplicar".`
      if (!plan.items.length) return previewText(plan)
      const r = await applyPlan(plan)
      return `Renomeei ${r.done} arquivos em ${plan.dir}.${r.failed.length ? ` ${r.failed.length} não deu (em uso?): ${r.failed.slice(0, 5).join(', ')}.` : ''} Se não gostar, peça "desfaz a renomeação".`
    } catch (e) {
      return `Não deu: ${(e as Error).message}`
    }
  },
  ({ acao, pasta, modo }) => (acao === 'aplicar' ? { title: `Renomear os arquivos de "${pasta}" (modo ${modo || 'limpar'})`, detail: 'Dá para desfazer depois: "desfaz a renomeação".' } : null)
)

export const resumirVideo = tool(
  'resumir_video',
  'Resume um vídeo do YouTube pelo link (aulas, tutoriais de produção musical, podcasts, reviews): do que trata, pontos principais com o minuto de cada um e para quem vale ver.',
  { link: text('O link ou o código do vídeo'), foco: text('Opcional: o que o usuário quer saber do vídeo') },
  ['link'],
  async ({ link, foco }) => {
    try {
      return await summarizeVideo(String(link ?? ''), String(foco ?? ''))
    } catch (e) {
      return `Não consegui resumir: ${(e as Error).message}`
    }
  }
)
