$ErrorActionPreference = 'Stop'
$version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'render-browser-version.txt') -Raw).Trim()
$cache = Join-Path $env:LOCALAPPDATA 'Vide\renderer'
$destination = Join-Path $cache $version
$browserFolder = 'chrome-headless-shell-win64'
$browser = Join-Path $destination "$browserFolder\chrome-headless-shell.exe"
if (Test-Path -LiteralPath $browser -PathType Leaf) { exit 0 }

$temp = Join-Path $cache ([Guid]::NewGuid().ToString('N'))
$zip = Join-Path $temp 'browser.zip'
$expanded = Join-Path $temp 'extracted'
try {
    [void][IO.Directory]::CreateDirectory($temp)
    Write-Host "Downloading Chrome Headless Shell $version for video export..."
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $url = "https://storage.googleapis.com/chrome-for-testing-public/$version/win64/$browserFolder.zip"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip -TimeoutSec 300
    Write-Host 'Extracting the render browser...'
    Expand-Archive -LiteralPath $zip -DestinationPath $expanded
    $exe = Join-Path $expanded "$browserFolder\chrome-headless-shell.exe"
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
        throw 'The downloaded browser archive does not contain chrome-headless-shell.exe.'
    }
    try {
        [IO.Directory]::Move($expanded, $destination)
    } catch {
        if (-not (Test-Path -LiteralPath $browser -PathType Leaf)) { throw }
    }
} finally {
    if (Test-Path -LiteralPath $temp) {
        Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
    }
}
