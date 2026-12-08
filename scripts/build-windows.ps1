$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
function Check { if ($LASTEXITCODE -ne 0) { throw "Сборка остановлена: код $LASTEXITCODE" } }
py -3.12 -m venv .venv; Check
& .venv/Scripts/python -m pip install -r backend/requirements.txt pyinstaller==6.14.2; Check
npm ci; Check
npm run build; Check
New-Item -ItemType Directory -Force desktop-stage/bin,desktop-stage/scripts,desktop-stage/browser | Out-Null
node scripts/bundle.mjs; Check
& .venv/Scripts/python -m PyInstaller --noconfirm --clean --onedir --name vide-engine --distpath desktop-stage --collect-all faster_whisper --collect-all ctranslate2 --collect-all tokenizers --collect-all onnxruntime --collect-all av --collect-all uvicorn backend/desktop_entry.py; Check
if (Test-Path desktop-stage/backend) { Remove-Item -Recurse -Force desktop-stage/backend }
Move-Item desktop-stage/vide-engine desktop-stage/backend
Copy-Item -Recurse -Force dist desktop-stage/dist
Copy-Item scripts/render.mjs desktop-stage/scripts/render.mjs
Copy-Item package.json,package-lock.json desktop-stage/
Push-Location desktop-stage
npm ci --omit=dev; Check
Pop-Location
Copy-Item (Get-Command ffmpeg.exe).Source desktop-stage/bin/ffmpeg.exe
Copy-Item (Get-Command ffprobe.exe).Source desktop-stage/bin/ffprobe.exe
# Chrome for Testing, fixed version; bundled for offline exports.
Invoke-WebRequest 'https://storage.googleapis.com/chrome-for-testing-public/131.0.6778.204/win64/chrome-win64.zip' -OutFile desktop-stage/chrome.zip
Expand-Archive desktop-stage/chrome.zip desktop-stage/browser -Force
Remove-Item desktop-stage/chrome.zip
npx electron-builder --win --x64; Check
