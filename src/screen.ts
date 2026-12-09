// Ler a tela: "o que é esse erro na minha tela?". Tira print dos monitores do PC (até 2),
// lê o texto com o OCR do próprio Windows (local e grátis: a grafia exata de erros, caminhos e
// nomes vem daqui) e manda a imagem para um modelo de visão do Groq, que explica.
// Também lê uma imagem colada na conversa (ex.: print com Win+Shift+S e Ctrl+V).
// Sem modelo de visão disponível, responde só pelo texto do OCR.

import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chat, vision } from './groq.ts'
import { isWindows } from './os.ts'

/** Roda um script fixo do PowerShell. Os caminhos vão por variável de ambiente (nunca dentro do script). */
function ps(script: string, env: Record<string, string>, timeout = 45_000): Promise<string> {
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return new Promise((resolve, reject) =>
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', env: { ...process.env, ...env } }, (err, out, errOut) =>
      err ? reject(new Error(String(errOut || err.message).trim().split('\n')[0].slice(0, 200))) : resolve(String(out).trim())
    )
  )
}

/**
 * Print de cada monitor: um PNG em tamanho real (para o OCR) e um JPEG de até 1600 px de largura
 * (para o modelo de visão). Avisa o Windows que o processo entende telas com zoom (125%, 150%),
 * senão o print sai cortado.
 */
