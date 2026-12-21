# Creates an "Identify tracks" shortcut on the desktop. Drop one or more mixes onto it.
# Run once:  powershell -ExecutionPolicy Bypass -File tools\make-shortcut.ps1

$python = (Get-Command python -ErrorAction Stop).Source
$script = Join-Path $PSScriptRoot 'identify.py'
$desktop = [Environment]::GetFolderPath('Desktop')
$link = Join-Path $desktop 'Identify tracks.lnk'

$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
$shortcut.TargetPath = $python
$shortcut.Arguments = "`"$script`" --pause"
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.Description = 'Drop a mix here to identify its tracks with Shazam'
$shortcut.Save()

Write-Output "Created $link"
