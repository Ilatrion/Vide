param([switch]$FromShortcut)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$log = Join-Path $root 'launch.log'
function Refresh-Path {
    $env:Path = [Environment]::ExpandEnvironmentVariables(
        [Environment]::GetEnvironmentVariable('Path','Machine') + ';' +
        [Environment]::GetEnvironmentVariable('Path','User') + ';' + $env:Path
    )
}
function Check-Exit([string]$step) {
    if ($LASTEXITCODE -ne 0) { throw "$step failed (exit $LASTEXITCODE). See launch.log." }
}
function New-VideShortcut {
    $desktop = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
    if (-not (Test-Path -LiteralPath $desktop -PathType Container)) {
        throw 'Windows could not find the desktop folder.'
    }
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut((Join-Path $desktop 'Vide.lnk'))
    $shortcut.TargetPath = Join-Path $PSHOME 'powershell.exe'
    $shortcut.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -FromShortcut' -f $PSCommandPath
    $shortcut.WorkingDirectory = $root
    $shortcut.IconLocation = '{0},0' -f (Join-Path $root 'desktop\assets\vide-mono.ico')
    $shortcut.Description = 'Vide'
    $shortcut.WindowStyle = 7
    $shortcut.Save()
}
function Install-Package([string]$id) {
    if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
        throw 'Windows App Installer (winget) is missing. Install App Installer from Microsoft Store and run Vide again.'
    }
    Write-Host "Installing $id. Windows may ask for confirmation." -ForegroundColor Cyan
    & winget.exe install --id $id --exact --source winget --silent --accept-package-agreements --accept-source-agreements
    Check-Exit "Installation of $id"
    Refresh-Path
}
function Find-Node {
    foreach ($node in (Get-Command node.exe -All -ErrorAction SilentlyContinue)) {
        $nodeDir = Split-Path $node.Source -Parent
        $version = & $node.Source -p 'process.versions.node'
        if ($LASTEXITCODE -eq 0 -and $version -match '^(\d+)\.' -and
            [int]$Matches[1] -ge 22 -and (Test-Path -LiteralPath (Join-Path $nodeDir 'npm.cmd'))) {
            return $nodeDir
        }
    }
    return $null
}
function Find-Python {
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe'),
        (Join-Path $env:ProgramFiles 'Python312\python.exe')
    )
    $cmd = Get-Command python.exe -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -notlike '*WindowsApps*') { $candidates += $cmd.Source }
    $py = Get-Command py.exe -ErrorAction SilentlyContinue
    if ($py) {
        $found = & $py.Source -3.12 -c 'import sys; print(sys.executable)' 2>$null
        if ($LASTEXITCODE -eq 0) { $candidates += $found }
    }
    foreach ($candidate in $candidates) {
        if (Test-Path $candidate) {
            & $candidate -c 'import sys; sys.exit(0 if sys.version_info[:2] == (3,12) else 1)' 2>$null
            if ($LASTEXITCODE -eq 0) { return $candidate }
        }
    }
    return $null
}
try {
    Start-Transcript -Path $log -Append | Out-Null
    Write-Host 'Vide Desktop - preparing your studio' -ForegroundColor Cyan
    Refresh-Path
    $python = Find-Python
    if (-not $python) { Install-Package 'Python.Python.3.12'; $python = Find-Python }
    if (-not $python) { throw 'Python 3.12 not found after installation. Run Vide again.' }
    $nodeDir = Find-Node
    if (-not $nodeDir) { Install-Package 'OpenJS.NodeJS.LTS'; $nodeDir = Find-Node }
    if (-not $nodeDir) { throw 'Node.js 22+ and npm were not found after installation.' }
    $env:Path = "$nodeDir;$env:Path"
    if (-not (Get-Command ffmpeg.exe -ErrorAction SilentlyContinue) -or
        -not (Get-Command ffprobe.exe -ErrorAction SilentlyContinue)) {
        Install-Package 'Gyan.FFmpeg'
    }
    if (-not (Get-Command ffmpeg.exe -ErrorAction SilentlyContinue) -or
        -not (Get-Command ffprobe.exe -ErrorAction SilentlyContinue)) {
        throw 'FFmpeg or ffprobe was not found after installation.'
    }
    $vcRuntime = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64' -ErrorAction SilentlyContinue
    if ($vcRuntime.Installed -ne 1) { Install-Package 'Microsoft.VCRedist.2015+.x64' }
    $venv = Join-Path $root '.venv\Scripts\python.exe'
    $hadVenv = Test-Path -LiteralPath $venv
    if (-not (Test-Path $venv)) { & $python -m venv .venv; Check-Exit 'Python environment' }
    $electron = Join-Path $root 'node_modules\electron\dist\electron.exe'
    $stamp = Join-Path $root '.vide-ready'
    $inputs = @('backend/requirements.txt','package-lock.json','package.json','tsconfig.json','vite.config.ts','index.html','scripts/launch-windows.ps1')
    $inputs += Get-ChildItem (Join-Path $root 'src') -Recurse -File | ForEach-Object { $_.FullName }
    $fingerprint = ($inputs | ForEach-Object { (Get-FileHash $_ -Algorithm SHA256).Hash }) -join ':'
    $needsSetup = -not $hadVenv -or -not (Test-Path $stamp) -or -not (Test-Path $electron) -or -not (Test-Path 'dist/index.html')
    if (-not $needsSetup) { $needsSetup = (Get-Content $stamp -Raw).Trim() -ne $fingerprint }
    if ($needsSetup) {
        Write-Host 'First setup can take several minutes. Please keep this window open.'
        & $venv -m pip install -r backend/requirements.txt; Check-Exit 'Python dependencies'
        & npm.cmd ci; Check-Exit 'Application dependencies'
        if (-not (Test-Path $electron)) {
            & node.exe node_modules/electron/install.js; Check-Exit 'Electron download'
        }
        & npm.cmd run build; Check-Exit 'Interface build'
        Set-Content -Path $stamp -Value $fingerprint -Encoding ASCII
    }
    if (-not $FromShortcut) {
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'install-render-browser.ps1')
        if ($LASTEXITCODE -ne 0) {
            Write-Warning 'The editor can open, but video export may need to download the render browser again.'
        }
        if ($needsSetup) {
            Write-Host 'Downloading the speech recognition model...'
            $env:HF_HOME = Join-Path $env:APPDATA 'Vide\models'
            & $venv -c 'from faster_whisper.utils import download_model; download_model(''small'')'
            if ($LASTEXITCODE -ne 0) {
                Write-Warning 'The speech model will be downloaded again when you first use speech recognition.'
            }
        }
    }
    # Start Electron directly: it owns the hidden Python process and its lifetime.
    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    Start-Process -FilePath $electron -ArgumentList '.' -WorkingDirectory $root
    if (-not $FromShortcut) {
        try {
            New-VideShortcut
            Write-Host 'The Vide shortcut is ready on your desktop.'
        } catch {
            Write-Warning "Could not create the desktop shortcut: $($_.Exception.Message)"
        }
    }
    Write-Host 'Vide is opening. This window can close.' -ForegroundColor Green
    Stop-Transcript | Out-Null
    exit 0
} catch {
    Write-Host "`nVide could not start: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "Log: $log"
    if ($FromShortcut) {
        Add-Type -AssemblyName System.Windows.Forms
        [void][System.Windows.Forms.MessageBox]::Show("Vide could not start.`n$($_.Exception.Message)`n`nLog: $log", 'Vide', 'OK', 'Error')
    }
    try { Stop-Transcript | Out-Null } catch {}
    exit 1
}
