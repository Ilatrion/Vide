"""Private desktop engine; random loopback port and parent-controlled lifecycle."""
import os, socket, json
from pathlib import Path
import uvicorn
from app import app
sock=socket.socket()
sock.bind(('127.0.0.1',0))
port=sock.getsockname()[1]
os.environ['VIDE_ORIGIN']=f'http://127.0.0.1:{port}'
class DesktopServer(uvicorn.Server):
    async def startup(self, sockets=None):
        await super().startup(sockets=sockets)
        Path(os.environ['VIDE_READY']).write_text(json.dumps({'port':port}))
DesktopServer(uvicorn.Config(app,log_level='info')).run(sockets=[sock])
