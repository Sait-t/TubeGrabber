# Generates all TubeGrab promo images into assets\store.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'helpers.ps1')
foreach ($n in @('img-logo', 'img-hero', 'img-trimmer', 'img-download', 'img-themes', 'img-icon-test')) {
  & (Join-Path $PSScriptRoot ($n + '.ps1'))
}
Write-Host 'all promo images done'
