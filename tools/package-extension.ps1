# Package the extension into a clean zip for Chrome Web Store.
# Run from repo root:  .\tools\package-extension.ps1
$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$manifestPath = Join-Path $root "manifest.json"
if (-not (Test-Path -LiteralPath $manifestPath)) { throw "manifest.json not found: $manifestPath" }
$manifestText = [System.IO.File]::ReadAllText($manifestPath, [System.Text.Encoding]::UTF8)
$manifest = $manifestText | ConvertFrom-Json
$version = $manifest.version
$releaseDir = Join-Path $root "release"
$staging = Join-Path $releaseDir ".staging"
$out = Join-Path $releaseDir ("ai-form-filler-" + $version + ".zip")

# Safety: staging and output must stay inside the release directory.
$releaseFull = [System.IO.Path]::GetFullPath($releaseDir)
$stagingFull = [System.IO.Path]::GetFullPath($staging)
$outFull = [System.IO.Path]::GetFullPath($out)
if (-not $stagingFull.StartsWith($releaseFull, [System.StringComparison]::OrdinalIgnoreCase)) { throw "Staging path escaped release dir" }
if (-not $outFull.StartsWith($releaseFull, [System.StringComparison]::OrdinalIgnoreCase)) { throw "Output path escaped release dir" }

if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
New-Item -ItemType Directory -Path $staging -Force | Out-Null
try {
  foreach ($f in @("manifest.json", "background.js", "content.js", "content.css")) {
    Copy-Item -LiteralPath (Join-Path $root $f) -Destination (Join-Path $staging $f)
  }
  foreach ($d in @("options", "popup", "icons")) {
    Copy-Item -LiteralPath (Join-Path $root $d) -Destination (Join-Path $staging $d) -Recurse
  }
  if (Test-Path -LiteralPath $out) { Remove-Item -LiteralPath $out -Force }
  Compress-Archive -Path (Join-Path $staging "*") -DestinationPath $out -CompressionLevel Optimal
  Write-Host "Packaged: $out"
} finally {
  if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
}
