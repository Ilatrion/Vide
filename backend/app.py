import json, os, subprocess, uuid, threading, tempfile
from typing import Literal
from difflib import SequenceMatcher
import re
from pathlib import Path
from urllib.parse import quote
from concurrent.futures import ThreadPoolExecutor
from fastapi import FastAPI, UploadFile, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, model_validator
ROOT = Path(os.getenv('VIDE_ROOT', str(Path(__file__).resolve().parents[1])))
DATA = Path(os.getenv('VIDE_DATA', str(ROOT / 'data')))
DATA.mkdir(exist_ok=True)
app = FastAPI(title='Vide local API', version='1.0')
@app.middleware('http')
async def desktop_auth(request, call_next):
    token = os.getenv('VIDE_TOKEN')
    if token and request.headers.get('x-vide-token') != token and not ((request.url.path.endswith('/media') or '/audio/' in request.url.path) and request.query_params.get('token') == token):
        from fastapi.responses import JSONResponse
        return JSONResponse({'detail':'Unauthorized'},status_code=401)
    return await call_next(request)
pool = ThreadPoolExecutor(max_workers=1)
jobs = {}
lock = threading.RLock()
theme_file = DATA / 'interface-theme'

class InterfaceTheme(BaseModel):
    theme: Literal['graphite', 'studio', 'midnight', 'plum', 'forest', 'amber', 'paper'] = 'graphite'

@app.get('/api/interface/theme')
def get_interface_theme():
    try:
        return InterfaceTheme(theme=theme_file.read_text('utf-8').strip())
    except (FileNotFoundError, ValueError):
        return InterfaceTheme()

@app.put('/api/interface/theme')
def set_interface_theme(preference: InterfaceTheme):
    with lock:
        temp = theme_file.with_suffix('.tmp')
        temp.write_text(preference.theme, encoding='utf-8')
        temp.replace(theme_file)
    return preference

class Word(BaseModel):
    text: str = Field(max_length=500)
    start: float = Field(ge=0)
    end: float = Field(gt=0)
    @model_validator(mode='after')
    def valid(self):
        if self.end <= self.start: raise ValueError('Конец слова должен быть позже начала')
        return self
class Take(BaseModel):
    asset: uuid.UUID
    name: str = Field(max_length=200)
    length: float = Field(gt=0)
    offset: float = Field(default=0, ge=0)
    duration: float | None = Field(default=None, gt=0)
    rate: float = Field(default=1, ge=.65, le=2.2)

class AudioClip(BaseModel):
    id: uuid.UUID
    asset: uuid.UUID
    name: str = Field(max_length=200)
    track: Literal['voice', 'music', 'effects'] = 'voice'
    start: float = Field(ge=0)
    offset: float = Field(default=0, ge=0)
    duration: float = Field(gt=0)
    gain: float = Field(default=1, ge=0, le=2)
    fade_in: float = Field(default=0, ge=0)
    fade_out: float = Field(default=0, ge=0)
    rate: float = Field(default=1, ge=.65, le=2.2)
    takes: list[Take] = Field(default_factory=list, max_length=12)

class Marker(BaseModel):
    time: float = Field(ge=0)
    name: str = Field(max_length=100)

class Outro(BaseModel):
    text: str = Field(default='', max_length=200)
    duration: float = Field(default=2.4, ge=0.5, le=8)

class Style(BaseModel):
    template: str = 'highlight'
    font: str = 'Arial'
    size: int = Field(default=52, ge=12, le=160)
    color: str = '#ffffff'
    accent: str = '#a3ff6b'
    stroke: int = Field(default=2, ge=0, le=10)
    position: int = Field(default=82, ge=5, le=95)
    enter: Literal['legacy','none','fade','rise','zoom'] = 'legacy'
    exit: Literal['none','fade','drop','zoom'] = 'none'
    emphasis: Literal['legacy','none','color','pill','scale'] = 'legacy'
    animation: float = Field(default=.2, ge=.08, le=1)

    @model_validator(mode='after')
    def valid(self):
        if self.template not in ['plain','highlight','box','karaoke','pill','neon','pop','slide','reveal','single','impact','soft','cinema','minimal','bold','mono']: raise ValueError('Неизвестный шаблон')
        return self
