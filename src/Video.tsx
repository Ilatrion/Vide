import React from 'react';
import "./fonts.css";
import {AbsoluteFill,OffthreadVideo,Audio,Sequence,Freeze,useCurrentFrame,useVideoConfig} from 'remotion';
export type Word={text:string;start:number;end:number};
export type Track = 'voice' | 'music' | 'effects';
export type Take = {asset:string;name:string;length:number;offset?:number;duration?:number;rate?:number};
export type FramePoint = {time:number;x:number;y:number;zoom:number};
export type AudioClip = {
 id:string; asset:string; name:string; track:Track; start:number; offset:number;
 duration:number; gain:number; fade_in:number; fade_out:number;rate?:number;takes?:Take[];
};
export type Edit = {
 start:number;end:number;words:Word[];
 style:{template:string;font:string;size:number;color:string;accent:string;stroke:number;position:number;
  enter?:string;exit?:string;emphasis?:string;animation?:number};
 audio?:AudioClip[];source_gain?:number;duck_music?:boolean;markers?:{time:number;name:string}[];
 outro?:{text:string;duration:number};aspect?:"source"|"vertical";background?:"black"|"blur";framing?:FramePoint[];
};
export type Segment = Edit & {key:string;title:string};
export type Project = Edit & {
 revision:number;version:number;id:string;name:string;duration:number;width:number;height:number;
 segments?:Segment[];active_segment?:string|null;
};
export const canvasSize=(p:Project)=>p.aspect==="vertical"?{width:1080,height:1920}:{width:p.width,height:p.height};
export function compositionFrames(p:Project,fps=30){
 return Math.max(1,Math.ceil((p.end-p.start)*fps))+(p.outro?.text.trim()?Math.round(p.outro.duration*fps):0);
}
export function audioSource(media:string,asset:string){
 return media.replace(/\/media(?=\?|$)/,`/audio/${asset}`);
}
const clamp=(x:number)=>Math.max(0,Math.min(1,x));
export function framingAt(points: FramePoint[], time: number): FramePoint {
 const right=points.findIndex(point=>point.time>time);
 if(right===0)return points[0];
 if(right===-1)return points[points.length-1]??{time,x:.5,y:.5,zoom:0};
 const a=points[right-1],b=points[right];
 const linear=clamp((time-a.time)/(b.time-a.time));
 const t=linear*linear*(3-2*linear);
 return {time,x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,zoom:a.zoom+(b.zoom-a.zoom)*t};
}

