#!/usr/bin/env python3
"""
把 content/ 里的词表、句子表，加上开源词典 ECDICT，生成 App 用的数据文件。

用法（在 english/ 目录下运行）：
    python3 tools/build_data.py /路径/到/ecdict.csv

输出（都在 app/src/main/assets/www/data/ 里，App 直接读）：
    cards.js      学习卡片：技术词、整句、日常词
    dict_a.js …   离线词典，按首字母分成 26 个文件，查哪个字母才加载哪个
    zh.js         中文反查用的小索引（常用词）
    meta.js       数据版本、条数

ECDICT 来自 https://github.com/skywind3000/ECDICT（MIT 许可），完整版 60 多 MB，
不放进仓库；这里只挑常用的约 5 万条，生成后的文件放进仓库，CI 打包不需要再下载。
"""
import csv
import json
import os
import re
import sys
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CONTENT = os.path.join(ROOT, "content")
OUT = os.path.join(ROOT, "app", "src", "main", "assets", "www", "data")

TAGS = {"zk": "中考", "gk": "高考", "cet4": "四级", "cet6": "六级", "ky": "考研",
        "toefl": "托福", "ielts": "雅思", "gre": "GRE"}
EXCH = {"p": "过去式", "d": "过去分词", "i": "现在分词", "3": "三单", "r": "比较级",
        "t": "最高级", "s": "复数"}
DAILY_COUNT = 3000      # 日常词取词频最高的多少个
ZH_INDEX_LIMIT = 25000  # 中文反查索引收多少个常用词


def read_tsv(name, ncol):
    rows = []
    with open(os.path.join(CONTENT, name), encoding="utf-8") as f:
        for no, line in enumerate(f, 1):
            line = line.rstrip("\n")
            if not line.strip() or line.startswith("#"):
                continue
            parts = line.split("\t")
            if len(parts) != ncol:
                sys.exit(f"{name} 第 {no} 行应该有 {ncol} 列，实际 {len(parts)} 列：{line}")
            rows.append([p.strip() for p in parts])
    return rows


def clean_trans(t):
    t = t.replace("\\n", "\n").replace("\\r", "")
    lines = [x.strip() for x in t.split("\n") if x.strip()]
    return lines


def short_meaning(lines, limit=40, exchange=""):
    """日常词卡片背面和中文反查用的简短意思。
    - 去掉 [计] [医] [网络] 这类专业领域行；
    - 有 aux. 的（can、will）把 aux. 排第一（按动词变形把动词提前试过，会把 arm、table 这类名词弄错，所以不做）；
    - 每行最多留 3 个意思，最多 2 行，太长就截断。
    人工修正写在 content/daily_fix.tsv，优先级最高（在 main 里处理）。"""
    keep = [x for x in lines if not x.startswith("[")] or lines
    def rank(x):
        if x.startswith("aux."):
            return 0
        return 2
    keep = sorted(keep, key=rank)        # sorted 是稳定排序，同一档保持原来的顺序
    out = []
    for x in keep[:2]:
        m = re.match(r"([a-z]+\.)\s*(.*)", x)
        head, body = (m.group(1) + " ", m.group(2)) if m else ("", x)
        out.append(head + "，".join(re.split(r"\s*[,，]\s*", body)[:3]))
    s = "；".join(out)
    return s if len(s) <= limit else s[:limit] + "…"