class FramePoint(BaseModel):
    time: float = Field(ge=0)
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    zoom: float = Field(ge=0, le=2)

class Edit(BaseModel):
    start: float = Field(default=0, ge=0)
    end: float = Field(gt=0)
    words: list[Word] = []
    style: Style = Field(default_factory=Style)
    audio: list[AudioClip] = Field(default_factory=list, max_length=250)
    source_gain: float = Field(default=1, ge=0, le=2)
    markers: list[Marker] = Field(default_factory=list, max_length=250)
    outro: Outro = Field(default_factory=Outro)
    aspect: Literal["source","vertical"] = "source"
    background: Literal["black","blur"] = "black"
    duck_music: bool = False
    framing: list[FramePoint] = Field(default_factory=list, max_length=100)

class Segment(Edit):
    key: uuid.UUID
    title: str = Field(min_length=1, max_length=100)

class Project(Edit):
    revision: int = Field(default=0, ge=0)
    version: int = 1
    id: str
    name: str = Field(max_length=200)
    duration: float = Field(gt=0)
    width: int = Field(gt=0, le=7680)
    height: int = Field(gt=0, le=7680)
    segments: list[Segment] = Field(default_factory=list, max_length=50)
    active_segment: uuid.UUID | None = None

    @model_validator(mode='after')
    def valid(self):
        if len({s.key for s in self.segments}) != len(self.segments):
            raise ValueError('Повторяющийся отрезок')
        if self.active_segment and all(s.key != self.active_segment for s in self.segments):
            raise ValueError('Отрезок не найден')
        for edit in (self, *self.segments):
            if not 0 <= edit.start < edit.end <= self.duration:
                raise ValueError('Некорректная обрезка')
            if any(c.start+c.duration>self.duration+.04 for c in edit.audio):
                raise ValueError('Аудиоклип выходит за границы видео')
            if any(m.time>self.duration for m in edit.markers) or any(f.time>self.duration for f in edit.framing):
                raise ValueError('Метка или точка кадра вне видео')
            edit.words.sort(key=lambda w: w.start)
            edit.framing.sort(key=lambda f: f.time)
            if any(w.end > self.duration + .1 for w in edit.words):
                raise ValueError('Слово вне видео')
        return self

def folder(id):
    try: uuid.UUID(id)
    except ValueError: raise HTTPException(400, 'Некорректный ID')
    p = DATA / id
    if not p.is_dir(): raise HTTPException(404, 'Проект не найден')
    return p

def read(id): return Project.model_validate_json((folder(id)/'project.json').read_text('utf-8'))
def save(p):
    dest=folder(p.id)/'project.json'
    with lock:
        if dest.exists() and read(p.id).revision != p.revision:
            raise HTTPException(409, 'Проект изменился. Откройте свежую версию перед сохранением.')
        p.revision += 1
        tmp=dest.with_suffix('.tmp'); tmp.write_text(p.model_dump_json(indent=2),encoding='utf-8'); tmp.replace(dest)