function videoPlacement(p:Project,time:number):React.CSSProperties {
 if(p.aspect!=='vertical'||!p.framing?.length)
  return {position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'contain'};
 const point=framingAt(p.framing,time);
 const canvas=canvasSize(p);
 const fit=Math.min(canvas.width/p.width,canvas.height/p.height);
 const fill=Math.max(canvas.width/p.width,canvas.height/p.height);
 const scale=point.zoom<=1?fit+(fill-fit)*point.zoom:fill*point.zoom;
 const width=p.width*scale,height=p.height*scale;
 const position=(view:number,media:number,pos:number)=>media<view?(view-media)/2:-clamp(pos)*(media-view);
 return {position:'absolute',width,height,left:position(canvas.width,width,point.x),top:position(canvas.height,height,point.y)};
}
export const Video:React.FC<{project:Project;media:string;safeZone?:boolean}>=({project:p,media,safeZone})=>{
 const frame=useCurrentFrame(),{fps}=useVideoConfig(),time=p.start+frame/fps;
 const contentFrames=Math.max(1,Math.ceil((p.end-p.start)*fps)), isOutro=frame>=contentFrames;
 const groups:Word[][]=[];
 for(const word of p.words){
  const last=groups[groups.length-1],prev=last?.[last.length-1];
  if(!last||last.length>=6||(prev&&(/[.!?…]$/.test(prev.text)||word.start-prev.end>.55))||last.reduce((n,w)=>n+w.text.length+1,0)+word.text.length>42)groups.push([word]);
  else last.push(word);
 }
 let group=groups.find(g=>time>=g[0].start&&time<g[g.length-1].end)||[];
 const duration=p.style.animation??.2;
 const enter=clamp((time-(group[0]?.start??time))/duration);
 const exit=clamp(((group[group.length-1]?.end??time)-time)/duration);
 const opening=p.style.enter??'legacy', closing=p.style.exit??'none', emphasis=p.style.emphasis??'legacy';
 const alpha=(['fade','rise','zoom'].includes(opening)?enter:1)*(closing==='none'?1:exit);
 const template=p.style.template;
 if(template==='single')group=group.filter(w=>time>=w.start&&time<w.end);
 const wordStyle=(w:Word):React.CSSProperties=>{
  const active=time>=w.start&&time<w.end,elapsed=time-w.start,t=Math.max(0,Math.min(1,elapsed/.18));
  const animated=opening==='legacy'&&['pop','slide','reveal','impact','soft'].includes(template);
  return {display:'inline-block',opacity:animated?(elapsed<0?0:template==='soft'?t:1):template==='karaoke'&&elapsed<0?.4:1,
   color:active&&(emphasis==='color'||emphasis==='pill'||emphasis==='legacy'&&['highlight','karaoke','neon','impact'].includes(template))?(emphasis==='pill'?'#111':p.style.accent):undefined,
   background:active&&(emphasis==='pill'||emphasis==='legacy'&&template==='pill')?p.style.accent:undefined,
   borderRadius:6,padding:template==='pill'?'0 4px':undefined,
   textShadow:template==='neon'?`0 0 8px ${p.style.accent},0 0 18px ${p.style.accent}`:undefined,
   transform:active&&emphasis==='scale'?'scale(1.13)':opening==='legacy'&&template==='slide'?`translateY(${(1-t)*16}px)`:opening==='legacy'&&['pop','impact'].includes(template)?`scale(${.75+.25*t+.15*Math.sin(t*Math.PI)})`:undefined};
 };
 const video=<OffthreadVideo pauseWhenBuffering src={media} startFrom={Math.round(p.start*fps)} volume={isOutro?0:p.source_gain??1} style={videoPlacement(p,Math.min(time,p.start+(contentFrames-1)/fps))}/>;
 const outroFrame=frame-contentFrames;
 const outroIn=clamp(outroFrame/(.35*fps));
 const outroOut=clamp((compositionFrames(p,fps)-frame-1)/(.35*fps));
 const outroOpacity=outroIn*outroOut;
 return <AbsoluteFill style={{background:'#000'}}>
  {p.aspect==='vertical'&&p.background==='blur'&&<Freeze frame={isOutro?contentFrames-1:frame} active={isOutro}><OffthreadVideo muted src={media} startFrom={Math.round(p.start*fps)} style={{position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'cover',filter:'blur(40px) brightness(.66)',transform:'scale(1.09)'}}/></Freeze>}
  {isOutro?<Freeze frame={contentFrames-1}>{video}</Freeze>:video}
  {(p.audio??[]).map(clip=>{
   const begin=Math.max(p.start,clip.start);
   const finish=Math.min(p.end,clip.start+clip.duration);
   const length=Math.round((finish-begin)*fps);
   if(length<=0)return null;
   const speed=clip.rate??1;
   const sourceFrame=Math.round((clip.offset+(begin-clip.start)*speed)*fps);
   return <Sequence key={clip.id} from={Math.round((begin-p.start)*fps)} durationInFrames={length} layout="none">
    <Audio src={audioSource(media,clip.asset)} startFrom={sourceFrame} playbackRate={speed} volume={f=>{
     const relative=begin-clip.start+f/fps;
     let duck=1;
     if(p.duck_music&&clip.track==='music'){
      const at=begin+f/fps;
      for(const voice of p.audio??[]){
       if(voice.track!=='voice'||!voice.gain)continue;
       const amount=Math.min(clamp((at-voice.start+.14)/.14),clamp((voice.start+voice.duration+.24-at)/.24));
       duck=Math.min(duck,1-.67*amount);
      }
     }
     return clip.gain*duck*Math.min(clip.fade_in?clamp(relative/clip.fade_in):1,clip.fade_out?clamp((clip.duration-relative)/clip.fade_out):1);
    }}/>
   </Sequence>;
  })}
  {!isOutro&&group.length>0&&<div style={{position:'absolute',top:`${p.style.position}%`,width:'92%',left:'4%',textAlign:'center',
   opacity:alpha,transform:`translateY(calc(-50% + ${(opening==='rise'?(1-enter)*25:0)+(closing==='drop'?(1-exit)*25:0)}px)) scale(${(opening==='zoom'?.82+.18*enter:1)*(closing==='zoom'?.86+.14*exit:1)})`,
   fontFamily:p.style.font,fontSize:p.style.size,fontWeight:template==='minimal'?500:template==='bold'?900:700,lineHeight:1.35,
   letterSpacing:template==='cinema'?2:undefined,color:p.style.color,WebkitTextStroke:`${p.style.stroke}px black`,paintOrder:'stroke fill',whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>
   <span style={{background:template==='box'?'rgba(0,0,0,.78)':template==='cinema'?'rgba(0,0,0,.58)':undefined,padding:'6px 12px',borderRadius:template==='cinema'?2:12,boxDecorationBreak:'clone'}}>
   {group.map((w,i)=><React.Fragment key={i}><span style={wordStyle(w)}>{w.text}</span>{' '}</React.Fragment>)}</span>
  </div>}
  {isOutro&&<AbsoluteFill style={{background:`rgba(0,0,0,${Math.min(1,.7*outroIn+.3*(1-outroOut))})`,alignItems:'center',justifyContent:'center',padding:'8%',boxSizing:'border-box'}}>
   <div style={{fontFamily:p.style.font,fontWeight:800,fontSize:Math.min(canvasSize(p).width*.057,canvasSize(p).height*.071),color:'#fff',textAlign:'center',opacity:outroOpacity}}>{p.outro?.text}</div>
  </AbsoluteFill>}
  {safeZone&&<div style={{position:'absolute',inset:'9% 15% 23% 6%',border:'2px dashed #fff8',pointerEvents:'none'}}/>}
 </AbsoluteFill>;
};
