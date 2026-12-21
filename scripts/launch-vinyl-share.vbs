Option Explicit

Dim shell, fso, scriptDir, rootDir, nodeExe, serverEntry, cmd, i, noOpen, appUrl
appUrl = "http://localhost:3001"
noOpen = False

If WScript.Arguments.Count > 0 Then
  If LCase(WScript.Arguments(0)) = "--no-open" Then
    noOpen = True
  End If
End If

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)

Function IsServerUp()
  IsServerUp = False
  On Error Resume Next
  Dim http, st
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 400, 400, 400, 400
  http.Open "GET", "http://127.0.0.1:3001/api/health", False
  http.Send
  If Err.Number = 0 Then
    st = http.Status
    If Err.Number = 0 Then
      If st = 200 Then IsServerUp = True
    End If
  End If
  Err.Clear
  Set http = Nothing
End Function

If Not IsServerUp() Then
  nodeExe = "C:\Program Files\nodejs\node.exe"
  If Not fso.FileExists(nodeExe) Then
    nodeExe = "node.exe"
  End If
  serverEntry = fso.BuildPath(rootDir, "server\index.ts")
  shell.CurrentDirectory = rootDir
  cmd = """" & nodeExe & """ --import tsx server\index.ts"
  shell.Run cmd, 0, False

  WScript.Sleep 1000
  For i = 1 To 15
    If IsServerUp() Then Exit For
    WScript.Sleep 300
  Next
End If

If Not noOpen Then
  shell.Run appUrl, 1, False
End If
