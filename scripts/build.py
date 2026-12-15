from pathlib import Path
import base64, json, mimetypes

root = Path(__file__).resolve().parents[1]
dist = root / 'dist'
assets = {}
for path in sorted(dist.rglob('*')):
    if not path.is_file() or 'server' in path.relative_to(dist).parts:
        continue
    route = '/' + path.relative_to(dist).as_posix()
    media = mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
    assets[route] = [media, base64.b64encode(path.read_bytes()).decode()]
worker = dist / 'server' / 'index.js'
worker.parent.mkdir(exist_ok=True)
worker.write_text('const assets = ' + json.dumps(assets) + ';\n' +
    'const recovered = ' + (root/'worker/recovered.json').read_text() + ';\n' +
    (root/'worker/tracking.mjs').read_text() + '\n' + (root/'worker/review-details.mjs').read_text() + '\n' + (root/'worker/review.mjs').read_text() + '\n' + (root/'worker/handler.mjs').read_text())
