"""把微积分各集源码（/home/user/cx/N/N）和线代动画页整理成 lessons/：KaTeX 和微积分字体全站共用，微积分配乐转成 AAC。
用法: python3 -I calc_lessons.py  （先跑 lessons.sh 生成线代部分）"""
import sys,json,os,re,shutil,subprocess,glob
from concurrent.futures import ThreadPoolExecutor
L='/home/user/mapsite/lessons';CX='/home/user/cx';NM='/home/user/lx/nm/katex/dist';RATE='112k'
FULL='/mnt/project-files/linear-algebra/work-bundle/src/fonts'
S=L+'/_shared';os.makedirs(S+'/katex/fonts',exist_ok=True);os.makedirs(S+'/fonts-calc',exist_ok=True)
for f in ('katex.mjs','katex.min.css'): shutil.copy(f'{NM}/{f}',S+'/katex/')
for f in glob.glob(NM+'/fonts/*.woff2'): shutil.copy(f,S+'/katex/fonts/')
nodes={}
for l in open('/home/user/mapsite/raw/paths.jsonl',encoding='utf8'):
    d=json.loads(l)
    if d.get('id')=='pmx6u8wd1my': nodes=d['data']['nodes']
book={f"{nodes[v['p']]['o']}.{v['o']}":v['zh'] for k,v in nodes.items() if k.startswith('cbk')}
eps=sorted(os.listdir(CX),key=lambda n:[int(x) for x in n.split('.')]);assert set(eps)==set(book),set(eps)^set(book)
K='./node_modules/katex/dist/'
def shared(d):
    for f,a in (('index.html',K+'katex.min.css'),('main.js',K+'katex.mjs')):
        s=open(f'{d}/{f}',encoding='utf8').read();assert s.count(a)==1,(d,f)
        open(f'{d}/{f}','w',encoding='utf8').write(s.replace(a,'../_shared/katex/'+a.rsplit('/',1)[1]))
for d in glob.glob(L+'/[0-9]*'):   # 线代
    if os.path.isdir(d+'/node_modules'): shutil.rmtree(d+'/node_modules');shared(d)
chars=set('0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ（），。：？！、“”…—')
def one(n):
    s=f'{CX}/{n}/{n}';o=f'{L}/calc-{n}';shutil.rmtree(o,ignore_errors=True);os.makedirs(o+'/audio')
    for f in 'index.html main.js motion.js timeline.js beatmap.js list.js pad.js music_meta.js preview.js'.split(): shutil.copy(f'{s}/{f}',o)
    shared(o)
    h=open(o+'/index.html',encoding='utf8').read();txt=h+open(o+'/main.js',encoding='utf8').read()
    h,k=re.subn(r'<title>.*?</title>',f'<title>微积分 {n} {book[n]} · 理论篇</title>',h);assert k==1
    h,k=re.subn(r'url\(fonts/','url(../_shared/fonts-calc/',h);assert k==4,k
    open(o+'/index.html','w',encoding='utf8').write(h)
    p=open(o+'/preview.js',encoding='utf8').read();a="['audio/music.mp3', 'audio/final.wav', 'audio/narration.wav', 'audio/music.wav']";assert p.count(a)==1
    open(o+'/preview.js','w',encoding='utf8').write(p.replace(a,"['audio/music.m4a']"))
    subprocess.run(['ffmpeg','-loglevel','error','-y','-i',s+'/audio/music.mp3','-vn','-map_metadata','-1','-c:a','aac','-b:a',RATE,'-movflags','+faststart',o+'/audio/music.m4a'],check=True)
    return txt
with ThreadPoolExecutor(4) as ex:
    for t in ex.map(one,eps): chars|={c for c in t if ord(c)>32}
open('/tmp/calc_chars.txt','w',encoding='utf8').write(''.join(sorted(chars)))
def font(w): subprocess.run([sys.executable,'-m','fontTools.subset',f'{FULL}/NotoSansCJK-{w}.ttc','--font-number=2','--text-file=/tmp/calc_chars.txt','--flavor=woff2',f'--output-file={S}/fonts-calc/NotoSansSC-{w}.woff2','--layout-features=*'],check=True)
with ThreadPoolExecutor(4) as ex: list(ex.map(font,['Regular','Medium','Bold','Black']))
print(len(eps),'集',len(chars),'字')
