[CmdletBinding()]
param(
    [string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $root 'docs/ocr/OCR候选模型清单.json'
$modelsPath = Join-Path $root 'runtime/models'

if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    throw "Model manifest not found: $manifestPath"
}
$manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath $manifestPath | ConvertFrom-Json
$profiles = @($manifest.profiles | Where-Object { $_.id -eq 'pp-ocrv6_tiny' })
if ($profiles.Count -ne 1 -or $profiles[0].files.Count -ne 3) {
    throw 'Expected one PP-OCRv6 Tiny profile with three pinned files.'
}

foreach ($item in $profiles[0].files) {
    $path = Join-Path $modelsPath $item.file
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Missing model resource. Prepare it first with .\scripts\prepare-models.ps1 : $path"
    }
    $actualLength = (Get-Item -LiteralPath $path).Length
    if ($actualLength -ne [long]$item.bytes) {
        throw "Model size mismatch for $($item.file): expected $($item.bytes), got $actualLength"
    }
    $actualHash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    if ($actualHash -ne $item.sha256) {
        throw "Model SHA-256 mismatch for $($item.file); refusing to package it."
    }
    Write-Output "Model verified: $($item.file)"
}

foreach ($tool in 'node', 'pnpm', 'cargo', 'rustc') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        throw "Required build tool '$tool' was not found. See docs/离线打包与部署.md."
    }
}
if (-not (Test-Path -LiteralPath (Join-Path $root 'node_modules') -PathType Container)) {
    throw 'Frontend dependencies are missing. Run pnpm install --frozen-lockfile on the build machine first.'
}

$configPath = Join-Path $root 'src-tauri/tauri.offline.conf.json'
if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
    throw "Offline Tauri configuration not found: $configPath"
}

Push-Location $root
try {
    & pnpm exec tauri build --config src-tauri/tauri.offline.conf.json
    if ($LASTEXITCODE -ne 0) {
        throw "Tauri offline build failed with exit code $LASTEXITCODE."
    }
} finally {
    Pop-Location
}

$bundlePath = Join-Path $root 'src-tauri/target/release/bundle/nsis'
$installers = @(Get-ChildItem -LiteralPath $bundlePath -Filter '*setup.exe' -File -ErrorAction SilentlyContinue)
if ($installers.Count -ne 1) {
    throw "Expected one NSIS setup executable under $bundlePath; found $($installers.Count)."
}

if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $OutputDirectory = Join-Path $root "artifacts/offline-$stamp"
} elseif (-not [System.IO.Path]::IsPathRooted($OutputDirectory)) {
    $OutputDirectory = Join-Path $root $OutputDirectory
}
$OutputDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $OutputDirectory) {
    throw "Output directory already exists; choose a new path to avoid overwriting it: $OutputDirectory"
}

New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
$installerPath = Join-Path $OutputDirectory $installers[0].Name
Copy-Item -LiteralPath $installers[0].FullName -Destination $installerPath
Copy-Item -LiteralPath (Join-Path $root 'docs/离线打包与部署.md') -Destination $OutputDirectory
Copy-Item -LiteralPath (Join-Path $root 'LICENSE') -Destination $OutputDirectory
$hash = (Get-FileHash -LiteralPath $installerPath -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath (Join-Path $OutputDirectory ($installers[0].Name + '.sha256')) -Encoding ASCII -Value "$hash  $($installers[0].Name)"

Write-Output "Offline installer package created: $OutputDirectory"
