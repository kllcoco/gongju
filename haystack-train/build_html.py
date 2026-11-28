# 把 src/data.json（内置文章）塞进 src/app.html，生成安卓用的 index.html
import json, pathlib
root = pathlib.Path(__file__).parent
data = json.loads((root / 'src/data.json').read_text(encoding='utf-8'))
html = (root / 'src/app.html').read_text(encoding='utf-8').replace('__DATA__', json.dumps(data, ensure_ascii=False))
(root / 'android/app/src/main/assets/index.html').write_text(html, encoding='utf-8')
