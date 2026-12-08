const {app,BrowserWindow,dialog,session}=require('electron');
const {spawn}=require('node:child_process');
const path=require('node:path');
const fs=require('node:fs');
const crypto=require('node:crypto');
let child,window,closing=false;
const token=crypto.randomBytes(32).toString('hex');
if(!app.requestSingleInstanceLock()){app.quit();}else{
app.on('second-instance',()=>{if(window){if(window.isMinimized())window.restore();window.focus()}});
app.whenReady().then(start).catch(e=>{dialog.showErrorBox('Vide — ошибка запуска',String(e));app.quit()});
}
async function start(){
 app.setAppUserModelId('studio.vide.desktop');
 const icon=app.isPackaged?path.join(process.resourcesPath,'vide.png'):path.join(__dirname,'assets','vide.png');
 const root=app.isPackaged?path.join(process.resourcesPath,'engine'):path.resolve(__dirname,'..');
 const data=path.join(app.getPath('userData'),'projects');fs.mkdirSync(data,{recursive:true});
 const log=fs.createWriteStream(path.join(app.getPath('userData'),'engine.log'),{flags:'a'});
 const ready=path.join(app.getPath('userData'),'ready-'+process.pid+'.json');
 const exe=app.isPackaged?path.join(root,'backend','vide-engine.exe'):path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
 const args=app.isPackaged?[]:[path.join(root,'backend/desktop_entry.py')];
 const env={...process.env,VIDE_ROOT:root,VIDE_DATA:data,VIDE_READY:ready,VIDE_TOKEN:token,VIDE_NODE:process.execPath,ELECTRON_RUN_AS_NODE:'1',PATH:path.join(root,'bin')+path.delimiter+process.env.PATH,HF_HOME:path.join(app.getPath('userData'),'models')};
 if(app.isPackaged)env.REMOTION_BROWSER_EXECUTABLE=path.join(root,'browser','chrome-win64','chrome.exe');
 child=spawn(exe,args,{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 let failure;child.on('error',e=>failure=e);child.stdout.pipe(log);child.stderr.pipe(log);
 child.on('exit',code=>{failure=Error(`Движок завершился (${code}). Журнал: ${log.path}`);if(window&&!closing){dialog.showErrorBox('Vide',failure.message);app.quit()}});
 window=new BrowserWindow({width:1500,height:950,minWidth:1000,minHeight:720,backgroundColor:'#151515',title:'Vide',icon,autoHideMenuBar:true,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
 await window.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<body style="background:#151515;color:#f0f0f0;font:20px Arial;display:grid;place-items:center;height:90vh"><div>Vide<br><small style="color:#aaa">Запускаем видеостудию…</small></div></body>'));
 const deadline=Date.now()+60000;let port;
 while(Date.now()<deadline){if(failure)throw failure;if(fs.existsSync(ready)){port=JSON.parse(fs.readFileSync(ready,'utf8')).port;fs.unlinkSync(ready);break}await new Promise(r=>setTimeout(r,150))}
 if(!port)throw Error('Движок не запустился за 60 секунд. Журнал: '+log.path);
 const origin=`http://127.0.0.1:${port}`;
 session.defaultSession.webRequest.onBeforeSendHeaders({urls:[origin+'/*']},(details,callback)=>callback({requestHeaders:{...details.requestHeaders,'X-Vide-Token':token}}));
 session.defaultSession.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
 session.defaultSession.on('will-download',(_event,item)=>item.setSaveDialogOptions({title:'Сохранить файл Vide',defaultPath:path.join(app.getPath('downloads'),item.getFilename())}));
 window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 window.webContents.on('will-navigate',(e,url)=>{if(!url.startsWith(origin+'/'))e.preventDefault()});
 await window.loadURL(origin);
 window.on('close',e=>{if(closing)return;const choice=dialog.showMessageBoxSync(window,{type:'question',buttons:['Остаться','Закрыть'],defaultId:0,cancelId:0,title:'Закрыть Vide?',message:'Сохраните проект перед выходом. Незавершённые задачи будут остановлены.'});if(choice===0)e.preventDefault()});
}
app.on('before-quit',()=>{closing=true;if(child){if(process.platform==='win32')spawn('taskkill',['/pid',String(child.pid),'/T','/F'],{windowsHide:true});else child.kill()}});
app.on('window-all-closed',()=>app.quit());
