// Lista de todas as ferramentas do Kairos.
// Para criar uma nova: escreva com tool(...) num arquivo desta pasta e coloque ela aqui.

import type { Tool } from './tool.ts'
import { dataEHora, previsaoDoTempo } from './tempo.ts'
import { abrirSite, pesquisarWeb } from './web.ts'
import { lerPagina } from './pagina.ts'
import { abrirAplicativo } from './apps.ts'
import { anotar, buscarNotas } from './notas.ts'
import { esquecer, lembrar, oQueSei } from './memoria.ts'
import { globo } from './globo.ts'
import { cameras } from './cameras.ts'
import { radio } from './radio.ts'
import { tv } from './tv.ts'
import { favoritos } from './favoritos.ts'
import { cotacoes, ultimasNoticias } from './painel.ts'
import { mapaDoTempo } from './mapaTempo.ts'
import { energia, executarPowershell, statusDoPc } from './sistema.ts'
import { lembretes, resumoDoDia } from './lembretes.ts'
import { detetiveDoPc } from './detetive.ts'
import { futebol } from './futebol.ts'
import { tvLg } from './tvlg.ts'
import { encomendas, redeDeCasa } from './casa.ts'
import { renomearArquivos, resumirVideo, samples } from './producao.ts'
import { rotinas, timerDeDormir } from './rotinas.ts'
import { xequeMate } from './xm.ts'
import { conteudo } from './conteudo.ts'
import { agenda, lerTela } from './visao.ts'
import { avisos } from './avisos.ts'
import { contas } from './contas.ts'

export const TOOLS: Tool[] = [
  dataEHora,
  previsaoDoTempo,
  lembretes,
  avisos,
  contas,
  agenda,
  lerTela,
  resumoDoDia,
  futebol,
  tvLg,
  timerDeDormir,
  rotinas,
  xequeMate,
  conteudo,
  encomendas,
  resumirVideo,
  samples,
  renomearArquivos,
  redeDeCasa,
  globo,
  cameras,
  radio,
  tv,
  favoritos,
  cotacoes,
  mapaDoTempo,
  ultimasNoticias,
  pesquisarWeb,
  lerPagina,
  abrirSite,
  abrirAplicativo,
  anotar,
  buscarNotas,
  lembrar,
  esquecer,
  oQueSei,
  statusDoPc,
  detetiveDoPc,
  energia,
  executarPowershell
]

export const findTool = (name: string): Tool | undefined => TOOLS.find((t) => t.spec.function.name === name)

export type { Confirmation, Tool } from './tool.ts'
