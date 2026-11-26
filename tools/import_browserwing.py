#!/usr/bin/env python3
"""Convert BrowserWing builtin scripts (MIT) into myco web-automation script records.

    python3 tools/import_browserwing.py <browserwing>/builtin-scripts out.json

Writes {"scripts": [...], "skipped": [...]} for review; it does not touch
scripts/. Copy the scripts you want into scripts/<category>/<id>.json with a
status from a real-browser run, bump version for changed ones, then run
node tools/build.mjs. Scripts that splice parameters into JavaScript are
skipped: move the parameter into the URL or a typed step by hand.
"""
import json, glob, os, re, sys
src, out = sys.argv[1], sys.argv[2]
ok, skipped = [], []
for f in sorted(glob.glob(os.path.join(src, '*.json'))):
    if f.endswith('index.json'): continue
    d = json.load(open(f)); arr = d if isinstance(d, list) else d.get('scripts', [])
    for s in arr:
        reason = None; nodes = []
        params = [{"name": k, "type": "string", "required": True} for k in (s.get('variables') or {})]
        for i, a in enumerate(s['actions']):
            t = a.get('type'); nid = f"n{i+1}"
            if t == 'navigate' and a['url'] == 'about:blank':
                # Start on the API's own site so its fetch() is same-origin.
                hosts = re.findall(r"""https?://[^'"\s/]+""", ''.join(x.get('js_code', '') for x in s['actions']))
                if not hosts: reason = 'blank start page'; break
                a = {**a, 'url': hosts[0] + '/'}
            if t == 'navigate':
                nodes.append({"id": nid, "type": "navigate", "url": a['url'], "title": "打开页面"})
            elif t == 'sleep':
                ms = int(a.get('duration') or 1000)
                nodes.append({"id": nid, "type": "wait", "wait": "time", "ms": max(1, min(ms, 600000)), "title": f"等 {ms/1000:g} 秒"})
            elif t == 'evaluate':
                code = a.get('js_code', '')
                if '${' in code: reason = 'parameters spliced into JavaScript'; break
                code = code.strip()
                # BrowserWing evaluates an expression; our js step is a function body.
                if re.match(r'^\(\s*(async\s+)?(function\b|\(|[A-Za-z_$][\w$]*\s*=>)', code):
                    code = "return " + code
                if re.search(r'\bawait\b', code):
                    # Our js step is a plain function; run BrowserWing's top-level await inside an async one.
                    code = "return (async () => {\n" + code + "\n})();"
                n = {"id": nid, "type": "js", "code": code, "title": "提取数据"}
                if a.get('variable_name'): n['into'] = re.sub(r'[^A-Za-z0-9_]', '_', a['variable_name'])[:40]
                nodes.append(n)
            else:
                reason = f'unsupported action {t}'; break
        if reason:
            skipped.append({"id": s['id'], "name": s['name'], "reason": reason}); continue
        for i, n in enumerate(nodes): n['pos'] = [0, i * 128]
        rec = {"id": "bw_" + s['id'].removeprefix('builtin-').replace('-', '_'),
               "name": s.get('description') or s['name'],
               "description": f"来自 BrowserWing 内置脚本 {s['name']}（MIT）。" + ("需要先在 profile 里登录。" if s.get('requires_login') else ""),
               "start_url": nodes[0]['url'] if nodes and nodes[0]['type'] == 'navigate' and '${' not in nodes[0]['url'] else "",
               "source": "manual", "on_error": "stop", "params": params,
               "graph": {"nodes": nodes, "edges": [[nodes[i]['id'], nodes[i+1]['id']] for i in range(len(nodes)-1)]},
               "_meta": {"category": s.get('category'), "requires_login": bool(s.get('requires_login')), "origin": s['id']}}
        ok.append(rec)
json.dump({"scripts": ok, "skipped": skipped}, open(out, 'w'), ensure_ascii=False, indent=1)
print(len(ok), 'converted;', len(skipped), 'skipped')
for k in skipped: print('  skip', k['id'], '-', k['reason'])
