' Abre o Kairos sem a janela do terminal (o atalho da Área de Trabalho chama este arquivo).
' Com o argumento /fundo, liga só o servidor, sem abrir a janela (usado ao iniciar com o Windows).
' O que o Kairos escreveria no terminal vai para %APPDATA%\kairos\kairos.log (útil se algo der errado).
Option Explicit
Dim sh, fso, pasta, logDir, logArq, semJanela, porta, url
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
pasta = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = pasta
logDir = sh.ExpandEnvironmentStrings("%APPDATA%") & "\kairos"
If Not fso.FolderExists(logDir) Then fso.CreateFolder(logDir)
semJanela = False
If WScript.Arguments.Count > 0 Then
  If LCase(WScript.Arguments(0)) = "/fundo" Then semJanela = True
End If

porta = LerPorta()
url = "http://127.0.0.1:" & porta & "/"

' Já está rodando (em segundo plano, ou a janela foi fechada)? Então só abre a janela.
If KairosRodando() Then
  If Not semJanela Then AbrirJanela
  WScript.Quit 0
End If

If semJanela Then sh.Environment("Process")("KAIROS_NO_WINDOW") = "1"
logArq = EscolherLog()
' 0 = janela escondida; False = não espera terminar.
sh.Run "cmd /c npm run app > """ & logArq & """ 2>&1", 0, False

' Lê KAIROS_PORT do .env (se não tiver, 3737).
Function LerPorta()
  Dim f, linha
  LerPorta = "3737"
  If Not fso.FileExists(pasta & "\.env") Then Exit Function
  Set f = fso.OpenTextFile(pasta & "\.env", 1)
  Do While Not f.AtEndOfStream
    linha = Trim(f.ReadLine)
    If LCase(Left(linha, 12)) = "kairos_port=" Then
      If IsNumeric(Trim(Mid(linha, 13))) Then LerPorta = Trim(Mid(linha, 13))
    End If
  Loop
  f.Close
End Function

Function KairosRodando()
  Dim http
  KairosRodando = False
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 1000, 1000, 2000, 2000
  http.Open "GET", url, False
  http.Send
  If Err.Number = 0 Then
    If InStr(http.responseText, "kairos-token") > 0 Then KairosRodando = True
  End If
  Err.Clear
  On Error GoTo 0
End Function

' Mesma janela que o Kairos abre: Edge (ou Chrome) em modo app.
Sub AbrirJanela()
  Dim candidatos, c
  candidatos = Array( _
    sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe", _
    sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\Microsoft\Edge\Application\msedge.exe", _
    sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\Google\Chrome\Application\chrome.exe", _
    sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Google\Chrome\Application\chrome.exe")
  For Each c In candidatos
    If fso.FileExists(c) Then
      sh.Run """" & c & """ --app=" & url & " --window-size=1200,800", 1, False
      Exit Sub
    End If
  Next
  sh.Run url, 1, False
End Sub

' Se o kairos.log estiver preso por outro Kairos aberto, usa outro nome em vez de falhar calado.
Function EscolherLog()
  Dim i, nome, f
  For i = 0 To 5
    If i = 0 Then nome = logDir & "\kairos.log" Else nome = logDir & "\kairos-" & i & ".log"
    On Error Resume Next
    Set f = fso.OpenTextFile(nome, 2, True)
    If Err.Number = 0 Then
      f.Close
      On Error GoTo 0
      EscolherLog = nome
      Exit Function
    End If
    Err.Clear
    On Error GoTo 0
  Next
  EscolherLog = logDir & "\kairos-" & Year(Now) & Month(Now) & Day(Now) & Hour(Now) & Minute(Now) & Second(Now) & ".log"
End Function
