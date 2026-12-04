# 工程英语

一个安卓 App，帮准备做大模型工程师的人每天课下学英语：技术英语为主，日常英语为辅。

- **复习**：用 FSRS 遗忘曲线算法安排。忘得快的卡片会更早再出现。
- **离线词典**：4.9 万词，支持英查中、中查英、变形反查。每个词按词性列出全部意思、用法、变形、英文释义和例句。可以把终端里的整句报错粘贴进来，拆成单词逐个查。
- **语法课**：从词性讲到从句、虚拟、倒装，最后一个单元是技术英语专题。学完的题进复习队列。
- **不联网，不要账号。**

下载：仓库 Releases 里的 `english-latest` → `english.apk`。新版直接覆盖安装，进度不丢，因为每次打包用的是同一个签名。

## 目录

```
english/
├── content/                     ← 内容源文件，平时只改这里
│   ├── tech_words.tsv           技术词：单词、中文、英文例句、例句中文、主题
│   ├── tech_sentences.tsv       技术整句：英文、中文、关键词(逗号隔开)、类型
│   ├── examples.tsv             词典例句：单词、英文、中文
│   ├── daily_fix.tsv            日常词卡片意思的人工修正：单词、意思
│   └── grammar.txt              语法课（格式写在文件开头）
├── tools/
│   ├── build_data.py            把 content/ 和 ECDICT 生成 app/src/main/assets/www/data/*.js
│   └── test_fsrs.js             遗忘曲线算法的测试
├── app/src/main/
│   ├── assets/www/              页面：index.html、app.css、app.js（页面逻辑）、fsrs.js（算法）
│   │   └── data/                ← 生成的，别手改
│   ├── java/cn/llmjourney/english/
│   │   ├── MainActivity.java    WebView 外壳 + JS 桥（AndroidBridge）
│   │   ├── Store.java           存档读写、每日自动留底
│   │   ├── Reminder.java        每日提醒
│   │   └── BootReceiver.java    开机后重新排提醒
│   └── res/                     图标、主题
├── debug.keystore               固定签名（让新版能覆盖安装）
└── CHANGELOG.md
```

打包流程在仓库根目录的 `.github/workflows/english-apk.yml`。改了 `english/` 下的任何文件推上去，就会自动执行：
1. 跑测试；
2. 检查页面脚本能不能解析；
3. 打 APK；
4. 发布到 `english-latest`。

构建日志记在 `english-buildlog` 分支。

## 加内容

1. 改 `content/` 里对应的文件。TSV 用 Tab 分隔；以 `#` 开头的行是注释。
2. 重新生成数据：
   ```bash
   # ECDICT 原始文件：https://github.com/skywind3000/ECDICT 的 ecdict.csv（约 66MB，不放进仓库）
   python3 tools/build_data.py /path/to/ecdict.csv
   ```
   - 格式不对时，脚本会说是哪个文件、第几行、错在哪，然后停下，不会生成半成品。
   - 会检查的问题：列数不对、单词重复、课号重复、选项不是 2 到 4 个、正确序号不是数字或超出范围。
3. 在电脑浏览器里打开 `app/src/main/assets/www/index.html` 看效果。没有安卓外壳时，进度存在浏览器的 localStorage 里。
4. 提交并推送，等自动打包。

### 注意：卡片 id 不要随便改

学习进度按卡片 id 记，id 的规则如下：

| 卡片 | id 规则 |
|---|---|
| 技术词 | `t:单词` |
| 整句 | `s:英文原句` |
| 日常词 | `d:单词` |
| 生词本 | `m:单词` |
| 语法题 | `g:课号#第几题`（从 0 数） |

所以：
- 改整句的英文、改语法题的**顺序**，等于换了一张新卡，旧进度会变成"孤儿"。孤儿不会显示，也不会算进统计，只是白占一点存档空间。
- 改题目文字、改中文、改解析，不影响进度。
- 新题加在一课的**最后面**。

## 学习进度的数据结构

存档是一个 JSON 文件。手机上它在 App 私有目录的 `english.json`，每天第一次保存前会自动复制一份到 `backups/`，最多留 7 份。"我的 → 导出备份"导出的是同一份内容。

```js
{
  app: 'gongju-english',          // 用来认出这是本 App 的备份
  v: 1,                           // 存档版本：STATE_VERSION
  cfg: { newTech, newDaily, newSent, retention, remind, remindH, remindM, theme },
  c:   { 卡片id: { st, s, d, due, last, reps, lapses } },   // FSRS 状态，见 fsrs.js
  my:  { 小写单词: { w, p, m, at, e? } },                  // 生词本；e 是查词时的原句
  days:{ 'YYYY-MM-DD': { nt, nd, ns, nm, r, xt } },        // 当天新学的技术词、日常词、整句、生词，复习次数，"再来几个"多给的额度
  log: [ { id, g, t } ],          // 每次评分，最多留 2 万条
  gl:  { 课号: { at, right, total } }   // 学完的语法课和小测成绩
}
```

改结构时：
1. 把 `app.js` 里的 `STATE_VERSION` 加 1；
2. 在 `migrate()` 里写旧版到新版的转换。

存档安全的几条规则：
- 比当前版本**新**的存档或备份会被拒绝，不会降级覆盖。
- 存档读不出来时，App 进入只读状态，不会用空进度覆盖原存档；原文件另存为 `english.broken.json`。
- 恢复备份前，当前进度先另存为 `english.before-import.json`。

## 复习算法

`fsrs.js` 是 FSRS-4.5，用的是官方的 17 个默认参数：
- 记忆强度 S、难度 D；
- 回忆概率 R(t) = (1 + 19/81 · t/S)^-0.5；
- 下次复习间隔：让回忆概率正好掉到"记住的把握"（默认 90%，可以在"我的"里调成 85% 或 95%）的那一天，限制在 1 到 365 天之间。

新卡或忘了的卡，会在 1 到 10 分钟后当天再出一次。

每天的复习队列：今天之内到期的复习卡，每 3 张插 1 张新卡。新卡由技术词、日常词、整句、生词本轮流出。

改算法后要跑：`node tools/test_fsrs.js`

## 许可

- 词典数据来自 [ECDICT](https://github.com/skywind3000/ECDICT)，MIT 许可。
- 其余内容（技术词、整句、例句、语法课、代码）为本仓库自写。
