"""Bundle dist/ assets and the worker modules into one Fetch handler at dist/server/index.js."""
from pathlib import Path
import base64, json, mimetypes, re

root = Path(__file__).resolve().parents[1]
dist = root / 'dist'
# Dependency order: each module may only use names defined by the modules before it.
modules = ['config', 'tracking', 'review-details', 'aggregate', 'review', 'handler']
# Relative imports between worker modules exist for tests and editors; the bundle shares one scope.
local_import = re.compile(r"^import\s+\{[^}]*\}\s+from\s+'\./[\w-]+\.mjs';\s*\n", re.M)

assets = {}
for path in sorted(dist.rglob('*')):
    if not path.is_file() or 'server' in path.relative_to(dist).parts:
        continue
    route = '/' + path.relative_to(dist).as_posix()
    media = mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
    assets[route] = [media, base64.b64encode(path.read_bytes()).decode()]

sources = []
for name in modules:
    text = (root / 'worker' / (name + '.mjs')).read_text()
    stripped = local_import.sub('', text)
    if re.search(r"^import\s", stripped, re.M):
        raise SystemExit(f'worker/{name}.mjs has an import the bundle cannot resolve')
    sources.append(stripped)

worker = dist / 'server' / 'index.js'
worker.parent.mkdir(exist_ok=True)
worker.write_text('const assets = ' + json.dumps(assets) + ';\n' +
    'const recovered = ' + (root / 'worker/recovered.json').read_text() + ';\n' + '\n'.join(sources))
