# AI Form Filler License Worker deploy script
# Usage:
#   .\deploy.ps1                          # read CF_API_TOKEN from env / .env, or prompt
#   .\deploy.ps1 -ApiToken "xxx"
# Optional: .\deploy.ps1 -AccountId "your account id"
param(
  [string]$ApiToken = "",
  [string]$AccountId = "ab5d840fc601a6714a7b521443c49e7b"
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$workerDir = Join-Path $root "worker"
$envFile = Join-Path $workerDir ".env"

Set-Location -LiteralPath $workerDir

# 1. Resolve API token: param > env var > .env file > interactive input
$token = $ApiToken
if (-not $token) { $token = $env:CF_API_TOKEN }
if (-not $token -and (Test-Path -LiteralPath $envFile)) {
  $line = Get-Content -LiteralPath $envFile | Where-Object { $_ -match '^CF_API_TOKEN=' } | Select-Object -First 1
  if ($line) { $token = ($line -replace '^CF_API_TOKEN=', '').Trim() }
}
if (-not $token) {
  $secure = Read-Host -AsSecureString "Enter Cloudflare API Token"
  $ptr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    $token = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  } finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  }
}
if (-not $token) {
  throw "Missing Cloudflare API Token"
}

# 2. Install wrangler on first run
if (-not (Test-Path -LiteralPath (Join-Path $workerDir "node_modules\wrangler"))) {
  Write-Host "Installing wrangler..."
  npm install
}

# 3. Deploy
$env:CLOUDFLARE_API_TOKEN = $token
$env:CLOUDFLARE_ACCOUNT_ID = $AccountId
Write-Host "Deploying ai-form-filler-license..."
npx wrangler deploy

# 4. Upload secrets from .env (skip placeholders)
if (Test-Path -LiteralPath $envFile) {
  $envLines = Get-Content -LiteralPath $envFile
  $secretVars = @("ALIPAY_APP_ID", "ALIPAY_PRIVATE_KEY", "ALIPAY_PUBLIC_KEY", "ADMIN_TOKEN")
  foreach ($name in $secretVars) {
    $match = $envLines | Select-String -Pattern "^$name=" | Select-Object -First 1
    if ($match) {
      $i = $match.LineNumber - 1
      $value = ($envLines[$i] -replace "^$name=", "").Trim()
      for ($j = $i + 1; $j -lt $envLines.Count; $j++) {
        $next = $envLines[$j].Trim()
        if ($next -eq "" -or $next.StartsWith("#") -or $next -match '^[A-Za-z_][A-Za-z0-9_]*=') { break }
        $value += $next
      }
      if ($value -and $value -notmatch '^(your_|sandbox_|"|'')') {
        Write-Host "Setting secret $name..."
        $value | npx wrangler secret put $name
      }
    }
  }
}
Write-Host "Deploy finished"
