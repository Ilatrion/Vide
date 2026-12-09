function Get-VideElectron {
    $packageDir = Join-Path (Split-Path $PSScriptRoot -Parent) 'node_modules\electron'
    $package = Get-Content -LiteralPath (Join-Path $packageDir 'package.json') -Raw | ConvertFrom-Json
    $version = $package.version
    $name = "electron-v$version-win32-x64.zip"
    $cache = Join-Path $env:LOCALAPPDATA 'Vide\electron'
    $destination = Join-Path $cache $version
    $electron = Join-Path $destination 'electron.exe'
    $defaultApp = Join-Path $destination 'resources\default_app.asar'
    if ((Test-Path -LiteralPath $electron -PathType Leaf) -and
        (Test-Path -LiteralPath $defaultApp -PathType Leaf)) { return $electron }

    $temp = Join-Path $cache ([Guid]::NewGuid().ToString('N'))
    $zip = Join-Path $temp $name
    $expanded = Join-Path $temp 'extracted'
    try {
        $checksums = Get-Content -LiteralPath (Join-Path $packageDir 'checksums.json') -Raw | ConvertFrom-Json
        $expected = $checksums.PSObject.Properties[$name].Value
        if (-not $expected) { throw "Electron has no checksum for $name." }
        [void][IO.Directory]::CreateDirectory($temp)
        Write-Host "Downloading Electron $version for Windows x64..."
        $ProgressPreference = 'SilentlyContinue'
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/electron/electron/releases/download/v$version/$name" -OutFile $zip -TimeoutSec 300
        if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $expected) {
            throw 'The downloaded Electron archive failed SHA-256 verification.'
        }
        Write-Host 'Extracting Electron...'
        Expand-Archive -LiteralPath $zip -DestinationPath $expanded
        if (-not (Test-Path -LiteralPath (Join-Path $expanded 'electron.exe') -PathType Leaf) -or
            -not (Test-Path -LiteralPath (Join-Path $expanded 'resources\default_app.asar') -PathType Leaf)) {
            throw 'The Electron archive is missing its executable or default app.'
        }
        if (Test-Path -LiteralPath $destination) {
            if ((Test-Path -LiteralPath $electron -PathType Leaf) -and
                (Test-Path -LiteralPath $defaultApp -PathType Leaf)) { return $electron }
            [IO.Directory]::Move($destination, (Join-Path $temp 'incomplete'))
        }
        try {
            [IO.Directory]::Move($expanded, $destination)
        } catch {
            if (-not (Test-Path -LiteralPath $electron -PathType Leaf) -or
                -not (Test-Path -LiteralPath $defaultApp -PathType Leaf)) { throw }
        }
        return $electron
    } finally {
        if (Test-Path -LiteralPath $temp) {
            Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}
