# Run the standard release checks for AI Form Filler.
# Canonical entry points:
#   npm run release:check
#   npm run release:local
#   npm run release:cloudbase
param(
  [switch]$Package,
  [switch]$Deploy,
  [switch]$SyncEnv,
  [switch]$SkipE2E
)

$ErrorActionPreference = "Stop"

$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path
Set-Location -LiteralPath $root

function Invoke-Step {
  param(
    [string]$Name,
    [scriptblock]$Action
  )

  Write-Host ""
  Write-Host ("==> " + $Name)
  & $Action
  if ($LASTEXITCODE -ne 0) {
    throw "$Name failed with exit code $LASTEXITCODE"
  }
}

Invoke-Step "Extension JavaScript syntax check" {
  npm run check
}

Invoke-Step "CloudBase function syntax check" {
  npm run test:cloudbase
}

if (-not $SkipE2E) {
  Invoke-Step "Local extension E2E test" {
    npm run test:e2e
  }

  Invoke-Step "Shortcut target E2E test" {
    npm run test:e2e:target
  }
} else {
  Write-Host ""
  Write-Host "==> Local extension E2E tests"
  Write-Host "Skipped by -SkipE2E."
}

if ($Package) {
  Invoke-Step "Package Chrome extension" {
    & (Join-Path $root "tools\package-extension.ps1")
  }
}

if ($Deploy) {
  Invoke-Step "Deploy CloudBase function" {
    $deployArgs = @()
    if ($SyncEnv) {
      $deployArgs += "-SyncEnv"
    }
    & (Join-Path $root "deploy.ps1") @deployArgs
  }
}

Write-Host ""
Write-Host "Release checks finished."
