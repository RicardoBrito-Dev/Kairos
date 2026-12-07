' Abre o Kairos sem a janela do terminal (o atalho da Área de Trabalho chama este arquivo).
' Com o argumento /fundo, liga só o servidor, sem abrir a janela (usado ao iniciar com o Windows).
' O que o Kairos escreveria no terminal vai para %APPDATA%\kairos\kairos.log (útil se algo der errado).
Option Explicit
Dim sh, fso, pasta, logDir, semJanela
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
If semJanela Then sh.Environment("Process")("KAIROS_NO_WINDOW") = "1"
' 0 = janela escondida; False = não espera terminar.
sh.Run "cmd /c npm run app > """ & logDir & "\kairos.log"" 2>&1", 0, False
