# Creates a "Relative Tracks" shortcut on the desktop. Double-click it to open the app in your browser.
# Run once:  powershell -ExecutionPolicy Bypass -File tools\relative-tracks\make-shortcut.ps1

$python = (Get-Command python -ErrorAction Stop).Source
# pythonw: no console window; the app opens in its own browser window and stops when that's closed
$pythonw = Join-Path (Split-Path $python) 'pythonw.exe'
if (Test-Path $pythonw) { $python = $pythonw }
$script = Join-Path $PSScriptRoot 'relative_tracks.py'
$desktop = [Environment]::GetFolderPath('Desktop')
$link = Join-Path $desktop 'Relative Tracks.lnk'

$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
$shortcut.TargetPath = $python
$shortcut.Arguments = "`"$script`""
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.Description = 'Find tracks that go with yours, with BPM, key and chords'
$shortcut.Save()

Write-Output "Created $link"
