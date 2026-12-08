import React,{useEffect,useRef,useState,useMemo} from 'react';
import {createRoot} from 'react-dom/client';
import {Player,PlayerRef} from '@remotion/player';
import {Video,Project,Track,AudioClip,compositionFrames,canvasSize} from './Video';
import './style.css';
import './themes.css';
import icon from '../desktop/assets/vide.png';
import {AudioControls,AudioTracks,tracks} from './AudioEditor';
import {QueuePanel,FrameControls,TakeControls,ExportItem,Warning,syncSegment} from './Workflow';
async function api(url:string,method='GET',body?:unknown){const r=await fetch('/api'+url,{method,body:body instanceof FormData?body:body?JSON.stringify(body):undefined,headers:body&&!(body instanceof FormData)?{'Content-Type':'application/json'}:undefined});if(!r.ok)throw Error(await r.text());return r.json();}
const time=(s:number)=>`${Math.floor(s/60).toString().padStart(2,'0')}:${(s%60).toFixed(2).padStart(5,'0')}`;
const themes = {
 graphite: 'Графит',
 studio: 'Бирюза',
 midnight: 'Полночь',
 plum: 'Слива',
 forest: 'Лес',
 amber: 'Янтарь',
 paper: 'Бумага',
};
type Theme = keyof typeof themes;