def load_ecdict(path):
    csv.field_size_limit(10 ** 9)
    entries = {}
    with open(path, encoding="utf-8") as f:
        for x in csv.DictReader(f):
            w = x["word"]
            if not re.fullmatch(r"[A-Za-z][A-Za-z\-' ]{0,30}", w):
                continue
            tag = x["tag"] or ""
            bnc = int(x["bnc"] or 0)
            frq = int(x["frq"] or 0)
            col = int(x["collins"]) if (x["collins"] or "").isdigit() else 0
            ox = x["oxford"] == "1"
            if not (tag or col or ox or 0 < bnc <= 40000 or 0 < frq <= 40000):
                continue
            lines = clean_trans(x["translation"])
            if not lines:
                continue
            defs = clean_trans(x["definition"])[:4]
            entries[w.lower()] = {
                "w": w, "p": x["phonetic"] or "", "t": lines,
                "g": [TAGS[k] for k in tag.split() if k in TAGS] + (["柯林斯%d星" % col] if col else []),
                "x": x["exchange"] or "", "f": frq or 10 ** 7, "b": bnc or 10 ** 7,
                "pos": x["pos"] or "", "def": defs,
            }
    return entries


def parse_exchange(ex):
    out = {}
    for part in ex.split("/"):
        if ":" in part:
            k, v = part.split(":", 1)
            out[k] = v
    return out


def read_grammar():
    """读 content/grammar.txt，格式见那个文件开头的说明。"""
    units, unit, lesson = [], None, None
    with open(os.path.join(CONTENT, "grammar.txt"), encoding="utf-8") as f:
        for no, raw in enumerate(f, 1):
            line = raw.strip()
            if not line or (line.startswith("# ") or line == "#"):
                continue
            def fail(msg):
                sys.exit(f"grammar.txt 第 {no} 行：{msg}：{line}")
            if line.startswith("### "):
                unit = {"name": line[4:].strip(), "lessons": []}
                units.append(unit)
            elif line.startswith("## "):
                if unit is None:
                    fail("第一课前面要先写一个 ### 单元名")
                num, _, title = line[3:].partition("|")
                lesson = {"id": "L" + num.strip(), "title": title.strip(), "rule": "", "say": [], "ex": [], "warn": [], "q": []}
                unit["lessons"].append(lesson)
            else:
                if lesson is None:
                    fail("在 ## 课 前面出现了内容")
                tag, sep, body = line.partition("：")
                if not sep:
                    fail("缺少中文冒号")
                body = body.strip()
                if tag == "规则":
                    lesson["rule"] = body
                elif tag == "讲":
                    lesson["say"].append(body)
                elif tag == "易错":
                    lesson["warn"].append(body)
                elif tag == "例":
                    parts = [p.strip() for p in body.split("|")]
                    if len(parts) != 3:
                        fail("例 要写成 英文 | 中文 | 说明")
                    lesson["ex"].append(parts)
                elif tag == "题":
                    parts = [p.strip() for p in body.split("|")]
                    if len(parts) != 4:
                        fail("题 要写成 题干 | 选项1 / 选项2 / 选项3 | 正确序号 | 解析")
                    opts = [o.strip() for o in parts[1].split(" / ")]
                    if not parts[2].isdigit():
                        fail("正确序号要写数字（1、2、3）")
                    ans = int(parts[2]) - 1
                    if not 2 <= len(opts) <= 4:
                        fail("选项要 2 到 4 个，用 ' / ' 隔开")
                    if not 0 <= ans < len(opts):
                        fail("正确序号超出了选项个数")
                    lesson["q"].append({"q": parts[0], "o": opts, "a": ans, "why": parts[3]})
                else:
                    fail("不认识的标记 " + tag)
    ids = [l["id"] for u in units for l in u["lessons"]]
    if len(ids) != len(set(ids)):
        sys.exit("grammar.txt 里有重复的课号")
    return units


