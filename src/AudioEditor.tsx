import React, {useEffect, useRef, useState} from 'react';
import {AudioClip, audioSource, Project, Track} from './Video';

export const tracks: [Track, string][] = [['voice', 'Голос'], ['music', 'Музыка'], ['effects', 'Эффекты']];
type Meta = {id:string; name:string; duration:number};
const peaksCache = new Map<string, Promise<Float32Array>>();
function loadPeaks(url:string){
 const cached=peaksCache.get(url);
 if(cached)return cached;
 const task=(async()=>{
  const response=await fetch(url);
  if(!response.ok)throw Error('Аудиофайл недоступен');
  const bytes=await response.arrayBuffer();
  const context=new AudioContext();
  try{
   const audio=await context.decodeAudioData(bytes);
   const count=Math.max(1,Math.min(4096,Math.ceil(audio.duration*45)));
   const peaks=new Float32Array(count);
   for(let c=0;c<audio.numberOfChannels;c++){
    const data=audio.getChannelData(c);
    for(let i=0;i<data.length;i++){
     const bucket=Math.min(count-1,Math.floor(i*count/data.length));
     peaks[bucket]=Math.max(peaks[bucket],Math.abs(data[i]));
    }
   }
   return peaks;
  }finally{await context.close()}
 })().catch(error=>{peaksCache.delete(url);throw error});
 peaksCache.set(url,task);
 return task;
}

function Waveform({url,clip,length}:{url:string;clip:AudioClip;length:number}){
 const ref=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
  let dead=false;
  loadPeaks(url).then(peaks=>{
   if(dead||!ref.current)return;
   const ctx=ref.current.getContext('2d');
   if(!ctx)return;
   ctx.clearRect(0,0,320,34);ctx.fillStyle='#f0f0f0';
   for(let i=0;i<320;i+=2){
    const t=(clip.offset+clip.duration*(clip.rate??1)*i/320)/Math.max(length,.01);
    const peak=peaks[Math.min(peaks.length-1,Math.floor(t*peaks.length))];
    const h=Math.max(1,peak*32);
    ctx.fillRect(i,(34-h)/2,1.3,h);
   }
  }).catch(()=>{});
  return()=>{dead=true};
 },[url,clip.offset,clip.duration,length]);
 return <canvas aria-hidden width={320} height={34} ref={ref}/>;
}

type Shared={p:Project; selected?:string; edit:(p:Project)=>void; setSelected:(id:string)=>void};
export function AudioTracks({p,selected,edit,setSelected,seek,importFile,disabled}:Shared&{
 seek:(time:number)=>void;importFile:(file:File,track:Track)=>void;disabled:boolean
}){
 const [lengths,setLengths]=useState<Record<string,number>>({});
 const [drag,setDrag]=useState<{id:string;start:number}>();
 const media=`/api/projects/${p.id}/media`;
 useEffect(()=>{
  const assets=[...new Set((p.audio??[]).map(c=>c.asset))].filter(id=>lengths[id]===undefined);
  if(!assets.length)return;
  let cancelled=false;
  Promise.all(assets.map(async id=>{
   const r=await fetch(audioSource(media,id)+'/meta');
   return [id,r.ok?((await r.json()) as Meta).duration:0] as const;
  })).then(pairs=>{if(!cancelled)setLengths(old=>({...old,...Object.fromEntries(pairs)}))}).catch(()=>{});
  return()=>{cancelled=true};
 },[p.audio,media,lengths]);
 return <>{tracks.map(([track,label])=><div className={`audio-track ${track}`} key={track} aria-label={label}
 onDragOver={e=>{if(!disabled)e.preventDefault()}} onDrop={e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f&&!disabled)importFile(f,track)}}>
 {(p.audio??[]).filter(c=>c.track===track).map(c=><button type="button" className={`audio-clip ${selected===c.id?'selected':''}`} key={c.id}
 style={{left:`${(drag?.id===c.id?drag.start:c.start)/p.duration*100}%`,width:`${c.duration/p.duration*100}%`}}
 title={c.name} disabled={disabled}
 onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);e.currentTarget.dataset.x=String(e.clientX);setSelected(c.id)}}
 onPointerMove={e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))return;const delta=e.clientX-Number(e.currentTarget.dataset.x);if(Math.abs(delta)<3&&!drag)return;
  const width=e.currentTarget.parentElement!.getBoundingClientRect().width;
  setDrag({id:c.id,start:Math.min(Math.max(0,c.start+delta/width*p.duration),Math.max(0,p.duration-c.duration))});
 }}
 onPointerUp={()=>{if(drag?.id===c.id)edit({...p,audio:p.audio!.map(item=>item.id===c.id?{...item,start:drag.start}:item)});else seek(c.start);setDrag(undefined)}}
 onPointerCancel={()=>setDrag(undefined)} onClick={e=>{if(e.detail===0){setSelected(c.id);seek(c.start)}}}>
 <Waveform url={audioSource(media,c.asset)} clip={c} length={lengths[c.asset]||c.offset+c.duration}/><span>{c.name}</span>
 </button>)}</div>)}</>;
}

