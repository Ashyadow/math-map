"""线代 26 个动画页 → lessons/<编号>/：1.x 用已打包的，2.x–9.x 用 /home/user/lx2 解出的新版源码。
KaTeX、线代字体全站共用，配乐 112k AAC（先跑 regen2.sh 生成 music.m4a；没有就从 music.mp3 转）。"""
import glob,os,re,shutil,subprocess,sys
from concurrent.futures import ThreadPoolExecutor
L='/home/user/mapsite/lessons';X='/home/user/lx2';S=L+'/_shared';FULL='/mnt/project-files/linear-algebra/work-bundle/src/fonts'
os.makedirs(S+'/fonts-la',exist_ok=True)
def rd(p): return open(p,encoding='utf8').read()
def wr(p,s): open(p,'w',encoding='utf8').write(s)
def aac(a,b): subprocess.run(['ffmpeg','-loglevel','error','-y','-i',a,'-vn','-map_metadata','-1','-c:a','aac','-b:a','112k','-movflags','+faststart',b],check=True)
def one(n):
    o=f'{L}/{n}';new=glob.glob(f'{X}/{n}/la*/main.js')
    if new:
        assert len(new)==1; s=os.path.dirname(new[0]);t=rd(o+'/index.html');title=re.search(r'<title>.*?</title>',t)[0]
        shutil.rmtree(o);os.makedirs(o+'/audio')
        for f in 'index.html main.js motion.js timeline.js beatmap.js list.js pad.js music_meta.js preview.js'.split(): shutil.copy(f'{s}/{f}',o)
        for f in glob.glob(s+'/three*.js'): shutil.copy(f,o)
        if os.path.exists(s+'/audio/music.m4a'): shutil.copy(s+'/audio/music.m4a',o+'/audio/')
        else: aac(s+'/audio/music.mp3',o+'/audio/music.m4a')
        h=re.sub(r'<title>.*?</title>',lambda m:title,rd(o+'/index.html'));wr(o+'/index.html',h)
        for f,a in (('index.html','katex.min.css'),('main.js','katex.mjs')):
            q=rd(f'{o}/{f}');k='./node_modules/katex/dist/'+a;assert q.count(k)==1,(n,f);wr(f'{o}/{f}',q.replace(k,'../_shared/katex/'+a))
    elif os.path.exists(o+'/audio/music.mp3'): aac(o+'/audio/music.mp3',o+'/audio/music.m4a');os.remove(o+'/audio/music.mp3')
    p=rd(o+'/preview.js')
    p,a=re.subn(r'^const enabled = .*$',"const enabled = query.get('preview') !== '0' && query.get('render') !== '1';",p,flags=re.M)
    p,b=re.subn(r"\['audio/[^\]]*\]","['audio/music.m4a']",p);assert a==1 and b==1,(n,a,b);wr(o+'/preview.js',p)
    h=rd(o+'/index.html')
    if 'url(fonts/' in h: assert h.count('url(fonts/')==4; h=h.replace('url(fonts/','url(../_shared/fonts-la/');wr(o+'/index.html',h);shutil.rmtree(o+'/fonts',ignore_errors=True)
    assert 'preview.js' in h,n
    return h+rd(o+'/main.js')
eps=sorted(d for d in os.listdir(L) if re.fullmatch(r'\d\.\d',d));assert len(eps)==26
chars=set('0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ（），。：？！、“”…—')
with ThreadPoolExecutor(4) as ex:
    for t in ex.map(one,eps): chars|={c for c in t if ord(c)>32}
wr('/tmp/la_chars.txt',''.join(sorted(chars)))
def font(w): subprocess.run([sys.executable,'-m','fontTools.subset',f'{FULL}/NotoSansCJK-{w}.ttc','--font-number=2','--text-file=/tmp/la_chars.txt','--flavor=woff2',f'--output-file={S}/fonts-la/NotoSansSC-{w}.woff2','--layout-features=*'],check=True)
with ThreadPoolExecutor(4) as ex: list(ex.map(font,['Regular','Medium','Bold','Black']))
print(len(eps),'集',len(chars),'字')