def js(name, var, obj):
    path = os.path.join(OUT, name)
    with open(path, "w", encoding="utf-8") as f:
        f.write(f"window.{var}=" + json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + ";\n")
    return os.path.getsize(path)


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    os.makedirs(OUT, exist_ok=True)
    d = load_ecdict(sys.argv[1])

    # ---------- 卡片 ----------
    tech = []
    seen = set()
    for w, zh, ex, exzh, topic in read_tsv("tech_words.tsv", 5):
        key = w.lower()
        if key in seen:
            sys.exit(f"tech_words.tsv 里 {w} 重复了")
        seen.add(key)
        e = d.get(key)
        tech.append({"id": "t:" + key, "w": w, "p": e["p"] if e else "", "m": zh,
                     "e": ex, "ez": exzh, "tp": topic})
    sent = []
    for en, zh, keys, kind in read_tsv("tech_sentences.tsv", 4):
        sent.append({"id": "s:" + en, "w": en, "m": zh, "k": keys.split(), "tp": kind})
    fix = {}
    for w, m in read_tsv("daily_fix.tsv", 2):
        if w.lower() in fix:
            sys.exit(f"daily_fix.tsv 里 {w} 重复了")
        fix[w.lower()] = m
    daily = []
    for e in sorted(d.values(), key=lambda e: (e["f"], e["b"])):
        if e["f"] >= 10 ** 7 or len(daily) >= DAILY_COUNT:
            break
        key = e["w"].lower()
        if key in seen or not re.fullmatch(r"[a-z]{2,}", e["w"]):
            continue                       # 只要普通的小写单词：跳过 Mr、American、n't 这类
        daily.append({"id": "d:" + key, "w": e["w"], "p": e["p"], "m": fix.get(key) or short_meaning(e["t"], 40, e["x"]), "tp": "日常"})
    ex = {}
    for c in tech:
        ex.setdefault(c["w"].lower(), []).append([c["e"], c["ez"]])
    for w, en, zh in read_tsv("examples.tsv", 3):
        ex.setdefault(w.lower(), []).append([en, zh])
    sizes = {"cards.js": js("cards.js", "CARDS", {"tech": tech, "sent": sent, "daily": daily})}
    sizes["examples.js"] = js("examples.js", "EXAMPLES", ex)
    sizes["grammar.js"] = js("grammar.js", "GRAMMAR", read_grammar())

    # ---------- 词典（按首字母分块）+ 词形变化反查 ----------
    buckets = {}
    lemma = {}
    for key, e in d.items():
        first = key[0] if key[0].isalpha() else "a"
        # 词条固定 8 格：0 单词 1 音标 2 中文释义行 3 标签 4 变形 5 词性分布 6 英文释义 7（可选）它是谁的变形
        buckets.setdefault(first, {})[key] = [e["w"], e["p"], e["t"], e["g"], e["x"], e["pos"], e["def"]]
        ex = parse_exchange(e["x"])
        for k, form in ex.items():
            if k in EXCH and form and form.lower() != key:
                lemma.setdefault(form.lower(), [])
                tag = [e["w"], EXCH[k]]
                if tag not in lemma[form.lower()]:
                    lemma[form.lower()].append(tag)
    for form, src in lemma.items():
        first = form[0] if form[0].isalpha() else "a"
        b = buckets.setdefault(first, {})
        if form not in b:
            b[form] = ["@", src]           # 只是某个词的变形，指回原形
        else:
            b[form].append(src)            # 本身也是词条，顺便记下"也是谁的变形"
    for letter in "abcdefghijklmnopqrstuvwxyz":
        sizes[f"dict_{letter}.js"] = js(f"dict_{letter}.js", f"DICT_{letter.upper()}", buckets.get(letter, {}))

    # ---------- 中文反查索引 ----------
    common = sorted(d.values(), key=lambda e: (min(e["f"], e["b"])))[:ZH_INDEX_LIMIT]
    zh = [[e["w"], fix.get(e["w"].lower()) or short_meaning(e["t"], 30, e["x"])] for e in common]
    sizes["zh.js"] = js("zh.js", "ZH", zh)

    meta = {"built": date.today().isoformat(), "tech": len(tech), "sent": len(sent),
            "daily": len(daily), "dict": len(d), "source": "ECDICT (MIT)"}
    sizes["meta.js"] = js("meta.js", "META", meta)
    total = sum(sizes.values())
    print(json.dumps(meta, ensure_ascii=False))
    print(f"一共 {len(sizes)} 个文件，{total / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
