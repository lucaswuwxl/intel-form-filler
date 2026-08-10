# AI Form Filler CloudBase deploy script
# Usage:
#   .\deploy.ps1
#   .\deploy.ps1 -EnvId "ai-app-form-pro-d4fboiry25093ce2"
#   .\deploy.ps1 -Login
#   .\deploy.ps1 -SyncEnv
param(
  [string]$EnvId = "",
  [string]$FunctionName = "",
  [string]$FunctionDir = "",
  [switch]$Login,
  [switch]$SyncEnv,
  [switch]$InstallDependencies,
  [switch]$Force
)

$ErrorActionPreference = "Stop"

$root = $PSScriptRoot
$configPath = Join-Path $root "cloudbaserc.json"

if (-not (Test-Path -LiteralPath $configPath)) {
  throw "Missing cloudbaserc.json in $root"
}

$config = Get-Content -Raw -LiteralPath $configPath | ConvertFrom-Json
$fnConfig = $null
if ($config.functions -and $config.functions.Count -gt 0) {
  $fnConfig = $config.functions[0]
}

if (-not $EnvId) {
  $EnvId = [string]$config.envId
}
if (-not $EnvId) {
  throw "Missing CloudBase envId. Set cloudbaserc.json envId or pass -EnvId."
}

if (-not $FunctionName) {
  if ($fnConfig -and $fnConfig.name) {
    $FunctionName = [string]$fnConfig.name
  } else {
    $FunctionName = "ai-form-filler"
  }
}

if (-not $FunctionDir) {
  if ($fnConfig -and $fnConfig.dir) {
    $FunctionDir = [string]$fnConfig.dir
  } else {
    $FunctionDir = "cloudbase"
  }
}

if (-not [System.IO.Path]::IsPathRooted($FunctionDir)) {
  $FunctionDir = Join-Path $root $FunctionDir
}

$rootResolved = (Resolve-Path -LiteralPath $root).Path
$functionDirResolved = (Resolve-Path -LiteralPath $FunctionDir).Path
$rootPrefix = $rootResolved.TrimEnd('\') + '\'
if (-not $functionDirResolved.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Function directory must stay inside project root: $functionDirResolved"
}

$indexPath = Join-Path $functionDirResolved "index.js"
$packagePath = Join-Path $functionDirResolved "package.json"
if (-not (Test-Path -LiteralPath $indexPath)) {
  throw "Missing CloudBase function entry: $indexPath"
}
if (-not (Test-Path -LiteralPath $packagePath)) {
  throw "Missing CloudBase package.json: $packagePath"
}

function Invoke-CloudBaseCli {
  param([string[]]$CliArgs)

  $tcb = Get-Command "tcb" -ErrorAction SilentlyContinue
  if ($tcb) {
    & $tcb.Source @CliArgs
    if ($LASTEXITCODE -ne 0) { throw "tcb failed with exit code $LASTEXITCODE" }
    return
  }

  $cloudbase = Get-Command "cloudbase" -ErrorAction SilentlyContinue
  if ($cloudbase) {
    & $cloudbase.Source @CliArgs
    if ($LASTEXITCODE -ne 0) { throw "cloudbase failed with exit code $LASTEXITCODE" }
    return
  }

  $npm = Get-Command "npm" -ErrorAction SilentlyContinue
  if (-not $npm) {
    throw "CloudBase CLI not found. Install it with: npm install -g @cloudbase/cli"
  }

  $bundledNodeDir = Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin"
  $bundledNode = Join-Path $bundledNodeDir "node.exe"
  if (Test-Path -LiteralPath $bundledNode) {
    $env:PATH = $bundledNodeDir + ";" + $env:PATH
  }

  & $npm.Source exec --yes --package "@cloudbase/cli@latest" -- tcb --version | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "Failed to install or load CloudBase CLI" }

  $cacheDir = (& $npm.Source config get cache).Trim()
  $npxDir = Join-Path $cacheDir "_npx"
  $tcbBin = Get-ChildItem -Path $npxDir -Recurse -Filter "tcb" -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -like "*@cloudbase*cli*bin*tcb" } |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if (-not $tcbBin) {
    throw "CloudBase CLI bin not found in npm cache. Install it with: npm install -g @cloudbase/cli"
  }

  $node = Get-Command "node" -ErrorAction SilentlyContinue
  if (-not $node) { throw "Node.js not found" }
  & $node.Source $tcbBin.FullName @CliArgs
  if ($LASTEXITCODE -ne 0) { throw "CloudBase CLI failed with exit code $LASTEXITCODE" }
}

function Read-DotEnvFile {
  param([string]$Path)

  $items = @()
  if (-not (Test-Path -LiteralPath $Path)) {
    return $items
  }

  $lines = Get-Content -LiteralPath $Path
  for ($i = 0; $i -lt $lines.Count; $i++) {
    $line = $lines[$i]
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith("#")) {
      continue
    }
    if ($line -notmatch '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
      continue
    }

    $name = $Matches[1]
    $value = $Matches[2].Trim()
    for ($j = $i + 1; $j -lt $lines.Count; $j++) {
      $next = $lines[$j]
      $nextTrimmed = $next.Trim()
      if (-not $nextTrimmed -or $nextTrimmed.StartsWith("#") -or $next -match '^[A-Za-z_][A-Za-z0-9_]*=') {
        break
      }
      $value += "`n" + $next
    }
    $i = $j - 1

    if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    if (-not $value -or $value -match '^(YOUR_|your_|example_|sandbox_)') {
      continue
    }

    $items += [pscustomobject]@{
      Name = $name
      Value = $value
    }
  }

  return $items
}

Set-Location -LiteralPath $rootResolved

if ($Login) {
  Write-Host "Opening CloudBase login..."
  Invoke-CloudBaseCli @("login")
}

if ($InstallDependencies) {
  Write-Host "Installing CloudBase function dependencies..."
  npm install --prefix $functionDirResolved
  if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE" }
}

$deployArgs = @(
  "fn",
  "deploy",
  $FunctionName,
  "-e",
  $EnvId,
  "--dir",
  $functionDirResolved,
  "--force",
  "--install-dependency",
  "true"
)

Write-Host "Deploying CloudBase function '$FunctionName' to env '$EnvId'..."
Invoke-CloudBaseCli $deployArgs

if ($SyncEnv) {
  $envFile = Join-Path $functionDirResolved ".env"
  $envItems = Read-DotEnvFile $envFile
  if ($envItems.Count -eq 0) {
    Write-Host "No deployable variables found in $envFile"
  } else {
    $envArgs = @("config", "update", "fn", $FunctionName, "-e", $EnvId, "--env-mode", "merge")
    foreach ($item in $envItems) {
      $envArgs += @("--env", "$($item.Name)=$($item.Value)")
    }
    Write-Host "Merging $($envItems.Count) environment variables from $envFile..."
    Invoke-CloudBaseCli $envArgs
  }
} else {
  $envFile = Join-Path $functionDirResolved ".env"
  if (Test-Path -LiteralPath $envFile) {
    Write-Host "Found $envFile. Environment variables are not synced by default; pass -SyncEnv to merge them."
  }
}

Write-Host "Deploy finished."
Write-Host "Service URL: https://$EnvId.service.tcloudbase.com"
Write-Host "Ensure CloudBase HTTP access routes / and /api/* to function '$FunctionName'."
