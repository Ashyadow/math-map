"""把 claude.ai 导图网站的导出数据变成独立静态网站。
用法: python3 -I build.py <导出目录 raw/> <媒体目录 media/> <lessons/> <输出 site/>
raw/: index.html tree.jsonl paths.jsonl pages.jsonl + 三个 js 库；media/<资产id>：文件原样。缺的媒体标成 pending。"""
import json, os, re, shutil, sys
raw, media, lessons, out = sys.argv[1:5]
CFG = {'def': 'pmx6u8wd1my'}
def rows(f):
    r = {}
    for l in open(f'{raw}/{f}', encoding='utf8'):
        d = json.loads(l)
        if 'id' in d and 'data' in d: r[d['id']] = d['data']
    return r
if os.path.exists(out): shutil.rmtree(out)
os.makedirs(out + '/files')
pages, miss = {}, []
def put(x):
    src = f"{media}/{x['id']}"
    if os.path.exists(src):
        d = f"files/{x['id'][:8]}"; os.makedirs(f'{out}/{d}', exist_ok=True)
        shutil.copyfile(src, f"{out}/{d}/{x['name']}"); x['url'] = f"{d}/{x['name']}"
        x['size'] = os.path.getsize(src)
    else: x['pending'] = 1; miss.append(x['name'])
for k, p in rows('pages.jsonl').items():
    files, v, links = [dict(f) for f in p.get('files') or []], p.get('video'), []
    for f in files: put(f)
    if v: v = dict(v); put(v)
    for l in p.get('links') or []:
        m = re.match(r'(\d+\.\d+)\s', l['title'])
        if 'claude.ai/' in l['url'] and m:
            n = ('calc-' if k.startswith('cbk') else '') + m[1]; t = l['title'].replace('（预览）', '')
            if os.path.isdir(f'{lessons}/{n}'):
                shutil.copytree(f'{lessons}/{n}', f'{out}/lessons/{n}', dirs_exist_ok=True); links.append({'title': t, 'url': f'lessons/{n}/index.html'})
            else: links.append({'title': t, 'url': '', 'pending': 1}); miss.append(t)
        else: links.append(l)
    pages[k] = {'text': p.get('text') or '', 'files': files, 'video': v, 'links': links}
# 微积分经验书：lessons/calc-<技能>.<序号>/ 有动画页就自动挂上，不用先在导图上加链接
nodes = rows('paths.jsonl')[CFG['def']]['nodes']
for k, v in sorted(nodes.items()):
    if not k.startswith('cbk'): continue
    n = f"{nodes[v['p']]['o']}.{v['o']}"; u = f'lessons/calc-{n}/index.html'
    p = pages.setdefault(k, {'text': '', 'files': [], 'video': None, 'links': []})
    if os.path.exists(f'{lessons}/calc-{n}/index.html') and not any(l['url'] == u for l in p['links']):
        shutil.copytree(f'{lessons}/calc-{n}', f'{out}/lessons/calc-{n}', dirs_exist_ok=True)
        p['links'].insert(0, {'title': f"{n} {v['zh']} · 理论篇", 'url': u})
if os.path.isdir(f'{lessons}/_shared'): shutil.copytree(f'{lessons}/_shared', f'{out}/lessons/_shared', dirs_exist_ok=True)
data = {'map': {'config': CFG, **rows('tree.jsonl')}, 'paths': rows('paths.jsonl'), 'pages': pages}
json.dump(data, open(out + '/data.json', 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
h = open(f'{raw}/index.html', encoding='utf8').read()
def sub(a, b):
    global h
    assert h.count(a) == 1, (h.count(a), a[:80]); h = h.replace(a, b)
sub('<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;700&display=swap" rel="stylesheet">',
    '<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;700&display=swap" rel="stylesheet" media="print" onload="this.media=\'all\'">')
sub('<main id="stage"', '<script src="static-api.js"></script>\n<main id="stage"')
sub('''<a href="${esc(x.url)}" target="_blank" rel="noopener">▶ ${esc(x.title||x.url)}</a>''',
    '''${x.pending?`<span class="none">▶ ${esc(x.title)}（上线时放入）</span>`:`<a href="${esc(x.url)}" target="_blank" rel="noopener">▶ ${esc(x.title||x.url)}</a>`}''')
sub('''`<div class="vid"><video controls preload="metadata" src="/_blob/${esc(pg.video.id)}"></video></div>`''',
    '''(pg.video.pending?`<p class="none">${esc(pg.video.name)}（上线时放入）</p>`:`<div class="vid"><video controls preload="metadata" src="${esc(encodeURI(pg.video.url))}"></video></div>`)''')
sub('''<button class="btn sm" data-dl="${i}">下载</button>''',
    '''${f.pending?'<span class="none">上线时放入</span>':`<a class="btn sm" style="text-decoration:none;color:inherit" href="${esc(encodeURI(f.url))}" download="${esc(f.name)}" target="_blank" rel="noopener">下载</a>`}''')
sub("fetch('/_blob/'+f.id)", 'fetch(encodeURI(f.url))')
sub('const C=window.claude;', 'const C=window.mapData;')
sub(r"/^https:\/\//.test(x.url)):[]}", r"(x.pending||/^(https:\/\/|lessons\/)/.test(x.url))):[]}")
sub("msg('请在 Claude 中打开这个页面。')", "msg('页面没有载入完整，请刷新。')")
open(out + '/index.html', 'w', encoding='utf8').write(h)
for f in ('elk-api.js', 'elk-worker.min.js', 'elk.bundled.js', 'tex-svg.js'): shutil.copyfile(f'{raw}/{f}', f'{out}/{f}')
shutil.copyfile(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'static-api.js'), out + '/static-api.js')
open(out + '/.nojekyll', 'w').close()
print('缺', len(miss), '个媒体；站点', round(sum(os.path.getsize(os.path.join(a, f)) for a, _, fs in os.walk(out) for f in fs) / 1e6, 1), 'MB')
