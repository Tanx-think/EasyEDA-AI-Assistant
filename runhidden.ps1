$script = Join-Path $PSScriptRoot 'start-nlce.bat'
Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', ('"' + $script + '"') -WindowStyle Hidden
