# Read the pinned resource list and verify each file before making it available to oar.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$file = Get-ChildItem -LiteralPath (Join-Path $root 'docs/ocr') -Filter '*.json' -File
if (@($file).Count -ne 1) { throw 'Expected one model manifest in docs/ocr' }
$manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath $file.FullName | ConvertFrom-Json
$tiny = @($manifest.profiles | Where-Object { $_.id -eq 'pp-ocrv6_tiny' })
if ($tiny.Count -ne 1 -or $tiny[0].files.Count -ne 3) { throw 'Invalid Tiny manifest' }
$dir = Join-Path $root 'runtime/models'
New-Item -ItemType Directory -Path $dir -Force | Out-Null
foreach ($item in $tiny[0].files) {
    if ($item.file -notin @('pp-ocrv6_tiny_det.onnx','pp-ocrv6_tiny_rec.onnx','ppocrv6_tiny_dict.txt')) {
        throw 'Unexpected model name'
    }
    $path = Join-Path $dir $item.file
    if (Test-Path -LiteralPath $path) {
        if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $item.sha256) {
            throw "Checksum mismatch. Inspect the existing file before retrying: $path"
        }
    } else {
        $url = "https://github.com/GreatV/oar-ocr/releases/download/v0.7.0/$($item.file)"
        $tmp = Join-Path $dir ([Guid]::NewGuid().ToString() + '.part')
        try {
            Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $tmp
            if ((Get-FileHash -LiteralPath $tmp -Algorithm SHA256).Hash -ne $item.sha256) {
                throw "Checksum mismatch: $($item.file)"
            }
            Move-Item -LiteralPath $tmp -Destination $path
        } finally {
            if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp }
        }
    }
    Write-Output "SHA256 OK  $($item.file)"
}
