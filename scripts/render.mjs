import {bundle} from '@remotion/bundler';
import {selectComposition,renderMedia,renderStill} from '@remotion/renderer';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {existsSync,readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';

const project=JSON.parse(await readFile(process.argv[2],'utf8'));
const media=new URL(`/api/projects/${project.id}/media`,process.env.VIDE_ORIGIN||'http://127.0.0.1:8765');
if(process.env.VIDE_TOKEN)media.searchParams.set('token',process.env.VIDE_TOKEN);
const inputProps={project,media:media.href};
const packaged=process.env.VIDE_ROOT && path.join(process.env.VIDE_ROOT,'remotion-bundle');
const scratch=packaged && existsSync(packaged) ? undefined : await mkdtemp(path.join(tmpdir(),'vide-render-'));
function resolveBrowser(){
 const configured=process.env.REMOTION_BROWSER_EXECUTABLE;
 if(configured)return configured;
 if(process.platform!=='win32'||!process.env.LOCALAPPDATA)return undefined;
 const installer=path.resolve('scripts/install-render-browser.ps1');
 if(!existsSync(installer))return undefined;
 const version=readFileSync(new URL('./render-browser-version.txt',import.meta.url),'utf8').trim();
 const browser=path.join(process.env.LOCALAPPDATA,'Vide','renderer',version,'chrome-headless-shell-win64','chrome-headless-shell.exe');
 if(!existsSync(browser)){
  execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',installer],{windowsHide:true,stdio:'inherit'});
 }
 return browser;
}
try {
 const browserExecutable=resolveBrowser();
 const serveUrl=scratch ? await bundle({entryPoint:path.resolve('src/remotion.tsx'),outDir:scratch}) : packaged;
 const composition=await selectComposition({serveUrl,id:'Vide',inputProps,browserExecutable});
 if(process.argv[4]==='still'){
  await renderStill({composition,serveUrl,inputProps,output:process.argv[3],frame:Number(process.argv[5]),imageFormat:'png',browserExecutable});
 }else await renderMedia({composition,serveUrl,inputProps,codec:'h264',outputLocation:process.argv[3],browserExecutable,concurrency:2,pixelFormat:'yuv420p'});
} finally {
 if(scratch)await rm(scratch,{recursive:true,force:true});
}