async function capture(dir: string): Promise<{ png: string; jpg: string }[]> {
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class KDpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[void][KDpi]::SetProcessDPIAware()
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$dir = $env:KAIROS_SHOT_DIR
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$params = New-Object System.Drawing.Imaging.EncoderParameters 1
$params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 80L
$i = 0
foreach ($s in ([System.Windows.Forms.Screen]::AllScreens | Sort-Object { -not $_.Primary } | Select-Object -First 2)) {
  $b = $s.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $g.Dispose()
  $bmp.Save((Join-Path $dir "tela$i.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $w = [Math]::Min(1600, $b.Width)
  $h = [int]($b.Height * $w / $b.Width)
  $small = New-Object System.Drawing.Bitmap $w, $h
  $g2 = [System.Drawing.Graphics]::FromImage($small)
  $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g2.DrawImage($bmp, 0, 0, $w, $h)
  $g2.Dispose()
  $small.Save((Join-Path $dir "tela$i.jpg"), $codec, $params)
  $small.Dispose(); $bmp.Dispose()
  $i++
}
$i
`
  const n = Number(await ps(script, { KAIROS_SHOT_DIR: dir })) || 0
  return Array.from({ length: n }, (_, i) => ({ png: join(dir, `tela${i}.png`), jpg: join(dir, `tela${i}.jpg`) }))
}

/** OCR do Windows (Windows.Media.Ocr) numa imagem: devolve as linhas de texto. */
export async function windowsOcr(imagePath: string): Promise<string> {
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:KAIROS_OCR_FILE)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$result.Lines | ForEach-Object { $_.Text }
$stream.Dispose()
`
  return ps(script, { KAIROS_OCR_FILE: imagePath })
}

/** PDF: o Windows desenha cada página (até 3) e o OCR lê. Serve para boleto em PDF. */
export async function windowsPdfOcr(pdfPath: string): Promise<string> {
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$methods = [System.WindowsRuntimeSystemExtensions].GetMethods()
$asTask = ($methods | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
$asTaskAction = ($methods | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
function AwaitAction($op) { $t = $asTaskAction.Invoke($null, @($op)); $t.Wait(-1) | Out-Null }
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:KAIROS_OCR_FILE)) ([Windows.Storage.StorageFile])
$doc = Await ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$pages = [Math]::Min(3, $doc.PageCount)
for ($i = 0; $i -lt $pages; $i++) {
  $page = $doc.GetPage($i)
  $opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
  $w = [Math]::Min(2400, [uint32]($page.Size.Width * 2.5))
  $opts.DestinationWidth = $w
  $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  AwaitAction ($page.RenderToStreamAsync($stream, $opts))
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $result.Lines | ForEach-Object { $_.Text }
  $stream.Dispose()
  $page.Dispose()
}
`
  return ps(script, { KAIROS_OCR_FILE: pdfPath })
}

const PROMPT = (question: string, what: string) =>
  [
    `O usuário pediu, sobre ${what}: "${question || 'o que tem aqui?'}".`,
    'Responda em português do Brasil, direto ao ponto, em texto puro (sem Markdown).',
    'Se houver mensagem de erro, transcreva a parte principal exatamente como está escrita e explique em poucas frases a causa provável e como resolver (passos concretos).',
    'Se ele pediu para ler um texto, transcreva o trecho relevante. Se pediu um resumo, resuma.',
    'Ignore a janela do próprio Kairos (o assistente: esfera, "KAIROS", abas Conversa/Globo/Painel), a não ser que a pergunta seja sobre ele.',
    'Só afirme o que dá para ver de fato; se algo não der para ler com segurança, diga isso.'
  ].join('\n')

async function answer(question: string, what: string, images: { b64: string; type: string }[], ocr: string): Promise<string> {
  const ocrBlock = ocr.trim() ? `\n\nTexto que o OCR do Windows leu (use para a grafia exata de nomes, caminhos e erros):\n${ocr.slice(0, 7000)}` : ''
  try {
    return await vision(PROMPT(question, what) + ocrBlock, images)
  } catch (e) {
    if (!ocr.trim()) throw new Error(`não consegui ler a imagem: ${(e as Error).message}`)
  }
  // Sem modelo de visão: só o texto do OCR.
  const r = await chat(
    [
      { role: 'system', content: `${PROMPT(question, what)}\nO conteúdo veio de OCR: a ordem das linhas pode estar misturada e pode haver letras trocadas; corrija o óbvio.` },
      { role: 'user', content: ocr.slice(0, 9000) }
    ],
    []
  )
  return (r.content ?? '').trim() || 'Não consegui entender o que está na tela.'
}

/** Print da tela do PC + explicação. */
export async function lookAtScreen(question: string): Promise<string> {
  if (!isWindows) return 'Ler a tela só funciona no PC com Windows. Dá para colar um print na conversa (Ctrl+V) que eu leio.'
  const dir = mkdtempSync(join(tmpdir(), 'kairos-tela-'))
  try {
    const shots = await capture(dir)
    if (!shots.length) return 'Não consegui tirar o print da tela.'
    const ocr = (await Promise.all(shots.map((s, i) => windowsOcr(s.png).then((t) => (shots.length > 1 ? `--- Monitor ${i + 1} ---\n${t}` : t)).catch(() => '')))).join('\n\n')
    const images = shots.map((s) => ({ b64: readFileSync(s.jpg).toString('base64'), type: 'image/jpeg' }))
    return await answer(question, shots.length > 1 ? `os ${shots.length} monitores do PC (as imagens estão em ordem)` : 'a tela do PC', images, ocr)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Uma imagem colada na conversa (base64, sem o prefixo data:). */
export async function readImage(question: string, b64: string, type = 'image/jpeg'): Promise<string> {
  if (!/^image\/(png|jpe?g|webp|gif)$/.test(type)) throw new Error('formato de imagem não aceito (use PNG ou JPG)')
  if (b64.length > 14_000_000) throw new Error('imagem grande demais')
  let ocr = ''
  if (isWindows && type !== 'image/webp' && type !== 'image/gif') {
    const dir = mkdtempSync(join(tmpdir(), 'kairos-img-'))
    try {
      const file = join(dir, type === 'image/png' ? 'img.png' : 'img.jpg')
      writeFileSync(file, Buffer.from(b64, 'base64'))
      ocr = await windowsOcr(file).catch(() => '')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  return answer(question, 'a imagem que ele colou', [{ b64, type }], ocr)
}
