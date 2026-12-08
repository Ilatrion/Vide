"""One-command setup and local launch for Windows/Linux."""
import os, sys, subprocess, shutil, venv, webbrowser
from pathlib import Path
root=Path(__file__).resolve().parents[1]; os.chdir(root)
for tool in ('node','npm','ffmpeg','ffprobe'):
    if not shutil.which(tool): sys.exit(f'Установите {tool} и добавьте в PATH. См. README.md')
env=root/'.venv'
if not env.exists(): venv.create(env,with_pip=True)
python=env/('Scripts/python.exe' if os.name=='nt' else 'bin/python')
npm=shutil.which('npm')
subprocess.check_call([str(python),'-m','pip','install','-r','backend/requirements.txt'])
subprocess.check_call([npm,'ci' if (root/'package-lock.json').exists() else 'install'])
subprocess.check_call([npm,'run','build'])
webbrowser.open('http://127.0.0.1:8765')
subprocess.call([str(python),'-m','uvicorn','backend.app:app','--host','127.0.0.1','--port','8765'])