def run(args): return subprocess.run(args,check=True,capture_output=True,text=True,creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
def enqueue(fn, with_progress=False):
    id=str(uuid.uuid4()); jobs[id]={'id':id,'status':'queued'}
    if with_progress: jobs[id]['progress'] = []
    def work():
        jobs[id]['status']='running'
        try: jobs[id].update(status='done',result=fn(jobs[id]['progress']) if with_progress else fn())
        except Exception as e: jobs[id].update(status='error',error=str(e),details=getattr(e,'stderr','')[-4000:])
    pool.submit(work); return jobs[id]
@app.get('/api/projects')
def listing(): return [json.loads(p.read_text('utf-8')) for p in DATA.glob('*/project.json')]
@app.post('/api/materials')
def upload(file: UploadFile):
    id=str(uuid.uuid4()); d=DATA/id; d.mkdir()
    try:
        with (d/'source').open('wb') as out:
            while chunk:=file.file.read(1024*1024): out.write(chunk)
        info=json.loads(run(['ffprobe','-v','error','-show_format','-show_streams','-of','json',str(d/'source')]).stdout)
        v=next(s for s in info['streams'] if s['codec_type']=='video')
        duration=float(info['format']['duration'])
        p=Project(id=id,name=file.filename or 'Видео',duration=duration,end=duration,width=int(v['width']),height=int(v['height']))
        # Compatible imports can be remuxed so the whole-file export starts quickly.
        audio=next((x for x in info['streams'] if x['codec_type']=='audio'),None)
        plain=not any('rotation' in item and item['rotation'] for item in v.get('side_data_list',[]))
        compatible=v['codec_name']=='h264' and v.get('pix_fmt')=='yuv420p' and plain and (not audio or audio['codec_name']=='aac')
        encoding=['-c','copy'] if compatible else ['-c:v','libx264','-preset','veryfast','-crf','19','-pix_fmt','yuv420p','-vf','scale=trunc(iw/2)*2:trunc(ih/2)*2','-c:a','aac']
        run(['ffmpeg','-y','-i',str(d/'source'),'-map','0:v:0','-map','0:a:0?',*encoding,'-movflags','+faststart',str(d/'media.mp4')])
        probe=json.loads(run(['ffprobe','-v','error','-show_streams','-of','json',str(d/'media.mp4')]).stdout)['streams'][0]
        p.width=probe['width']; p.height=probe['height']; save(p); return p
    except Exception as e: raise HTTPException(400, 'Не удалось прочитать видео: '+str(e))
@app.get('/api/projects/{id}')
def get_project(id:str): return read(id)
def validate_edit(id: str, p: Project, current: Project):
    if p.id != id or (p.duration,p.width,p.height) != (current.duration,current.width,current.height):
        raise HTTPException(400,'Метаданные исходника изменять нельзя')
    if p.revision != current.revision:
        raise HTTPException(409,'Проект изменился. Откройте свежую версию перед сохранением.')
    durations = {}
    for edit in (p, *p.segments):
        for clip in edit.audio:
            for asset in (clip.asset, *(t.asset for t in clip.takes)):
                if asset not in durations:
                    durations[asset] = audio_meta(id, asset)['duration']
            if clip.offset + clip.duration * clip.rate > durations[clip.asset] + .04:
                raise HTTPException(422,'Выбранный отрезок выходит за границы аудиофайла')

@app.put('/api/projects/{id}')
def update(id:str,p:Project):
    with lock:
        validate_edit(id, p, read(id))
        save(p)
        return p

@app.get('/api/recovery')
def recovery():
    with lock:
        candidates = sorted(DATA.glob('*/draft.json'), key=lambda p:p.stat().st_mtime, reverse=True)
        for draft_file in candidates:
            draft = get_draft(draft_file.parent.name)
            if draft:
                return {'id': draft.id, 'name': draft.name}
    return None

@app.get('/api/projects/{id}/draft')
def get_draft(id: str):
    with lock:
        path = folder(id) / 'draft.json'
        if path.exists():
            draft = Project.model_validate_json(path.read_text('utf-8'))
            if draft.revision == read(id).revision:
                return draft
        return None

@app.put('/api/projects/{id}/draft')
def put_draft(id: str, p: Project):
    with lock:
        validate_edit(id, p, read(id))
        path = folder(id) / 'draft.json'
        temp = path.with_suffix('.tmp')
        temp.write_text(p.model_dump_json(), encoding='utf-8')
        temp.replace(path)
    return {'saved': True}

@app.get('/api/projects/{id}/json')
def download(id:str): return FileResponse(folder(id)/'project.json',filename='project.json')
@app.get('/api/projects/{id}/media')
def media(id:str): return FileResponse(folder(id)/'media.mp4',media_type='video/mp4')
def audio_meta(project_id, asset):
    meta=folder(project_id)/'audio'/f'{asset}.json'
    if not meta.is_file():
        raise HTTPException(404,'Аудиофайл не найден')
    return json.loads(meta.read_text('utf-8'))

@app.post('/api/projects/{id}/audio')
def upload_audio(id: str, file: UploadFile):
    read(id)
    directory=folder(id)/'audio'
    directory.mkdir(exist_ok=True)
    asset=str(uuid.uuid4())
    with tempfile.TemporaryDirectory(dir=directory) as tmp:
        source=Path(tmp)/'source'
        with source.open('wb') as out:
            while chunk:=file.file.read(1024*1024):
                out.write(chunk)
        wav=Path(tmp)/'audio.m4a'
        try:
            run(['ffmpeg','-v','error','-i',str(source),'-map','0:a:0','-vn','-c:a','aac','-b:a','192k','-movflags','+faststart',str(wav)])
            duration=float(run(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',str(wav)]).stdout)
            result={'id':asset,'name':(file.filename or 'Аудио')[:200],'duration':duration}
            (Path(tmp)/'metadata').write_text(json.dumps(result,ensure_ascii=False),encoding='utf-8')
            wav.replace(directory/f'{asset}.m4a')
            (Path(tmp)/'metadata').replace(directory/f'{asset}.json')
        except (ValueError,subprocess.CalledProcessError) as e:
            raise HTTPException(400,'Не удалось прочитать файл как аудио') from e
    return result

@app.get('/api/projects/{id}/audio/{asset}')
def audio_file(id: str, asset: uuid.UUID):
    audio_meta(id,asset)
    return FileResponse(folder(id)/'audio'/f'{asset}.m4a',media_type='audio/mp4')

@app.get('/api/projects/{id}/audio/{asset}/meta')
def get_audio_meta(id: str, asset: uuid.UUID):
    return audio_meta(id,asset)

@app.get('/api/jobs/{id}')
def job(id:str):
    if id not in jobs: raise HTTPException(404,'Задание не найдено')
    return jobs[id]
@app.post('/api/projects/{id}/transcribe')
def transcribe(id:str, clip_id:uuid.UUID|None=None):
    p=read(id)
    clip=next((c for c in p.audio if c.id==clip_id),None)
    if clip_id and not clip: raise HTTPException(404,'Выбранная дорожка не найдена')
    source=folder(id)/'audio'/f'{clip.asset}.m4a' if clip else folder(id)/'media.mp4'
    trim=['-ss',str(clip.offset),'-t',str(clip.duration*clip.rate)] if clip else []
    offset=clip.start if clip else 0
    def work():
        from faster_whisper import WhisperModel
        model=WhisperModel(os.getenv('WHISPER_MODEL','small'),device=os.getenv('WHISPER_DEVICE','cpu'),compute_type=os.getenv('WHISPER_COMPUTE','int8'))
        import numpy as np
        decoded=subprocess.run(['ffmpeg','-v','error','-i',str(source),*trim,'-map','0:a:0','-vn','-ac','1','-ar','16000','-f','f32le','pipe:1'],capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
        if decoded.returncode:
            raise ValueError('Не удалось прочитать звуковую дорожку: '+decoded.stderr.decode('utf-8',errors='replace')[-1000:])
        audio=np.frombuffer(decoded.stdout,dtype='<f4').copy()
        if not audio.size: raise ValueError('Звуковая дорожка пуста')
        segments,_=model.transcribe(audio,word_timestamps=True,language='ru',vad_filter=True)
        words=[Word(text=w.word.strip(),start=offset+w.start/(clip.rate if clip else 1),end=min(p.duration,offset+max(w.end,w.start+.01)/(clip.rate if clip else 1))) for s in segments for w in (s.words or []) if offset+w.start/(clip.rate if clip else 1) < p.duration]
        # Return results for explicit merge; do not overwrite concurrent edits.
        return {'words':[w.model_dump() for w in words]}
    return enqueue(work)
def tokens(text: str):
    return re.findall(r'[а-яa-z0-9]+',text.casefold().replace('ё','е'))

@app.post('/api/projects/{id}/align-voice')
def align_voice(id: str, clip_id: uuid.UUID):
    project=read(id)
    clip=next((x for x in project.audio if x.id==clip_id and x.track=='voice'),None)
    if not clip: raise HTTPException(422,'Выбери клип на дорожке «Голос»')
    words=[w for w in project.words if w.end>project.start and w.start<project.end and tokens(w.text)]
    if not words: raise HTTPException(422,'Добавь текст и время реплик на дорожку субтитров')
    meta=audio_meta(id,clip.asset)
    source=folder(id)/'audio'/f'{clip.asset}.m4a'
    def work():
        from faster_whisper import WhisperModel
        import numpy as np
        model=WhisperModel(os.getenv('WHISPER_MODEL','small'),device=os.getenv('WHISPER_DEVICE','cpu'),compute_type=os.getenv('WHISPER_COMPUTE','int8'))
        decoded=subprocess.run(['ffmpeg','-v','error','-i',str(source),'-ac','1','-ar','16000','-f','f32le','pipe:1'],check=True,capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
        data=np.frombuffer(decoded.stdout,dtype='<f4').copy()
        segments,_=model.transcribe(data,word_timestamps=True,language='ru',vad_filter=True)
        heard=[(t,w.start,w.end) for segment in segments for w in (segment.words or []) for t in tokens(w.word)]
        expected=[]
        groups=[]
        for word in words:
            if not groups or len(groups[-1][2])>=6 or word.start-groups[-1][1]>.40 or groups[-1][2][-1].text.rstrip().endswith(('.', '!', '?', '…')):
                groups.append([word.start,word.end,[word]])
            else:
                groups[-1][1]=max(groups[-1][1],word.end)
                groups[-1][2].append(word)
        spans=[]
        for start,end,group in groups:
            left=len(expected)
            expected.extend(t for word in group for t in tokens(word.text))
            spans.append((start,end,left,len(expected)))
        if not heard: raise ValueError('В аудиофайле не найдена речь')
        match=SequenceMatcher(None,expected,[w[0] for w in heard],autojunk=False)
        mapped={}
        for block in match.get_matching_blocks():
            for j in range(block.size): mapped[block.a+j]=block.b+j
        if not expected or len(mapped)/len(expected)<.72:
            raise ValueError('Текст дорожки недостаточно совпал с субтитрами. Автопривязка ничего не изменила.')
        result=[]
        for pos,(start,end,left,right) in enumerate(spans):
            match_ids=[mapped[j] for j in range(left,right) if j in mapped]
            if not match_ids or left not in mapped or right-1 not in mapped:
                raise ValueError('Не удалось уверенно определить границы одной из реплик. Проверь текст субтитров.')
            first,last=match_ids[0],match_ids[-1]
            lo=max(0,heard[first][1]-.02,heard[first-1][2] if first else 0)
            hi=min(meta['duration'],heard[last][2]+.025,heard[last+1][1] if last+1<len(heard) else meta['duration'])
            begin=max(project.start,start)
            finish=min(project.end,end,spans[pos+1][0] if pos+1<len(spans) else project.end)
            if hi<=lo or finish-begin<.03:raise ValueError('У реплики слишком мало времени')
            speed=max(.8,(hi-lo)/(finish-begin))
            if speed>2.2:raise ValueError('Одна из реплик слишком длинная для своего места в видео')
            result.append(clip.model_copy(update={'id':uuid.uuid4(),'start':begin,'offset':lo,'duration':(hi-lo)/speed,'rate':speed,'fade_in':.01,'fade_out':.02,'takes':[]}).model_dump(mode='json'))
        return {'clips':result,'replaced':str(clip.id)}
    return enqueue(work)

class AutoMixRequest(BaseModel):
    # The current editor state can include unsaved imported clips.
    project: Project

@app.post('/api/projects/{id}/auto-audio')
def auto_audio(id: str, request:AutoMixRequest):
    stored=read(id)
    p=request.project
    if p.id!=id or p.duration!=stored.duration:raise HTTPException(422,'Неверный проект')
    if not p.audio:raise HTTPException(422,'Сначала добавь аудиофайлы на таймлайн')
    audio_meta_by_id={c.asset:audio_meta(id,c.asset) for c in p.audio}
    result=[c for c in p.audio if c.track=='voice']
    span=p.end-p.start
    music=[c for c in p.audio if c.track=='music']
    if music:
        chosen=min(music,key=lambda c:abs(audio_meta_by_id[c.asset]['duration']-span))
        length=min(audio_meta_by_id[chosen.asset]['duration'],span)
        if length>.05:
            # One selected music bed, fitting the available range without forcing a loop.
            result.append(chosen.model_copy(update={'start':p.start,'offset':0,'duration':length,'rate':1,'gain':.20,'fade_in':min(.6,length/3),'fade_out':min(.8,length/3)}))
    effects=list({c.asset:c for c in p.audio if c.track=='effects'}.values())
    if effects:
        marked=sorted(m.time for m in p.markers if p.start<=m.time<p.end)
        if not marked:
            try:
                analysis=run(['ffmpeg','-hide_banner','-ss',str(p.start),'-i',str(folder(id)/'media.mp4'),
                              '-t',str(span),'-an','-vf',"scale=320:-2,select='gt(scene,0.42)',showinfo",'-f','null','-'])
                marked=[p.start+float(x) for x in re.findall(r'pts_time:([0-9.]+)',analysis.stderr)]
            except subprocess.CalledProcessError:
                marked=[]
        events=[]
        for stamp in marked:
            if stamp<p.end-.06 and (not events or stamp-events[-1]>=1.2):
                events.append(stamp)
        if not events:
            result.extend(effects)
        for i,stamp in enumerate(events[:min(60,250-len(result))]):
            c=effects[i%len(effects)]
            length=min(2.2,audio_meta_by_id[c.asset]['duration'],p.end-stamp)
            result.append(c.model_copy(update={'id':uuid.uuid4(),'start':stamp,'offset':0,'duration':length,'rate':1,'gain':.36,'fade_in':0,'fade_out':min(.12,length/3)}))
    return {'audio':result,'duck_music':True}

@app.post('/api/projects/{id}/template/{template}')
def template(id:str,template:str):
    p=read(id); p.style=Style.model_validate({**p.style.model_dump(),'template':template}); save(p); return p
def fast_vertical(source: Path, target: Path, p: Project):
    fit='scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2'
    if p.background=='blur':
        video=('[0:v]split[wall][front];[wall]scale=240:426:force_original_aspect_ratio=increase,'
               'crop=240:426,boxblur=18:3,eq=brightness=-0.14,scale=1080:1920[back];'
               f'[front]{fit}[fit];[back][fit]overlay=(W-w)/2:(H-h)/2:shortest=1,setsar=1[v]')
    else:
        video=f'[0:v]{fit},pad=1080:1920:(ow-iw)/2:(oh-ih)/2,setsar=1[v]'
    original=folder(p.id)/'source'
    source=original if original.is_file() else source
    run(['ffmpeg','-nostdin','-v','error','-ss',str(p.start),'-i',str(source),
         '-t',str(p.end-p.start),'-filter_complex_threads','2','-filter_complex',video,
         '-map','[v]','-map','0:a:0?','-af',f'volume={p.source_gain}',
         '-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p',
         '-c:a','aac','-b:a','192k','-movflags','+faststart',str(target)])

def render_project(p: Project, filename: str = 'Vide'):
    d = folder(p.id)
    token = str(uuid.uuid4())
    props = d / f'{token}.json'
    target = d / f'{token}.mp4'
    props.write_text(p.model_dump_json(exclude={'segments'}), encoding='utf-8')
    try:
        if p.aspect == 'vertical' and not p.framing and not p.words and not p.audio and not p.outro.text.strip():
            fast_vertical(d/'media.mp4', target, p)
        else:
            run([os.getenv('VIDE_NODE','node'),str(ROOT/'scripts/render.mjs'),str(props),str(target)])
    except Exception:
        target.unlink(missing_ok=True)
        raise
    finally:
        props.unlink(missing_ok=True)
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', filename).strip(' .') or 'Vide'
    return {'url': f'/api/projects/{p.id}/exports/{token}?name={quote(name)}'}

def preflight(p: Project):
    warnings = []
    def warn(time, message):
        warnings.append({'time': time, 'message': message})

    words = [w for w in p.words if w.start < p.end and w.end > p.start]
    if p.aspect == 'vertical' and words:
        half_height = p.style.size * .7 / 1920
        y = p.style.position / 100
        if y - half_height < .09 or y + half_height > .77:
            warn(max(p.start, words[0].start), 'Субтитры могут попасть под интерфейс телефона. Проверьте безопасную зону.')
    if any(w.start < p.end < w.end for w in words):
        warn(max(p.start, p.end - .1), 'Конец отрезка проходит посреди субтитра.')
    voices = [c for c in p.audio if c.track == 'voice' and c.gain and c.start < p.end and c.start + c.duration > p.start]
    for clip in voices:
        if clip.start + clip.duration > p.end + .03:
            warn(max(p.start, p.end - .1), f'Озвучка «{clip.name}» обрывается на конце.')
        if clip.start < p.start - .03:
            warn(p.start, f'Начало озвучки «{clip.name}» обрезано.')

    args = ['ffmpeg', '-nostdin', '-v', 'error']
    filters = []
    d = folder(p.id)
    span = p.end - p.start
    source = d / 'media.mp4'
    audio = run(['ffprobe','-v','error','-select_streams','a:0','-show_entries','stream=index','-of','csv=p=0',str(source)]).stdout.strip()
    if audio and p.source_gain:
        args += ['-ss',str(p.start),'-t',str(span),'-i',str(source)]
        filters.append(f'[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume={p.source_gain}[a0]')
    for clip in p.audio:
        begin = max(p.start, clip.start)
        end = min(p.end, clip.start + clip.duration)
        if clip.gain == 0 or end <= begin:
            continue
        rel = begin - clip.start
        args += ['-ss',str(clip.offset + rel * clip.rate),'-t',str((end-begin)*clip.rate),'-i',str(d/'audio'/f'{clip.asset}.m4a')]
        index = len(filters)
        gains = [str(clip.gain)]
        fades = []
        if clip.fade_in:
            fades.append(f'clip((t+{rel})/{clip.fade_in},0,1)')
        if clip.fade_out:
            fades.append(f'clip(({clip.duration-rel}-t)/{clip.fade_out},0,1)')
        if fades:
            gains.append(f'min({",".join(fades)})' if len(fades) > 1 else fades[0])
        if p.duck_music and clip.track == 'music':
            for voice in voices:
                if voice.start-.14 >= end or voice.start+voice.duration+.24 <= begin:
                    continue
                onset = voice.start - begin - .14
                release = voice.start+voice.duration+.24-begin
                duck = f'1-0.67*min(clip((t-({onset}))/.14,0,1),clip((({release})-t)/.24,0,1))'
                if not gains[-1].startswith('duck:'):
                    gains.append('duck:'+duck)
                else:
                    gains[-1] = 'duck:min('+gains[-1][5:]+','+duck+')'
        volume = '*'.join(f'({g.removeprefix("duck:")})' for g in gains)
        tempo = f'atempo={clip.rate},' if .65 <= clip.rate <= 2 else f'atempo=2,atempo={clip.rate/2},'
        delay = round((begin-p.start)*1000)
        filters.append(f"[{index}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,{tempo}"
                       f"asetpts=PTS-STARTPTS,volume='{volume}':eval=frame,adelay={delay}:all=1[a{index}]")
    if filters:
        inputs = ''.join(f'[a{i}]' for i in range(len(filters)))
        filters.append(inputs+f'amix=inputs={len(filters)}:normalize=0,asetpts=N/SR/TB,asetnsamples=n=48000:p=0,'
                       'astats=metadata=1:reset=1,ametadata=mode=select:key=lavfi.astats.Overall.Peak_level:'
                       "value=-0.5:function=greater,ametadata=mode=print:key=lavfi.astats.Overall.Peak_level:file=-[scan]")
        args += ['-filter_complex_threads','1','-filter_complex',';'.join(filters),'-map','[scan]','-t',str(span),'-f','null','-']
        scan = run(args).stdout
        for match in list(re.finditer(r'pts_time:([\d.]+)', scan))[:12]:
            warn(p.start + float(match[1]), 'Пик аудиомикса близок к 0 дБFS или превышает его. Проверьте громкость в этой секунде.')
    return {'warnings': sorted(warnings, key=lambda w: w['time'])}

@app.post('/api/projects/{id}/preflight')
def check_export(id: str, project: Project):
    validate_edit(id, project, read(id))
    return enqueue(lambda: preflight(project))

@app.post('/api/projects/{id}/preview')
@app.post('/api/projects/{id}/export')
def export(id:str):
    p = read(id)
    return enqueue(lambda: render_project(p))

@app.post('/api/projects/{id}/export-full-vertical')
def export_full_vertical(id: str, project: Project):
    validate_edit(id, project, read(id))
    full = project.model_copy(update={
        'start': 0, 'end': project.duration, 'aspect': 'vertical', 'framing': [],
        'background': project.background if project.aspect == 'vertical' else 'blur',
    })
    return enqueue(lambda: render_project(full))

@app.get('/api/projects/{id}/queue-results')
def queue_results(id: str):
    manifest = folder(id) / 'queue-results.json'
    return json.loads(manifest.read_text('utf-8')) if manifest.exists() else []

@app.post('/api/projects/{id}/export-queue')
def export_queue(id: str):
    project = read(id)
    if not project.segments:
        raise HTTPException(422, 'Добавьте отрезки в очередь')
    def work(progress):
        for i, segment in enumerate(project.segments, 1):
            edit = segment.model_dump(exclude={'key','title'})
            clip = project.model_copy(update={field: getattr(segment, field) for field in edit})
            item = {'title': segment.title}
            try:
                item.update(render_project(clip, f'{i:02} {segment.title}'))
            except Exception as error:
                item['error'] = getattr(error, 'stderr', '')[-600:] or str(error)
            progress.append(item)
            manifest = folder(id) / 'queue-results.json'
            temp = manifest.with_suffix('.tmp')
            temp.write_text(json.dumps(progress, ensure_ascii=False), encoding='utf-8')
            temp.replace(manifest)
        return {'items': progress}
    return enqueue(work, with_progress=True)

@app.get('/api/projects/{id}/exports/{token}')
def exported(id:str,token:str,name: str = "Vide"):
    try: uuid.UUID(token)
    except ValueError: raise HTTPException(400,'Некорректный ID')
    p=folder(id)/f'{token}.mp4'
    if not p.exists(): raise HTTPException(404,'Экспорт не найден')
    return FileResponse(p,media_type='video/mp4',filename=re.sub(r'[^\w .()_-]', '_', name[:130]) + '.mp4')
def preview_frame(id:str,seconds:float):
    import math
    p=read(id)
    if not math.isfinite(seconds) or not 0 <= seconds < p.end-p.start: raise HTTPException(422,'Время кадра вне обрезанного ролика')
    token=str(uuid.uuid4());d=folder(id);props=d/f'{token}.json'
    props.write_text(p.model_dump_json(),encoding='utf-8')
    def work():
        run([os.getenv('VIDE_NODE','node'),str(ROOT/'scripts/render.mjs'),str(props),str(d/f'{token}.png'),'still',str(int(seconds*30))])
        return {'project_id':id,'token':token,'seconds':seconds,'revision':p.revision}
    return enqueue(work)
if (ROOT/'dist').exists(): app.mount('/',StaticFiles(directory=ROOT/'dist',html=True),name='ui')