function App(){
 const [p,setP]=useState<Project|null>(null),[projects,setProjects]=useState<Project[]>([]),[tab,setTab]=useState('media'),[busy,setBusy]=useState(''),[error,setError]=useState(''),[result,setResult]=useState(''),[frame,setFrame]=useState(0),[selected,setSelected]=useState(-1),[zoom,setZoom]=useState(1),[saved,setSaved]=useState(false),[confirmASR,setConfirmASR]=useState(false);
 const [audioSelected,setAudioSelected]=useState<string>(),[safeZone,setSafeZone]=useState(false),[asrClip,setAsrClip]=useState<string>();
 const [presets,setPresets]=useState<{name:string;style:Project['style']}[]>(()=>{try{return JSON.parse(localStorage.getItem('vide-caption-styles')||'[]')}catch{return []}});
 const [presetName,setPresetName]=useState('');
 const [theme,setTheme]=useState<Theme>('graphite');
 const themeModified=useRef(false);
 const themeSave=useRef<Promise<unknown>>(Promise.resolve());
 useEffect(()=>{
  api('/interface/theme').then(({theme: stored})=>{
   if(!themeModified.current && Object.prototype.hasOwnProperty.call(themes,stored))setTheme(stored);
  }).catch(()=>{});
 },[]);
 useEffect(()=>{document.documentElement.dataset.theme=theme},[theme]);
 const chooseTheme=(next:Theme)=>{
  themeModified.current=true;
  setTheme(next);
  themeSave.current=themeSave.current.then(()=>api('/interface/theme','PUT',{theme:next}))
   .catch(()=>setError('Не удалось сохранить тему интерфейса.'));
 };
 const [recovery,setRecovery]=useState<{id:string;name:string}|null>(null);
 const [batch,setBatch]=useState<{id:string;items:ExportItem[]}|null>(null);
 const [warnings,setWarnings]=useState<{project:Project;items:Warning[]}|null>(null);
 const [draftState,setDraftState]=useState<'stored'|'failed'>();
 const draftWrites=useRef<Promise<unknown>>(Promise.resolve());
 const audioInput=useRef<HTMLInputElement>(null), audioIntent=useRef<{track:Track;replace?:string;take?:boolean}>({track:'voice'});
 const player=useRef<PlayerRef>(null),upload=useRef<HTMLInputElement>(null),history=useRef<Project[]>([]),future=useRef<Project[]>([]);
 const previewProps=useMemo(()=>p?{project:p,media:`/api/projects/${p.id}/media`,safeZone}:null,[p,safeZone]);
 const edit=(next:Project)=>{if(p)history.current.push(p);future.current=[];setP(next);setSaved(false)};
 const open=(next:Project)=>{setP(next);setAudioSelected(undefined);setFrame(0);setSelected(-1);setResult('');history.current=[];future.current=[];setSaved(true)};
 const refresh=async()=>setProjects(await api('/projects'));
 useEffect(()=>{api('/recovery').then(setRecovery).catch(()=>{})},[]);
 const storeDraft=(project:Project)=>{
  const write=draftWrites.current.then(()=>api(`/projects/${project.id}/draft`,'PUT',syncSegment(project)));
  draftWrites.current=write.catch(()=>{});
  return write;
 };
 useEffect(()=>{
  setDraftState(undefined);
  if(!p||saved)return;
  let current=true;
  const timer=setTimeout(()=>{
   storeDraft(p).then(()=>{if(current)setDraftState('stored')})
    .catch(()=>{if(current)setDraftState('failed')});
  },350);
  return()=>{current=false;clearTimeout(timer)};
 },[p,saved]);
 useEffect(()=>{
  if(!p?.id)return;
  const id=p.id;
  let current=true;
  api(`/projects/${id}/queue-results`).then(items=>{if(current)setBatch({id,items})}).catch(()=>{});
  return()=>{current=false};
 },[p?.id]);
 const openWithDraft=async(id:string,restore:boolean)=>{
  if(id===p?.id&&!saved&&!restore)return;
  if(p&&p.id!==id&&!saved)await storeDraft(p);
  await draftWrites.current;
  const next=await api(`/projects/${id}`);
  const draft=await api(`/projects/${id}/draft`);
  if(draft&&(restore||window.confirm('Восстановить автоматически сохранённые правки?'))){
   open(draft);setSaved(false);
  }else open(next);
  setRecovery(null);
 };
 useEffect(()=>{refresh().catch(e=>setError(String(e)))},[]);
 useEffect(()=>{const timer=setInterval(()=>{if(player.current)setFrame(player.current.getCurrentFrame())},100);return()=>clearInterval(timer)},[]);
 const action=async(label:string,fn:()=>Promise<unknown>)=>{setBusy(label);setError('');try{await fn()}catch(e){setError(String(e))}finally{setBusy('')}};
 const save=async(project=p):Promise<Project|undefined>=>{if(project){const q=await api(`/projects/${project.id}`,'PUT',syncSegment(project));setP(q);history.current=[];future.current=[];setSaved(true);await refresh();return q}};
 const task=async(kind:string,clipId?:string,project=p)=>{if(!project)return;if(kind==='export')setResult('');const snapshot=await save(project);if(!snapshot)return;let j=await api(`/projects/${project.id}/${kind}${clipId?'?clip_id='+encodeURIComponent(clipId):''}`,'POST');while(['queued','running'].includes(j.status)){await new Promise(r=>setTimeout(r,1000));j=await api(`/jobs/${j.id}`)}if(j.status==='error')throw Error(j.error+' '+j.details);if(kind==='transcribe'){const next={...snapshot,words:j.result.words};const stored=await api(`/projects/${project.id}`,'PUT',next);history.current=[{...snapshot,revision:stored.revision}];future.current=[];setP(stored);setSaved(true);setTab('captions')}else if(kind==='align-voice'){
   const next={...snapshot,audio:[...(snapshot.audio??[]).filter(c=>c.id!==j.result.replaced),...j.result.clips]};
   const stored=await api(`/projects/${project.id}`,'PUT',next);
   history.current=[{...snapshot,revision:stored.revision}];future.current=[];setP(stored);setSaved(true);
   setAudioSelected(j.result.clips[0]?.id);await refresh();
  }else setResult(j.result.url)};
 const waitJob=async(j:any,onProgress?:(items:ExportItem[])=>void)=>{
  while(['queued','running'].includes(j.status)){
   onProgress?.(j.progress??[]);
   await new Promise(resolve=>setTimeout(resolve,750));
   j=await api(`/jobs/${j.id}`);
  }
  if(j.status==='error')throw Error(j.error+' '+j.details);
  return j.result;
 };
 const exportFullVertical=()=>action('Готовим весь ролик 9:16',async()=>{
  if(!p)return;
  setResult('');
  const result=await waitJob(await api(`/projects/${p.id}/export-full-vertical`,'POST',syncSegment(p)));
  setResult(result.url);
 });
 const runQueue=()=>action('Экспортируем очередь',async()=>{
  if(!p)return;
  const q=await save();
  if(!q)return;
  setBatch({id:q.id,items:[]});
  const updateItems=(items:ExportItem[])=>setBatch({id:q.id,items});
  const result=await waitJob(await api(`/projects/${q.id}/export-queue`,'POST'),updateItems);
  updateItems(result.items);
 });
 const inspect=()=>action('Проверяем экспорт',async()=>{
  if(!p)return;
  const result=await waitJob(await api(`/projects/${p.id}/preflight`,'POST',syncSegment(p)));
  setSafeZone(p.aspect==='vertical');
  setWarnings({project:p,items:result.warnings});
 });
 const style=(key:string,value:unknown)=>p&&edit({...p,style:{...p.style,[key]:value}});
 const seek=(seconds:number)=>{if(p)player.current?.seekTo(Math.max(0,Math.min(Math.ceil((p.end-p.start)*30)-1,Math.round((seconds-p.start)*30))))};
 const add=()=>{if(!p)return;const start=Math.min(p.end-.01,p.start+frame/30);edit({...p,words:[...p.words,{text:'Новое слово',start,end:Math.min(start+1,p.end)}]});setSelected(p.words.length);setTab('captions')};
 const importVideo=(f:File)=>action('Подготавливаем видео',async()=>{if(p&&!saved)await storeDraft(p);const form=new FormData();form.append('file',f);open(await api('/materials','POST',form));await refresh()});
 const askASR=(clip?:string)=>{
  setAsrClip(clip);
  if(p?.words.length)setConfirmASR(true);
  else action('Распознаём речь',()=>task('transcribe',clip));
 };
 const chooseAudio=(track:Track,replace?:string,take=false)=>{
  audioIntent.current={track,replace,take};audioInput.current?.click();
 };
 const importAudio=(file:File,track:Track='voice',replace?:string,take=false)=>{
  if(!p||busy)return;
  action('Подготавливаем аудио',async()=>{
   const data=new FormData();data.append('file',file);
   const asset=await api(`/projects/${p.id}/audio`,'POST',data);
   const prior=p.audio?.find(c=>c.id===replace);
   if(take&&prior){
    const original=prior.takes?.length?prior.takes:[{
     asset:prior.asset,name:prior.name,length:(await api(`/projects/${p.id}/audio/${prior.asset}/meta`)).duration,
     offset:prior.offset,duration:prior.duration,rate:prior.rate??1,
    }];
    const takes=[...original,{asset:asset.id,name:asset.name,length:asset.duration,duration:Math.min(prior.duration,asset.duration)}];
    edit({...p,audio:p.audio!.map(c=>c.id===prior.id?{...c,takes}:c)});
    return;
   }
   const start=prior?.start??Math.max(p.start,Math.min(p.end-.02,p.start+frame/30));
   const duration=Math.min(asset.duration,prior?.duration??Infinity,p.duration-start);
   if(duration<.02)throw Error('Аудиофайл слишком короткий');
   const clip:AudioClip={id:prior?.id??crypto.randomUUID(),asset:asset.id,name:asset.name,track:prior?.track??track,start,
    offset:0,duration,gain:prior?.gain??1,fade_in:Math.min(duration,prior?.fade_in??0),fade_out:Math.min(duration,prior?.fade_out??0)};
   edit({...p,audio:prior?p.audio!.map(c=>c.id===prior.id?clip:c):[...(p.audio??[]),clip]});
   setAudioSelected(clip.id);setTab('audio');
  });
 };
 const currentVoice=p?.audio?.find(c=>c.id===audioSelected&&c.track==='voice');
 const switchTake=(asset:string)=>{
  if(!p||!currentVoice)return;
  const target=currentVoice.takes?.find(t=>t.asset===asset);
  if(!target||asset===currentVoice.asset)return;
  const rate=target.rate??1,offset=target.offset??0;
  const duration=Math.min(target.duration??currentVoice.duration,(target.length-offset)/rate,p.duration-currentVoice.start);
  if(duration<=0)return;
  const takes=currentVoice.takes?.map(t=>t.asset===currentVoice.asset?{...t,offset:currentVoice.offset,duration:currentVoice.duration,rate:currentVoice.rate}:t);
  edit({...p,audio:p.audio!.map(c=>c.id===currentVoice.id?{...c,asset,name:target.name,offset,duration,rate,takes,fade_in:Math.min(c.fade_in,duration),fade_out:Math.min(c.fade_out,duration)}:c)});
 };
 const output=p?canvasSize(p):undefined;
 const audioSelection=(id:string)=>{setAudioSelected(id);setTab('audio')};
 const addMarker=()=>{
  if(!p)return;
  const name=window.prompt('Название метки','Удар');
  if(name?.trim())edit({...p,markers:[...(p.markers??[]),{time:Math.min(p.end,p.start+frame/30),name:name.trim().slice(0,100)}]});
 };
 return <div className="app"><input ref={audioInput} hidden type="file" accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.aac,.opus" onChange={e=>{
 const f=e.target.files?.[0]; const intent=audioIntent.current;e.target.value='';
 if(f)importAudio(f,intent.track,intent.replace,intent.take);
 }}/><input ref={upload} hidden type="file" accept="video/*" disabled={!!busy} onChange={e=>{const f=e.target.files?.[0];if(f)importVideo(f);e.target.value=''}}/><header><div className="brand"><img className="logo" src={icon} width="34" height="34" alt=""/>Vide</div><div className="project-title">{p?.name||'Новый проект'}{p?.active_segment&&` · ${p.segments?.find(s=>s.key===p.active_segment)?.title??''}`} <span className="save-state">{p?(saved?'✓ Сохранено':draftState==='stored'?'✓ Автокопия':draftState==='failed'?'● Автокопия не записана':'● Есть изменения'):'Локальный редактор'}</span></div><label className="theme-picker"><span>Тема</span><select aria-label="Тема интерфейса" value={theme} onChange={e=>chooseTheme(e.target.value as Theme)}>{Object.entries(themes).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label><button disabled={!p||!!busy} onClick={()=>action('Сохраняем',()=>save())}>Сохранить</button><button disabled={!p||!!busy} onClick={()=>{setTab('check');inspect()}}>Проверить</button><button className="primary" disabled={!p||!!busy} onClick={()=>action('Экспортируем MP4',()=>task('export'))}>Экспорт ↗</button></header>
 {(busy||error||result)&&<div className={'notification '+(error?'error':'')} role="status">{busy&&<><span className="spinner"/> {busy}…</>}{error}{!busy&&result&&<a href={result}>✓ Видео готово · Скачать MP4 ↗</a>}<button onClick={()=>{setError('');setResult('')}} disabled={!!busy}>×</button></div>}
 <div className="workspace"><nav>{[['media','▧','Медиа'],['captions','▤','Субтитры'],['projects','▦','Проекты'],['audio','♫','Аудио'],['queue','≡','Очередь']].map(([id,icon,label])=><button key={id} className={tab===id?'active':''} onClick={()=>setTab(id)}><span>{icon}</span>{label}</button>)}<div className="local-dot" title="Материалы хранятся локально">●<small>LOCAL</small></div></nav>
 <aside className="library"><div className="pane-title">{tab==='media'?'Материалы':tab==='captions'?'Субтитры':tab==='audio'?'Аудио':tab==='queue'?'Очередь экспорта':tab==='check'?'Проверка экспорта':'Мои проекты'}<span>{tab==='captions'?p?.words.length||0:tab==='audio'?p?.audio?.length||0:tab==='queue'?p?.segments?.length||0:tab==='check'?'':projects.length}</span></div>
 {tab==='queue'?<div className="scroll">{p?<QueuePanel p={p} busy={!!busy} edit={edit} openSegment={next=>{edit(next);setAudioSelected(undefined);setSelected(-1);player.current?.seekTo(0)}} run={runQueue} items={batch?.id===p.id?batch.items:[]} time={time}/>:<p className="muted">Сначала импортируй видео.</p>}</div>
 :tab==='check'?<div className="scroll workflow">{warnings?.project===p?<>{warnings.items.length?<ul className="workflow-results">{warnings.items.map((w,i)=><li key={i}><button onClick={()=>seek(w.time)}><strong>{time(w.time)}</strong><small>{w.message}</small></button></li>)}</ul>:<p>Проверка завершена. Предупреждений нет.</p>}</>:<p className="muted">{busy?'Проверяем текущий отрезок…':'Нажми «Проверить» для текущего монтажа.'}</p>}</div>
 :tab==='audio'?<>{tracks.map(([track,label])=><button key={track} className="import" disabled={!p||!!busy} onClick={()=>chooseAudio(track)}>＋ {label}</button>)}
 {p&&<button className="import" disabled={!p.audio?.length||!!busy} onClick={()=>action('Подбираем аудиомикс',async()=>{
   const next=await api(`/projects/${p.id}/auto-audio`,'POST',{project:p});edit({...p,audio:next.audio,duck_music:next.duck_music});
  })}>Автомикс по таймлайну</button>}
 <div className="scroll">{p?<AudioControls p={p} selected={audioSelected} setSelected={audioSelection} edit={edit} at={p.start+frame/30} disabled={!!busy}
 replace={()=>{const c=p.audio?.find(x=>x.id===audioSelected);if(c)chooseAudio(c.track,c.id)}} transcribe={()=>askASR(audioSelected)} align={()=>action('Сопоставляем голос с субтитрами',()=>task('align-voice',audioSelected))}/>:<p className="muted">Сначала импортируй видео.</p>}
 {currentVoice&&<TakeControls clip={currentVoice} busy={!!busy} add={()=>chooseAudio('voice',currentVoice.id,true)} change={switchTake} seek={()=>seek(currentVoice.start)}/>}</div></>:tab==='media' ?<><button className="import" disabled={!!busy} onClick={()=>upload.current?.click()}>＋ Импортировать видео</button>{p&&<button className="import" disabled={!!busy} onClick={exportFullVertical}>Весь ролик → 9:16</button>}<div className="dropzone" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f&&!busy)importVideo(f)}}>{p?<><video src={`/api/projects/${p.id}/media#t=0.1`} muted preload="metadata"/><strong>{p.name}</strong><small>{p.width} × {p.height} · {time(p.duration)}</small><span className="media-badge">В таймлайне ✓</span></>:<><span className="drop-icon">＋</span><strong>Перетащите видео сюда</strong><small>MP4, MOV, MKV<br/>или выберите файл выше</small></>}</div><div className="hint"><span>↳</span><p>Ваши файлы остаются<br/>на вашем компьютере.</p></div></>:tab==='projects'?<><label className="import file-label">↥ Открыть JSON<input hidden type="file" accept=".json" disabled={!!busy} onChange={e=>{const f=e.target.files?.[0];if(f)action('Открываем проект',async()=>{const q=JSON.parse(await f.text());open(await api(`/projects/${q.id}`,'PUT',q))})}}/></label><div className="scroll">{projects.map(q=><button className={'project-card '+(p?.id===q.id?'chosen':'')} key={q.id} disabled={!!busy} onClick={()=>action('Открываем проект',()=>openWithDraft(q.id,false))}><span>▧</span><div>{q.name}<small>{time(q.duration)} · {q.width} × {q.height}</small></div></button>)}{!projects.length&&<p className="muted">Здесь появятся ваши проекты.</p>}</div></>:<><button className="import" disabled={!p||!!busy} onClick={()=>askASR()}>✧ Автоматические субтитры</button><div className="caption-head"><small>ТЕКСТ И ВРЕМЯ</small><button disabled={!p||!!busy} onClick={add}>＋ Добавить</button></div><div className="scroll captions">{p?.words.map((w,i)=><div className={'caption '+(selected===i?'selected':'')} key={i} onClick={()=>{setSelected(i);seek(w.start)}}><div><small>{String(i+1).padStart(2,'0')}</small><button disabled={!!busy} aria-label="Удалить слово" onClick={e=>{e.stopPropagation();edit({...p,words:p.words.filter((_,j)=>j!==i)});setSelected(-1)}}>×</button></div><input aria-label="Текст слова" disabled={!!busy} value={w.text} onChange={e=>edit({...p,words:p.words.map((x,j)=>i===j?{...x,text:e.target.value}:x)})}/><div className="word-times">{(['start','end'] as const).map(k=><input key={k} aria-label={k==='start'?'Начало слова':'Конец слова'} type="number" step="0.01" disabled={!!busy} value={w[k]} onClick={e=>e.stopPropagation()} onChange={e=>edit({...p,words:p.words.map((x,j)=>i===j?{...x,[k]:+e.target.value}:x)})}/>)}</div></div>)}{!p?.words.length&&<div className="caption-empty">Слова появятся здесь.<p>Распознайте речь или добавьте текст вручную.</p></div>}</div></>}</aside>
 <section className="preview"><div className="pane-title">Предпросмотр<span>{output?`${output.width} × ${output.height}`:'Оригинал'}</span></div><div className="stage">{p?<Player key={p.id} ref={player} component={Video} inputProps={previewProps!} durationInFrames={compositionFrames(p)} compositionWidth={output!.width} compositionHeight={output!.height} fps={30} controls style={{width:'100%',height:'100%',maxHeight:'100%'}}/>:<div className="empty-preview"><div className="film-icon">▷</div><h1>Здесь начинается ваша история</h1><p>Добавьте видео и соберите свой первый монтаж</p><button disabled={!!busy} onClick={()=>upload.current?.click()}>Выбрать видео ↗</button></div>}</div><div className="transport"><span><b>{time(frame/30)}</b> / {time(p?p.end-p.start:0)}</span><div><button aria-label="В начало" disabled={!p} onClick={()=>player.current?.seekTo(0)}>↤</button><button aria-label="Воспроизвести или пауза" disabled={!p} onClick={()=>player.current?.toggle()}>▷ / Ⅱ</button><button aria-label="В конец" disabled={!p} onClick={()=>p&&seek(p.end)}>↦</button></div><span className="preview-note">Превью · 30 fps</span></div></section>
 <aside className="inspector"><div className="pane-title">Оформление<span>Текст</span></div><fieldset disabled={!p||!!busy}><h3>Стиль субтитров</h3><div className="templates">{[['plain','Обычный'],['highlight','Подсветка'],['box','Подложка'],['karaoke','Караоке'],['pill','Маркер'],['neon','Неон'],['pop','Пульс'],['slide','Снизу'],['reveal','По словам'],['single','Одно слово'],['impact','Акцент'],['soft','Плавно'],['cinema','Кино'],['minimal','Лаконичный'],['bold','Плотный'],['mono','Моноширинный']].map(([id,title])=><button key={id} className={'template '+(p?.style.template===id?'selected':'')} onClick={()=>style('template',id)}><div className={id}>Твои <em>слова</em></div><small>{title}</small></button>)}</div><h3>Текст</h3><label>Шрифт<select value={p?.style.font||'Arial'} onChange={e=>style('font',e.target.value)}>{['Arial','Verdana','Georgia','Courier New','Segoe UI','Tahoma','Trebuchet MS','Times New Roman','Consolas','Impact','Vide DejaVu','Vide Open Sans','Liberation Sans'].map(f=><option key={f}>{f}</option>)}</select></label><div className="two-cols"><label>Размер<input type="number" min="12" max="160" value={p?.style.size||52} onChange={e=>style('size',+e.target.value)}/></label><label>Обводка<input type="number" min="0" max="10" value={p?.style.stroke??2} onChange={e=>style('stroke',+e.target.value)}/></label></div>{(['color','accent'] as const).map((k,i)=><label className="color-row" key={k}>{i?'Подсветка':'Цвет текста'}<div><code>{p?.style[k]||'#ffffff'}</code><input type="color" value={p?.style[k]||'#ffffff'} onChange={e=>style(k,e.target.value)}/></div></label>)}<h3>Анимация</h3>
 {([['enter','Появление',[['legacy','Из шаблона'],['none','Сразу'],['fade','Проявление'],['rise','Снизу'],['zoom','Увеличение']]],
 ['emphasis','Активное слово',[['legacy','Из шаблона'],['none','Без акцента'],['color','Цвет'],['pill','Маркер'],['scale','Увеличение']]],
 ['exit','Исчезновение',[['none','Сразу'],['fade','Затухание'],['drop','Вниз'],['zoom','Уменьшение']]]] as const).map(([field,label,options])=>
 <label key={field}>{label}<select value={p?.style[field]??(field==='exit'?'none':'legacy')} onChange={e=>style(field,e.target.value)}>{options.map(([id,n])=><option key={id} value={id}>{n}</option>)}</select></label>)}
 <label>Длительность перехода <input type="range" min=".08" max="1" step=".02" value={p?.style.animation??.2} onChange={e=>style('animation',+e.target.value)}/></label>
 <div className="preset-controls"><input placeholder="Имя своего шаблона" value={presetName} onChange={e=>setPresetName(e.target.value)}/>
 <button disabled={!presetName.trim()} onClick={()=>{if(!p)return;const name=presetName.trim();
 const items=[...presets.filter(t=>t.name!==name),{name,style:{...p.style}}];setPresets(items);localStorage.setItem('vide-caption-styles',JSON.stringify(items));setPresetName('')}}>Сохранить шаблон</button>
 {!!presets.length&&<select aria-label="Свои шаблоны" value="" onChange={e=>{const s=presets.find(t=>t.name===e.target.value);if(p&&s)edit({...p,style:{...s.style}})}}><option value="">Применить свой шаблон</option>{presets.map(t=><option key={t.name}>{t.name}</option>)}</select>}</div>
 <h3>Кадр</h3><label>Формат<select aria-label="Формат кадра" value={p?.aspect??'source'} onChange={e=>p&&edit({...p,aspect:e.target.value as 'source'|'vertical'})}><option value="source">Исходный</option><option value="vertical">9:16 · 1080 × 1920</option></select></label>
 {p?.aspect==='vertical'&&<label>Фон<select value={p.background??'black'} onChange={e=>edit({...p,background:e.target.value as 'black'|'blur'})}><option value="black">Чёрный</option><option value="blur">Размытое видео</option></select></label>}
 {p?.aspect==='vertical'&&<FrameControls p={p} at={p.start+frame/30} edit={edit} seek={seek} time={time}/>}
 <label className="safe-zone"><input type="checkbox" checked={safeZone} onChange={e=>setSafeZone(e.target.checked)}/> Безопасная зона в превью</label>
 <h3>Концовка</h3><label>Надпись<input maxLength={200} placeholder="Продолжение в части 3" value={p?.outro?.text??''} onChange={e=>p&&edit({...p,outro:{duration:p.outro?.duration??2.4,text:e.target.value}})}/></label>
 <label>Длительность, с<input type="number" step=".1" min=".5" max="8" value={p?.outro?.duration??2.4} onChange={e=>{const n=e.target.valueAsNumber;if(p&&n>=.5&&n<=8)edit({...p,outro:{text:p.outro?.text??'',duration:n}})}}/></label><h3>Положение</h3><label className="position-label">По вертикали <span>{p?.style.position||82}%</span><input aria-label="Положение субтитров" type="range" min="5" max="95" value={p?.style.position||82} onChange={e=>style('position',+e.target.value)}/></label><div className="positions">{[20,50,82].map((n,i)=><button key={n} onClick={()=>style('position',n)}>{['Сверху','Центр','Снизу'][i]}</button>)}</div></fieldset><div className="inspector-footer">✧ Один стиль для всех субтитров</div></aside></div>
 <section className="timeline"><div className="timeline-toolbar"><div className="tools"><button title="Отменить" disabled={!history.current.length||!!busy} onClick={()=>{if(p){future.current.push(p);setP(history.current.pop()!);setSaved(false)}}}>↶</button><button title="Повторить" disabled={!future.current.length||!!busy} onClick={()=>{if(p){history.current.push(p);setP(future.current.pop()!);setSaved(false)}}}>↷</button><i/><button disabled={!p||!!busy} onClick={add}>T＋</button><button disabled={!p||!!busy} onClick={addMarker}>＋ Метка</button><small>Таймлайн</small></div><div className="zoom">−<input aria-label="Масштаб таймлайна" type="range" min="1" max="6" step=".25" value={zoom} onChange={e=>setZoom(+e.target.value)}/>＋</div></div><div className="tracks"><div className="track-labels"><span>Время</span><span>▧ Видео</span><span>T Субтитры</span>{tracks.map(([k,label])=><span key={k}>♫ {label}</span>)}</div><div className="track-scroll"><div className="track-content" style={{width:`${zoom*100}%`}}><div className="ruler" onClick={e=>{if(p){const r=e.currentTarget.getBoundingClientRect();seek((e.clientX-r.left)/r.width*p.duration)}}}>{Array.from({length:11},(_,i)=><span key={i}>{time((p?.duration||60)*i/10)}</span>)}</div><div className="video-track">{p?<div className="clip" style={{left:`${p.start/p.duration*100}%`,width:`${(p.end-p.start)/p.duration*100}%`}} onClick={e=>{const r=e.currentTarget.getBoundingClientRect();seek(p.start+(e.clientX-r.left)/r.width*(p.end-p.start))}}><span>▧ {p.name}</span><div className="clip-pattern"/></div>:<div className="track-placeholder">Импортируйте видео, чтобы начать монтаж</div>}</div><div className="subtitle-track">{p?.words.map((w,i)=><button key={i} title={w.text} className={selected===i?'selected':''} style={{left:`${w.start/p.duration*100}%`,width:`${(w.end-w.start)/p.duration*100}%`}} onClick={()=>{setSelected(i);setTab('captions');seek(w.start)}}>{w.text}</button>)}</div>{p&&<AudioTracks p={p} selected={audioSelected} setSelected={audioSelection} edit={edit} seek={seek} importFile={importAudio} disabled={!!busy}/>}
 {p?.markers?.map((m,i)=><button key={i} className="timeline-marker" style={{left:`${m.time/p.duration*100}%`}} title={m.name+' · правый клик для удаления'}
 onClick={()=>seek(m.time)} onContextMenu={e=>{e.preventDefault();if(!busy)edit({...p,markers:p.markers!.filter((_,j)=>i!==j)})}}>◆</button>)}
 {p&&<div className="playhead" style={{left:`${(p.start+frame/30)/p.duration*100}%`}}><span/></div>}</div></div></div><div className="timeline-footer">{p?<><span>Обрезка исходника</span>{(['start','end'] as const).map(k=><label key={k}>{k==='start'?'Вход':'Выход'}<input aria-label={k==='start'?'Начало обрезки':'Конец обрезки'} type="number" step=".01" disabled={!!busy} value={p[k]} onChange={e=>{const n=+e.target.value;if(k==='start'?n>=0&&n<p.end:n>p.start&&n<=p.duration)edit({...p,[k]:n})}}/><input aria-label={k==='start'?'Ползунок начала':'Ползунок конца'} type="range" min="0" max={p.duration} step=".01" disabled={!!busy} value={p[k]} onChange={e=>{const n=+e.target.value;if(k==='start'?n<p.end:n>p.start)edit({...p,[k]:n})}}/></label>)}<span className="duration">Длительность {time(p.end-p.start)}</span><button disabled={!!busy} onClick={()=>action('Сохраняем JSON',async()=>{await save();window.location.href=`/api/projects/${p.id}/json`})}>↓ JSON</button></>:<span>Локальные проекты · MP4 / H.264 · Без облачной загрузки</span>}</div></section>
 {recovery&&!p&&<div className="recovery-banner" role="status"><span>Есть автосохранение: {recovery.name}</span><button disabled={!!busy} onClick={()=>action('Восстанавливаем правки',()=>openWithDraft(recovery.id,true))}>Восстановить</button><button aria-label="Закрыть подсказку" onClick={()=>setRecovery(null)}>×</button></div>}
 {confirmASR&&<div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true"><h2>Распознать речь заново?</h2><p>Текущие субтитры будут заменены. После распознавания замену можно отменить кнопкой ↶.</p><div><button onClick={()=>setConfirmASR(false)}>Отмена</button><button className="primary" onClick={()=>{setConfirmASR(false);action('Распознаём речь',()=>task('transcribe',asrClip))}}>Распознать</button></div></div></div>}</div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
