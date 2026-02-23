# SonicWomb deploy script
# Usage: .\deploy.ps1 "optional commit message"

$msg = if ($args[0]) { $args[0] } else { "Update" }

Write-Host "Building client..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { Write-Host "Build failed" -ForegroundColor Red; exit 1 }

Write-Host "Pushing client to Vercel via git..." -ForegroundColor Cyan
git add -A
git commit -m $msg
git push
if ($LASTEXITCODE -ne 0) { Write-Host "Git push failed" -ForegroundColor Red; exit 1 }

Write-Host "Deploying server to Fly.io..." -ForegroundColor Cyan
Set-Location server
& "$env:USERPROFILE\.fly\bin\flyctl.exe" deploy
Set-Location ..

Write-Host "Done!" -ForegroundColor Green
