# Local release build + upload - the fast lane for test builds.
# CI (tag-triggered) stays the official path; this skips the cloud queue.
# Usage:  scripts\release-local.ps1            (build + upload to v<version>)
#         scripts\release-local.ps1 -PushTag  (also create+push the git tag, CI runs)
param([switch]$PushTag)
$ErrorActionPreference = "Stop"
$repo = "Sait-t/TubeGrabber"
$appDir = Join-Path $PSScriptRoot "..\app"
$ver = (Get-Content (Join-Path $appDir "package.json") -Raw | ConvertFrom-Json).version
$tag = "v$ver"

Write-Host "== local build v$ver =="
Push-Location $appDir
try {
  # Wipe stale artifacts: the upload glob (dist\*.exe) would otherwise sweep
  # old versions from previous builds onto this release (happened with 1.0.25/1.0.30).
  if (Test-Path dist) { Remove-Item -Recurse -Force dist }
  npx electron-builder --win --publish never
  if ($LASTEXITCODE -ne 0) { throw "electron-builder failed" }
} finally { Pop-Location }

Compress-Archive -Path (Join-Path $PSScriptRoot "..\extension\*") -DestinationPath (Join-Path $appDir "dist\TubeGrab-extension.zip") -Force

$ErrorActionPreference = "Continue"
gh release view $tag -R $repo 2>$null | Out-Null
$relExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = "Stop"
if (-not $relExists) {
  gh release create $tag -R $repo --title "TubeGrab $tag (local)" --notes "Local build - test artifacts."
}
$assets = @(Get-ChildItem (Join-Path $appDir "dist\*.exe"), (Join-Path $appDir "dist\latest.yml"), (Join-Path $appDir "dist\TubeGrab-extension.zip") | ForEach-Object { $_.FullName })
gh release upload $tag -R $repo @assets --clobber
if ($PushTag) {
  git tag -a $tag -m "TubeGrab $tag"
  git push origin $tag
}
Write-Host "== local release $tag uploaded =="
