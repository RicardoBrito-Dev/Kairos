# Cria os atalhos do Kairos (com o ícone): Área de Trabalho e Menu Iniciar.
# Com -IniciarComWindows, também liga o Kairos em segundo plano quando o Windows inicia.
# Com -Remover, apaga os atalhos.
# Uso: npm run atalho   (ou: npm run atalho:windows)
param([switch]$IniciarComWindows, [switch]$Remover)

$pasta = Split-Path -Parent $MyInvocation.MyCommand.Path
$vbs = Join-Path $pasta 'iniciar-kairos.vbs'
$icone = Join-Path $pasta 'assets\kairos.ico'
$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'
$shell = New-Object -ComObject WScript.Shell

$lugares = @(
  @{ Pasta = [Environment]::GetFolderPath('Desktop'); Nome = 'Kairos.lnk'; Args = "`"$vbs`""; Desc = 'Área de Trabalho' },
  @{ Pasta = [Environment]::GetFolderPath('Programs'); Nome = 'Kairos.lnk'; Args = "`"$vbs`""; Desc = 'Menu Iniciar' }
)
$inicio = @{ Pasta = [Environment]::GetFolderPath('Startup'); Nome = 'Kairos (segundo plano).lnk'; Args = "`"$vbs`" /fundo"; Desc = 'Iniciar com o Windows' }

if ($Remover) {
  foreach ($l in $lugares + $inicio) {
    $arq = Join-Path $l.Pasta $l.Nome
    if (Test-Path $arq) { Remove-Item $arq; Write-Host "Removido: $($l.Desc)" }
  }
  exit 0
}

if (-not (Test-Path $vbs)) { Write-Host 'Não achei o iniciar-kairos.vbs. Rode isto dentro da pasta do Kairos.'; exit 1 }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { Write-Host 'Aviso: o npm não está no PATH. O atalho só funciona com o Node.js instalado.' }

$alvos = $lugares
if ($IniciarComWindows) { $alvos += $inicio }
foreach ($l in $alvos) {
  $arq = Join-Path $l.Pasta $l.Nome
  $atalho = $shell.CreateShortcut($arq)
  $atalho.TargetPath = $wscript
  $atalho.Arguments = $l.Args
  $atalho.WorkingDirectory = $pasta
  $atalho.IconLocation = "$icone,0"
  $atalho.Description = 'Kairos, seu assistente'
  $atalho.Save()
  Write-Host "Atalho criado: $($l.Desc)"
}
Write-Host ''
Write-Host 'Pronto! Clique no ícone do Kairos para abrir. Para fechar de vez, use o botão "Fechar o Kairos" na janela.'
if (-not $IniciarComWindows) { Write-Host 'Para o Kairos ligar sozinho com o Windows (lembretes e celular sempre prontos): npm run atalho:windows' }
