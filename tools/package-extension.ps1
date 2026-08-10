# Package the Chrome extension into a clean release zip.
# Canonical entry point:
#   npm run package
#   npm run package:extension
param(
  [string]$OutputDir = "release"
)

$ErrorActionPreference = "Stop"

$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path
Set-Location -LiteralPath $root

function Assert-PathInside {
  param(
    [string]$Path,
    [string]$Parent,
    [string]$Message
  )

  $pathFull = [System.IO.Path]::GetFullPath($Path)
  $parentFull = [System.IO.Path]::GetFullPath($Parent)
  $parentPrefix = $parentFull.TrimEnd('\') + '\'

  if (-not ($pathFull.Equals($parentFull, [System.StringComparison]::OrdinalIgnoreCase) -or
      $pathFull.StartsWith($parentPrefix, [System.StringComparison]::OrdinalIgnoreCase))) {
    throw $Message
  }
}

function Assert-RequiredFile {
  param([string]$RelativePath)

  $fullPath = Join-Path $root ($RelativePath.Split('/') -join [System.IO.Path]::DirectorySeparatorChar)
  if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
    throw "Missing required extension file: $RelativePath"
  }
}

$manifestPath = Join-Path $root "manifest.json"
Assert-RequiredFile "manifest.json"

$manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath $manifestPath | ConvertFrom-Json
$version = [string]$manifest.version
if (-not $version) {
  throw "manifest.json must include a version."
}

$packageJsonPath = Join-Path $root "package.json"
if (Test-Path -LiteralPath $packageJsonPath -PathType Leaf) {
  $packageJson = Get-Content -Raw -Encoding UTF8 -LiteralPath $packageJsonPath | ConvertFrom-Json
  $packageVersion = [string]$packageJson.version
  if ($packageVersion -and $packageVersion -ne $version) {
    throw "Version mismatch: manifest.json is $version, package.json is $packageVersion."
  }
}

$optionsHtmlPath = Join-Path $root "options\options.html"
if (Test-Path -LiteralPath $optionsHtmlPath -PathType Leaf) {
  $optionsHtml = Get-Content -Raw -Encoding UTF8 -LiteralPath $optionsHtmlPath
  if ($optionsHtml -match 'AI Form Filler v([0-9]+(?:\.[0-9]+){2,3})') {
    $optionsVersion = $Matches[1]
    if ($optionsVersion -ne $version) {
      throw "Version mismatch: manifest.json is $version, options/options.html shows $optionsVersion."
    }
  } else {
    throw "Could not find displayed version in options/options.html."
  }
}

$releaseFiles = @(
  "manifest.json",
  "background.js",
  "content.js",
  "content.css",
  "options/options.html",
  "options/options.js",
  "options/options.css",
  "popup/popup.html",
  "popup/popup.js",
  "popup/popup.css",
  "icons/icon16.png",
  "icons/icon48.png",
  "icons/icon128.png"
)

foreach ($entryName in $releaseFiles) {
  Assert-RequiredFile $entryName
}

$scriptFiles = @(
  "background.js",
  "content.js",
  "options/options.js",
  "popup/popup.js"
)

$releaseDir = $OutputDir
if (-not [System.IO.Path]::IsPathRooted($releaseDir)) {
  $releaseDir = Join-Path $root $releaseDir
}

Assert-PathInside -Path $releaseDir -Parent $root -Message "Output directory must stay inside project root: $releaseDir"
New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null

$buildDir = Join-Path $releaseDir ".extension-build"
Assert-PathInside -Path $buildDir -Parent $releaseDir -Message "Build directory must stay inside output directory: $buildDir"
if (Test-Path -LiteralPath $buildDir) {
  Remove-Item -LiteralPath $buildDir -Recurse -Force
}
New-Item -ItemType Directory -Path $buildDir -Force | Out-Null

$out = Join-Path $releaseDir ("ai-form-filler-" + $version + ".zip")
Assert-PathInside -Path $out -Parent $releaseDir -Message "Output zip must stay inside output directory: $out"

if (Test-Path -LiteralPath $out) {
  Remove-Item -LiteralPath $out -Force
}

$terser = Join-Path $root "node_modules\.bin\terser.cmd"
if (-not (Test-Path -LiteralPath $terser -PathType Leaf)) {
  throw "Missing terser. Run npm install before packaging."
}

function Copy-ReleaseEntry {
  param([string]$EntryName)

  $relativePath = $EntryName.Split('/') -join [System.IO.Path]::DirectorySeparatorChar
  $source = Join-Path $root $relativePath
  $dest = Join-Path $buildDir $relativePath
  $destDir = Split-Path -Parent $dest
  New-Item -ItemType Directory -Path $destDir -Force | Out-Null

  if ($scriptFiles -contains $EntryName) {
    & $terser $source --compress --mangle --ecma 2020 --comments false --output $dest
    if ($LASTEXITCODE -ne 0) {
      throw "Terser failed for $EntryName with exit code $LASTEXITCODE"
    }
    node --check $dest
    if ($LASTEXITCODE -ne 0) {
      throw "Minified JavaScript syntax check failed for $EntryName"
    }
  } else {
    Copy-Item -LiteralPath $source -Destination $dest -Force
  }
}

try {
  foreach ($entryName in $releaseFiles) {
    Copy-ReleaseEntry $entryName
  }

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$archive = [System.IO.Compression.ZipFile]::Open($out, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($entryName in $releaseFiles) {
    $relativePath = $entryName.Split('/') -join [System.IO.Path]::DirectorySeparatorChar
    $source = Join-Path $buildDir $relativePath
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $archive,
      $source,
      $entryName,
      [System.IO.Compression.CompressionLevel]::Optimal
    ) | Out-Null
  }
} finally {
  if ($null -ne $archive) {
    $archive.Dispose()
  }
}
} finally {
  if (Test-Path -LiteralPath $buildDir) {
    Remove-Item -LiteralPath $buildDir -Recurse -Force
  }
}

$readArchive = [System.IO.Compression.ZipFile]::OpenRead($out)
try {
  $actualEntries = @($readArchive.Entries | ForEach-Object { $_.FullName } | Sort-Object)
  $expectedEntries = @($releaseFiles | Sort-Object)
  $missingEntries = @($expectedEntries | Where-Object { $actualEntries -notcontains $_ })
  $extraEntries = @($actualEntries | Where-Object { $expectedEntries -notcontains $_ })

  if ($missingEntries.Count -gt 0 -or $extraEntries.Count -gt 0) {
    throw "Release zip contents mismatch. Missing: $($missingEntries -join ', '); Extra: $($extraEntries -join ', ')"
  }
} finally {
  if ($null -ne $readArchive) {
    $readArchive.Dispose()
  }
}

$item = Get-Item -LiteralPath $out
Write-Host ("Packaged extension v{0}: {1}" -f $version, $item.FullName)
Write-Host ("Size: {0} bytes" -f $item.Length)
Write-Host ("Entries: {0}" -f $releaseFiles.Count)
Write-Host "JavaScript: minified with Terser"
