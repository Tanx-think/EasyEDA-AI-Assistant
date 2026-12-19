$root = $PSScriptRoot
$targets = Get-CimInstance Win32_Process | Where-Object {
  $name = [string]$_.Name
  if ($name -in @('bridge-server.exe', 'NLCE.exe')) { return $true }
  if ($name -in @('electron.exe', 'node.exe')) {
    $cmd = [string]$_.CommandLine
    $exe = [string]$_.ExecutablePath
    $inRoot = $false
    if ($cmd -and $cmd.IndexOf($root, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $inRoot = $true }
    if ($exe -and $exe.IndexOf($root, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $inRoot = $true }
    return $inRoot
  }
  return $false
}
foreach ($p in $targets) {
  Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
}
Write-Host 'NLCE processes stopped.'
