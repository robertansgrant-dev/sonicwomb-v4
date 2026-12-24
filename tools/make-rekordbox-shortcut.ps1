# Creates a "Rekordbox tracklist" shortcut on the desktop: pick a rekordbox History session,
# get its tracklist copied to the clipboard.
# Run once:  powershell -ExecutionPolicy Bypass -File tools\make-rekordbox-shortcut.ps1

$python = (Get-Command python -ErrorAction Stop).Source
$script = Join-Path $PSScriptRoot 'rekordbox_tracklist.py'
$desktop = [Environment]::GetFolderPath('Desktop')
$link = Join-Path $desktop 'Rekordbox tracklist.lnk'

$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
$shortcut.TargetPath = $python
$shortcut.Arguments = "`"$script`" --pause"
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.Description = 'Tracklist from a rekordbox History session, copied to the clipboard'
$shortcut.Save()

Write-Output "Created $link"