export function AudioControls({p,selected,edit,at,replace,transcribe,align,disabled}:Shared&{
 at:number;replace:()=>void;transcribe:()=>void;align:()=>void;disabled:boolean
}){
 const clip=p.audio?.find(c=>c.id===selected);
 const [assetLength,setAssetLength]=useState<number>();
 const asset=clip?.asset;
 useEffect(()=>{
  let cancelled=false;setAssetLength(undefined);
  if(asset)fetch(`/api/projects/${p.id}/audio/${asset}/meta`).then(r=>r.ok?r.json():undefined).then((m?:Meta)=>{if(!cancelled)setAssetLength(m?.duration)}).catch(()=>{});
  return()=>{cancelled=true};
 },[asset,p.id]);
 const change=(patch:Partial<AudioClip>)=>{
  if(!clip)return;
  const next={...clip,...patch};
  const maxDuration=Math.min(p.duration-next.start,((assetLength??clip.offset+clip.duration*(clip.rate??1))-next.offset)/(next.rate??1));
  if(maxDuration<.02)return;
  next.duration=Math.min(next.duration,maxDuration);
  next.fade_in=Math.min(next.fade_in,next.duration);
  next.fade_out=Math.min(next.fade_out,next.duration);
  edit({...p,audio:p.audio!.map(c=>c.id===clip.id?next:c)});
 };
 return <fieldset disabled={disabled} className="audio-controls">
 <label>Громкость исходного видео <input aria-label="Громкость исходного видео" type="range" min="0" max="2" step=".01" value={p.source_gain??1} onChange={e=>edit({...p,source_gain:+e.target.value})}/></label>
 {!clip?<p className="muted">Выбери аудиоклип на таймлайне.</p>:<>
 <p className="audio-name">{clip.name}</p>
 <label>Дорожка <select value={clip.track} onChange={e=>change({track:e.target.value as Track})}>{tracks.map(([t,l])=><option key={t} value={t}>{l}</option>)}</select></label>
 <div className="two-cols">{([
  ['start','На таймлайне',0,p.duration-.02],['offset','Вход в файле',0,(assetLength??clip.offset+clip.duration)-.02],
  ['duration','Длительность',.02,p.duration],['gain','Громкость',0,2],
  ['fade_in','Нарастание',0,clip.duration],['fade_out','Затухание',0,clip.duration]
 ] as const).map(([field,label,min,max])=><label key={field}>{label}<input type="number" step=".01" min={min} max={max} value={+clip[field].toFixed(3)}
 onChange={e=>{const value=e.target.valueAsNumber;if(Number.isFinite(value)&&value>=min&&value<=max)change({[field]:value})}}/></label>)}</div>
 <div className="audio-actions"><button onClick={replace}>Заменить дубль</button>
 <button disabled={at<=clip.start+.02||at>=clip.start+clip.duration-.02} onClick={()=>{
  const first=at-clip.start;
  const splitTakes=(right:boolean)=>clip.takes?.flatMap(take=>{
   const active=take.asset===clip.asset;
   const rate=active?clip.rate??1:take.rate??1;
   const offset=active?clip.offset:take.offset??0;
   const duration=active?clip.duration:Math.min(take.duration??clip.duration,(take.length-offset)/rate);
   const length=right?duration-first:Math.min(first,duration);
   return length<=0?[]:[{...take,rate,offset:offset+(right?first*rate:0),duration:length}];
  });
  edit({...p,audio:p.audio!.flatMap(c=>c.id===clip.id?[
   {...c,duration:first,fade_out:0,fade_in:Math.min(first,c.fade_in),takes:splitTakes(false)},
   {...c,id:crypto.randomUUID(),start:at,offset:c.offset+first*(c.rate??1),duration:c.duration-first,fade_in:0,fade_out:Math.min(c.duration-first,c.fade_out),takes:splitTakes(true)}
  ]:[c])});
 }}>Разрезать</button>
 <button onClick={transcribe}>Субтитры из клипа</button>
 {clip.track==='voice'&&<button disabled={!p.words.length} onClick={align}>Подогнать голос по субтитрам</button>}
 <button onClick={()=>edit({...p,audio:p.audio!.filter(c=>c.id!==clip.id)})}>Убрать с таймлайна</button></div>
 </>}</fieldset>;
}
