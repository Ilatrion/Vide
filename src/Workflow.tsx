import React from 'react';
import {AudioClip, Edit, FramePoint, Project, Segment, framingAt} from './Video';

export type ExportItem={title:string;url?:string;error?:string};
export type Warning={time:number;message:string};

export function snapshot(p:Project):Edit {
 const {start,end,words,style,audio,source_gain,duck_music,markers,outro,aspect,background,framing}=p;
 return {start,end,words,style,audio,source_gain,duck_music,markers,outro,aspect,background,framing};
}

export function syncSegment(p:Project): Project {
 if(!p.active_segment)return p;
 return {...p,segments:p.segments?.map(s=>s.key===p.active_segment?{...s,...snapshot(p)}:s)};
}

export function QueuePanel({p,busy,edit,openSegment,run,items,time}:{
 p:Project;busy:boolean;edit:(p:Project)=>void;openSegment:(p:Project)=>void;run:()=>void;
 items:ExportItem[];time:(t:number)=>string;
}){
 const segments=syncSegment(p).segments??[];
 const add=()=>{
  const title=window.prompt('Название отрезка',`Часть ${segments.length+1}`)?.trim();
  if(!title)return;
  const key=crypto.randomUUID();
  edit({...p,active_segment:key,segments:[...segments,{...snapshot(p),key,title:title.slice(0,100)}]});
 };
 const select=(segment:Segment)=>{
  if(segment.key===p.active_segment)return;
  const {key,title,...view}=segment;
  openSegment({...p,...view,active_segment:key,segments});
 };
 const rename=(segment:Segment)=>{
  const title=window.prompt('Название отрезка',segment.title)?.trim();
  if(title)edit({...p,segments:segments.map(s=>s.key===segment.key?{...s,title:title.slice(0,100)}:s)});
 };
 return <fieldset className="workflow" disabled={busy}>
  <p className="muted">Укажи вход и выход на таймлайне и добавь отрезок. Чтобы разметить следующий, сначала нажми «Новый отрезок».</p>
  <div className="workflow-actions">
   {p.active_segment&&<button onClick={()=>edit({...syncSegment(p),active_segment:null})}>Новый отрезок</button>}
   <button onClick={add} disabled={!!p.active_segment||segments.length>=50}>Добавить в очередь</button>
  </div>
  {segments.map(s=><div className="workflow-row" key={s.key}>
   <button className={p.active_segment===s.key?'selected':''} aria-pressed={p.active_segment===s.key} onClick={()=>select(s)}>
    {s.title}<small>{time(s.start)} – {time(s.end)}</small>
   </button>
   <button aria-label={`Переименовать ${s.title}`} onClick={()=>rename(s)}>✎</button>
   <button aria-label={`Убрать ${s.title}`} onClick={()=>edit({...p,active_segment:p.active_segment===s.key?null:p.active_segment,segments:segments.filter(x=>x.key!==s.key)})}>×</button>
  </div>)}
  <button className="primary" disabled={!segments.length} onClick={run}>Экспортировать все</button>
  {!!items.length&&<ul className="workflow-results">{items.map((item,i)=><li key={i}>
    {item.url?<a href={item.url}>Скачать {item.title}.mp4</a>:<><strong>{item.title}</strong><small>{item.error}</small></>}
  </li>)}</ul>}
 </fieldset>;
}

export function FrameControls({p,at,edit,seek,time}:{
 p:Project;at:number;edit:(p:Project)=>void;seek:(s:number)=>void;time:(s:number)=>string;
}){
 const points=p.framing??[];
 const stamp=Math.min(p.end,Math.max(p.start,Math.round(at*30)/30));
 const point=framingAt(points,stamp);
 const selected=points.find(f=>Math.abs(f.time-stamp)<.017);
 const write=(value:FramePoint)=>{
  const next=points.filter(f=>f!==selected);
  if(!selected&&next.length>=100)return;
  edit({...p,framing:[...next,value].sort((a,b)=>a.time-b.time)});
 };
 return <div className="frame-tools">
  <h3>Движение кадра</h3>
  <p className="muted">Поставь курсор на нужный момент. 0 — весь кадр, 100 — заполнение по экрану.</p>
  <button onClick={()=>write({...point,time:stamp})} disabled={!!selected||points.length>=100}>＋ Точка кадра</button>
  {selected&&<>
   <label>Масштаб · {Math.round(selected.zoom*100)}<input type="range" min="0" max="2" step=".01" value={selected.zoom} onChange={e=>write({...selected,zoom:e.target.valueAsNumber})}/></label>
   <label>По горизонтали<input type="range" min="0" max="1" step=".01" value={selected.x} onChange={e=>write({...selected,x:e.target.valueAsNumber})}/></label>
   <label>По вертикали<input type="range" min="0" max="1" step=".01" value={selected.y} onChange={e=>write({...selected,y:e.target.valueAsNumber})}/></label>
   <button onClick={()=>edit({...p,framing:points.filter(x=>x!==selected)})}>Удалить точку</button>
  </>}
  <div className="frame-points">{points.filter(f=>f.time>=p.start&&f.time<p.end).map(f=><button key={f.time} aria-pressed={f===selected} onClick={()=>seek(f.time)}>{time(f.time)}</button>)}</div>
 </div>;
}

export function TakeControls({clip,add,change,seek,busy}:{
 clip:AudioClip;add:()=>void;change:(asset:string)=>void;seek:()=>void;busy:boolean;
}){
 const takes=clip.takes??[];
 return <fieldset className="workflow take-controls" disabled={busy}>
  <h3>Дубли озвучки</h3>
  <button disabled={takes.length>=12} onClick={add}>＋ Добавить дубль</button>
  {takes.length>1&&<>
   <label>Активный дубль<select aria-label="Активный дубль" value={clip.asset} onChange={e=>change(e.target.value)}>
    {takes.map((take,i)=><option key={take.asset} value={take.asset}>{i+1}. {take.name}</option>)}
   </select></label>
   <button onClick={seek}>К началу реплики</button>
  </>}
 </fieldset>;
}
