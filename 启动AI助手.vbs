Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)
shell.Run """" & fso.BuildPath(base, "start-nlce.bat") & """", 0, False
Set shell = Nothing
Set fso = Nothing
