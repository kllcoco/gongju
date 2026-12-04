/*
 * 工程英语 —— 页面逻辑。
 *
 * 文件分区（从上往下）：
 *   1. 工具函数
 *   2. 存储：学习进度存在一个 JSON 里（手机上由 Java 写进 App 私有目录；电脑浏览器里存 localStorage）
 *   3. 卡片：从 data/cards.js（技术词、整句、日常词）和"我的生词本"取卡片
 *   4. 今天：排今天的复习队列 + 学习卡片
 *   5. 词典：按首字母懒加载 data/dict_x.js，支持词形变化反查、中文反查
 *   6. 词库：按牌组浏览所有卡片和掌握程度
 *   7. 语法：单元 → 课 → 讲解、例句、小测；学完的题进复习队列
 *   8. 我的：统计、设置、备份/恢复
 *   9. 启动、返回键、和 Java 的接口
 *
 * 学习进度的数据结构见 README.md 的"数据结构"一节。改结构时把 STATE_VERSION 加 1，并在 migrate() 里写升级。
 */
(function () {
  'use strict';

  /* ===================== 1. 工具函数 ===================== */
  var B = window.AndroidBridge || null;          // 手机上由 Java 注入；电脑浏览器里没有
  var F = window.FSRS;
  var CARDS = window.CARDS || { tech: [], sent: [], daily: [] };
  var META = window.META || {};
  var GRAMMAR = window.GRAMMAR || [];
  var EXAMPLES = window.EXAMPLES || {};
  var LESSON = {}, LESSON_ORDER = [];
  GRAMMAR.forEach(function (u) { u.lessons.forEach(function (l) { l.unit = u.name; LESSON[l.id] = l; LESSON_ORDER.push(l.id); }); });
  var MIN = F.MIN, DAY = F.DAY;
  var view = document.getElementById('view');

  function $(sel, el) { return (el || document).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function now() { return Date.now(); }
  function shuffle(n) {
    var a = [];
    for (var i = 0; i < n; i++) a.push(i);
    for (var j = n - 1; j > 0; j--) { var k = Math.floor(Math.random() * (j + 1)); var t = a[j]; a[j] = a[k]; a[k] = t; }
    return a;
  }
  function dayKey(t) {
    var d = new Date(t || now());
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  function endOfToday() { var d = new Date(); d.setHours(23, 59, 59, 999); return d.getTime(); }
  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.h);
    toast.h = setTimeout(function () { t.hidden = true; }, 1800);
  }
  function speak(text) {
    if (!text) return;
    if (B && B.speak) { B.speak(text); return; }
    if (window.speechSynthesis) {
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 0.9;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } else {
      toast('这个浏览器不能朗读');
    }
  }

  /* ===================== 2. 存储 ===================== */
  var STATE_VERSION = 1;
  var LS_KEY = 'eng-state-v1';
  var LOG_MAX = 20000;

  function defaults() {
    return {
      v: STATE_VERSION,
      cfg: { newTech: 10, newDaily: 5, newSent: 3, retention: 0.9, remind: true, remindH: 20, remindM: 30, theme: 'auto' },
      c: {},       // 卡片进度：{ 卡片id: {st, s, d, due, last, reps, lapses} }
      my: {},      // 生词本：{ 小写单词: {w, p, m, at} }
      days: {},    // 每天做了多少：{ '2026-12-04': {nt, nd, ns, nm, r, xt} }，xt 是"再来几个"多给的技术词额度
      log: [],     // 每次评分：{id, g, t}
      gl: {}       // 学完的语法课：{ 'L12': {at, right, total} }
    };
  }
  function migrate(o) {
    var d = defaults();
    if (!o || typeof o !== 'object') return d;
    o.cfg = Object.assign(d.cfg, o.cfg || {});
    o.c = o.c || {};
    o.my = o.my || {};
    o.days = o.days || {};
    o.log = o.log || [];
    o.gl = o.gl || {};
    o.v = STATE_VERSION;
    return o;
  }
  var APP_ID = 'gongju-english';
  var readOnly = false;     // 存档读不出来时为 true：先不保存，免得用空进度把原存档盖掉
  function loadState() {
    var raw = '';
    try { raw = B && B.load ? B.load() : (localStorage.getItem(LS_KEY) || ''); } catch (e) { raw = ''; }
    if (!raw) return defaults();
    try {
      var o = JSON.parse(raw);
      if (o && o.v > STATE_VERSION) throw new Error('存档是更新版本的 App 写的');
      return migrate(o);
    } catch (e) {
      readOnly = true;
      try { if (B && B.keep) B.keep('english.broken.json', raw); else localStorage.setItem(LS_KEY + '-broken', raw); } catch (e2) { /* 尽力而为 */ }
      return defaults();
    }
  }
  var S = loadState();
  function save() {
    if (readOnly) { toast('存档读取失败，这次不保存。请去「我的」从备份恢复'); return; }
    if (S.log.length > LOG_MAX) S.log = S.log.slice(-LOG_MAX);
    S.app = APP_ID;
    var text = JSON.stringify(S);
    try {
      var r = B && B.save ? B.save(text) : (localStorage.setItem(LS_KEY, text), 'ok');
      if (r !== 'ok') toast('保存失败：' + r);
    } catch (e) {
      toast('保存失败：' + e.message);
    }
  }
  function today() {
    var k = dayKey();
    if (!S.days[k]) S.days[k] = { nt: 0, nd: 0, ns: 0, nm: 0, r: 0 };
    if (!S.days[k].xt) S.days[k].xt = 0;
    return S.days[k];
  }

  /* ===================== 3. 卡片 ===================== */
  var DECKS = [
    { key: 'tech', prefix: 't:', name: '技术词', cfg: 'newTech', cnt: 'nt' },
    { key: 'sent', prefix: 's:', name: '整句', cfg: 'newSent', cnt: 'ns' },
    { key: 'daily', prefix: 'd:', name: '日常词', cfg: 'newDaily', cnt: 'nd' }
  ];
  var BY_ID = {};
  DECKS.forEach(function (dk) { (CARDS[dk.key] || []).forEach(function (c) { BY_ID[c.id] = c; }); });

  function cardData(id) {
    if (BY_ID[id]) return BY_ID[id];
    if (id.indexOf('m:') === 0) {
      var m = S.my[id.slice(2)];
      if (m) return { id: id, w: m.w, p: m.p, m: m.m, e: m.e, ez: m.e ? '（你查这个词时的原句）' : '', tp: '生词本' };
    }
    if (id.indexOf('g:') === 0) {      // 语法题：g:课号#第几题，比如 g:L12#0
      var p = id.slice(2).split('#'), L = LESSON[p[0]], q = L && L.q[+p[1]];
      if (q) return { id: id, w: q.q, m: q.o[q.a], tp: L.title, gq: q, lesson: L };
    }
    return null;
  }
  function deckName(id) {
    return { 't:': '技术词', 's:': '整句', 'd:': '日常词', 'm:': '生词本', 'g:': '语法' }[id.slice(0, 2)] || '';
  }
  function levelChip(id) {
    var lv = F.level(S.c[id]);
    var cls = { '新': '', '不牢': 'weak', '巩固中': 'mid', '已掌握': 'ok' }[lv];
    return '<span class="chip ' + cls + '">' + lv + '</span>';
  }

  /* ===================== 4. 今天 ===================== */
  var session = null;   // { queue: [id...], done: n, total: n, cur: id, flipped: bool }

  /** 排今天的队列：先到期复习的，再按每天的新词额度插入新卡（技术词、日常词、整句轮流出）。 */
  function buildQueue() {
    var t = now(), end = endOfToday();
    // 复习卡：今天之内到期的都算（和「我的」页的统计一致）；短期重学的卡要等到点
    var due = Object.keys(S.c).filter(function (id) {
      var c = S.c[id];
      return c.st && (c.st === F.RELEARN ? c.due <= t : c.due <= end) && cardData(id);
    }).sort(function (a, b) { return S.c[a].due - S.c[b].due; });
    var d = today();
    var fresh = [];
    DECKS.forEach(function (dk) {
      var left = Math.max(0, S.cfg[dk.cfg] + (dk.key === 'tech' ? d.xt : 0) - d[dk.cnt]);
      var pick = [];
      var list = CARDS[dk.key] || [];
      for (var i = 0; i < list.length && pick.length < left; i++) if (!S.c[list[i].id]) pick.push(list[i].id);
      fresh.push(pick);
    });
    var mine = Object.keys(S.my).filter(function (k) { return !S.c['m:' + k]; })
      .sort(function (a, b) { return S.my[a].at - S.my[b].at; }).map(function (k) { return 'm:' + k; });
    fresh.push(mine);
    var mixed = [];
    for (var r = 0; fresh.some(function (l) { return r < l.length; }); r++) {
      fresh.forEach(function (l) { if (r < l.length) mixed.push(l[r]); });
    }
    // 复习和新卡穿插：每 3 张复习插 1 张新卡，免得一上来全是新的或全是旧的
    var q = [];
    var i = 0, j = 0;
    while (i < due.length || j < mixed.length) {
      for (var n = 0; n < 3 && i < due.length; n++) q.push(due[i++]);
      if (j < mixed.length) q.push(mixed[j++]);
    }
    return q;
  }
  function learningSoon() {
    var t = now(), end = endOfToday();
    return Object.keys(S.c).filter(function (id) {
      var c = S.c[id];
      return c.st === F.RELEARN && c.due > t && c.due <= end;
    }).map(function (id) { return S.c[id].due; }).sort();
  }

  function renderToday() {
    setTitle('今天', dayKey());
    if (session && session.cur) return renderCard();
    var q = buildQueue();
    var d = today();
    var studied = d.nt + d.nd + d.ns + d.nm + d.r;
    var nNew = q.filter(function (id) { return !S.c[id]; }).length;
    var nRev = q.length - nNew;
    var soon = learningSoon();
    var html = '<div class="card"><div class="stats3">' +
      '<div><b>' + nRev + '</b><span>待复习</span></div>' +
      '<div><b>' + nNew + '</b><span>新卡</span></div>' +
      '<div><b>' + studied + '</b><span>今天已学</span></div></div></div>';
    if (q.length) {
      html += '<button class="btn block" id="go">开始（' + q.length + ' 张）</button>' +
        '<p class="hint">技术英语为主，日常英语为辅；按遗忘曲线安排，忘得快的会更早再出现。</p>';
    } else if (soon.length) {
      html += '<div class="card empty">刚学的 ' + soon.length + ' 张卡，' + F.human(soon[0] - now()) +
        '后再看一遍<br><button class="btn ghost" id="refresh" style="margin-top:12px">刷新</button></div>';
    } else {
      html += '<div class="card empty">今天的都学完了 🎉<br><span class="small">想多学点：去「我的」把每天新卡调多，或者去词典查词加进生词本。</span>' +
        (techLeft() ? '<br><button class="btn ghost" id="more" style="margin-top:12px">再来 5 个技术词</button>' : '') + '</div>';
    }
    html += streakCard();
    view.innerHTML = html;
    var go = $('#go');
    if (go) go.onclick = function () { startSession(q); };
    var rf = $('#refresh');
    if (rf) rf.onclick = renderToday;
    var more = $('#more');
    if (more) more.onclick = function () { today().xt += 5; save(); renderToday(); };
  }
  function techLeft() { return (CARDS.tech || []).some(function (c) { return !S.c[c.id]; }); }
  function streakCard() {
    var s = streak();
    return '<div class="card"><b>连续学习 ' + s + ' 天</b><div class="small muted">每天学一点，比一天学很多记得牢。离线词典 ' +
      (META.dict || 0).toLocaleString() + ' 词，在「词典」里查。</div></div>';
  }
  function streak() {
    var n = 0, t = new Date();
    if (!active(dayKey(t))) t.setDate(t.getDate() - 1);   // 今天还没学，不算断
    while (active(dayKey(t))) { n++; t.setDate(t.getDate() - 1); }
    return n;
  }
  function active(k) {
    var d = S.days[k];
    return !!d && (d.nt + d.nd + d.ns + d.nm + d.r) > 0;
  }

  function startSession(q) {
    session = { queue: q.slice(), done: 0, total: q.length, cur: null, flipped: false };
    nextCard();
  }
  function nextCard() {
    if (!session) return renderToday();
    // 短期重学到点了的卡，插到最前面
    var t = now();
    var back = Object.keys(S.c).filter(function (id) {
      var c = S.c[id];
      return c.st === F.RELEARN && c.due <= t && session.queue.indexOf(id) < 0 && id !== session.cur;
    });
    session.queue = back.concat(session.queue);
    session.cur = session.queue.shift() || null;
    session.flipped = false;
    session.order = null;
    session.picked = null;
    if (!session.cur) { session = null; toast('这一轮学完了'); return renderToday(); }
    renderCard();
  }
  function renderCard() {
    var id = session.cur, c = cardData(id);
    if (!c) { return nextCard(); }
    if (c.gq) return renderGrammarCard(c);
    var isSent = id.indexOf('s:') === 0;
    var st = S.c[id];
    setTitle(st ? '复习' : '新卡', deckName(id) + (c.tp && c.tp !== deckName(id) ? ' · ' + c.tp : ''));
    var pct = session.total ? Math.round(session.done / session.total * 100) : 0;
    var html = '<div class="progress"><div style="width:' + pct + '%"></div></div>' +
      '<div class="card study"><div class="front">' +
      '<div class="word' + (isSent ? ' sentence' : '') + '">' + esc(c.w) + '</div>' +
      (c.p ? '<div class="phon">/' + esc(c.p) + '/</div>' : '') +
      '<div style="margin-top:14px"><button class="speak" id="say">🔊</button></div></div>';
    if (!session.flipped) {
      html += '<div class="grades" style="grid-template-columns:1fr"><button class="btn block" id="flip">看答案</button></div>' +
        '<p class="hint">' + (isSent ? '先在心里把这句话翻成中文' : '先在心里说出它的中文意思') + '，再点"看答案"</p>';
    } else {
      html += '<div class="back"><div class="mean">' + esc(c.m) + '</div>';
      if (c.e) html += '<div class="ex"><div class="en">' + esc(c.e) + '</div><div class="muted">' + esc(c.ez) + '</div></div>';
      if (c.k && c.k.length) html += '<div class="small muted" style="margin-top:10px">关键词：' + c.k.map(function (k) {
        return '<a href="#" data-look="' + esc(k) + '">' + esc(k) + '</a>';
      }).join('，') + '</div>';
      if (!isSent) html += '<div id="full" class="full"><div class="small muted">正在取完整释义…</div></div>';
      html += '</div>';
      var pv = F.preview(st || {}, now(), S.cfg.retention);
      var names = ['忘了', '模糊', '记得', '很熟'];
      html += '<div class="grades">' + names.map(function (n, i) {
        return '<button class="g' + (i + 1) + '" data-g="' + (i + 1) + '">' + n + '<small>' + F.human(pv[i]) + '</small></button>';
      }).join('') + '</div>';
    }
    html += '</div><p class="hint">' + (session.done + 1) + ' / ' + Math.max(session.total, session.done + 1) +
      '　<a href="#" id="quit">先停一下</a></p>';
    view.innerHTML = html;
    $('#say').onclick = function () { speak(c.w); };
    var fl = $('#flip');
    if (fl) fl.onclick = function () { session.flipped = true; renderCard(); if (!isSent) speak(c.w); };
    $$('[data-g]').forEach(function (b) { b.onclick = function () { gradeCur(+b.getAttribute('data-g')); }; });
    $$('[data-look]').forEach(function (a) {
      a.onclick = function (e) { e.preventDefault(); openEntrySheet(a.getAttribute('data-look')); };
    });
    $('#quit').onclick = function (e) { e.preventDefault(); session = null; renderToday(); };
    if (session.flipped && !isSent) {
      var want = id;
      lookup(c.w).then(function (r) {
        var box = $('#full');
        if (!box || !session || session.cur !== want) return;
        box.innerHTML = r ? '<div class="full-h">完整释义</div>' + entryCore(r, c.e) : '';
        bindEntry(box, c.w);
      }).catch(function () { var box = $('#full'); if (box) box.innerHTML = ''; });
    }
  }
  /** 语法复习卡：题目 + 打乱顺序的选项，点一个就判对错，然后按对错自动打分（错 = 忘了，对 = 记得）。 */
  function renderGrammarCard(c) {
    var q = c.gq;
    if (!session.order) session.order = shuffle(q.o.length);
    setTitle('复习', '语法 · ' + c.tp);
    var pct = session.total ? Math.round(session.done / session.total * 100) : 0;
    var html = '<div class="progress"><div style="width:' + pct + '%"></div></div><div class="card study">' +
      '<div class="small muted">' + esc(c.lesson.unit) + ' · 第 ' + esc(c.lesson.id.slice(1)) + ' 课</div>' +
      '<div class="gq">' + esc(q.q) + '</div>' + optsHtml(q, session.order, session.picked);
    if (session.picked != null) {
      var ok = session.picked === q.a;
      html += '<div class="why ' + (ok ? 'ok' : 'bad') + '"><b>' + (ok ? '答对了' : '答错了，正确答案：' + esc(q.o[q.a])) + '</b><br>' + esc(q.why) + '</div>' +
        '<div class="grades" style="grid-template-columns:1fr 1fr"><button class="btn ghost" id="glesson">回去看这一课</button>' +
        '<button class="btn" id="gnext">继续</button></div>';
    } else {
      html += '<p class="hint">点你认为对的那个</p>';
    }
    html += '</div><p class="hint">' + (session.done + 1) + ' / ' + Math.max(session.total, session.done + 1) +
      '　<a href="#" id="quit">先停一下</a></p>';
    view.innerHTML = html;
    $$('[data-o]').forEach(function (b) {
      b.onclick = function () { if (session.picked == null) { session.picked = +b.getAttribute('data-o'); renderGrammarCard(c); } };
    });
    var nx = $('#gnext');
    if (nx) nx.onclick = function () { gradeCur(session.picked === q.a ? 3 : 1); };
    var gl = $('#glesson');
    if (gl) gl.onclick = function () { openLesson(c.lesson.id); };
    $('#quit').onclick = function (e) { e.preventDefault(); session = null; renderToday(); };
  }
  /** 选项按钮。order 是显示顺序；picked 是选了原来的第几个（还没选就是 null）。 */
  function optsHtml(q, order, picked) {
    return '<div class="opts">' + order.map(function (i, n) {
      var cls = '';
      if (picked != null) cls = i === q.a ? ' right' : (i === picked ? ' wrong' : ' dim');
      return '<button class="opt' + cls + '" data-o="' + i + '"><i>' + 'ABCD'[n] + '</i>' + esc(q.o[i]) + '</button>';
    }).join('') + '</div>';
  }
  function gradeCur(g) {
    var id = session.cur, t = now();
    var wasNew = !S.c[id];
    S.c[id] = F.grade(S.c[id] || {}, g, t, S.cfg.retention);
    var d = today();
    var cnt = { 't:': 'nt', 'd:': 'nd', 's:': 'ns', 'm:': 'nm' }[id.slice(0, 2)];
    if (wasNew && cnt) d[cnt] += 1;
    else d.r += 1;
    S.log.push({ id: id, g: g, t: t });
    save();
    session.done += 1;
    nextCard();
  }

  /* ===================== 5. 词典 ===================== */
  var dictCache = {};
  function loadScript(src) {
    return new Promise(function (ok, fail) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = ok;
      s.onerror = function () { fail(new Error('加载失败：' + src)); };
      document.head.appendChild(s);
    });
  }
  function dictFor(letter) {
    letter = /[a-z]/.test(letter) ? letter : 'a';
    // 缓存的是 Promise：连续打字时同一个文件只加载一次
    if (!dictCache[letter]) {
      dictCache[letter] = loadScript('data/dict_' + letter + '.js').then(function () {
        return window['DICT_' + letter.toUpperCase()] || {};
      }, function (e) { delete dictCache[letter]; throw e; });
    }
    return dictCache[letter];
  }
  /** 查一个词。返回 {key, entry, forms}：entry 是 [单词, 音标, 中文释义行[], 标签[], 变形串, 词性分布, 英文释义[], 原形表]；forms 是"它是谁的什么形式"。 */
  function lookup(word) {
    var key = word.trim().toLowerCase();
    if (!key) return Promise.resolve(null);
    return dictFor(key[0]).then(function (d) {
      var v = d[key];
      if (!v) return null;
      if (v[0] === '@') {
        var base = v[1][0][0];
        return lookup(base).then(function (r) { return r && { key: r.key, entry: r.entry, forms: v[1], from: key }; });
      }
      return { key: key, entry: v, forms: v[7] || null };
    });
  }
  function searchEn(q) {
    var key = q.trim().toLowerCase();
    return dictFor(key[0]).then(function (d) {
      var out = [];
      if (d[key]) out.push(key);
      for (var k in d) {
        if (out.length >= 40) break;
        if (k !== key && k.indexOf(key) === 0) out.push(k);
      }
      return out.map(function (k) {
        var v = d[k];
        return v[0] === '@' ? { w: k, m: '→ ' + v[1].map(function (x) { return x[0] + ' 的' + x[1]; }).join('；') }
          : { w: v[0], m: (v[2][0] || '') };
      });
    });
  }
  function searchZh(q) {
    var go = function () {
      var out = [];
      for (var i = 0; i < window.ZH.length && out.length < 40; i++) {
        if (window.ZH[i][1].indexOf(q) >= 0) out.push({ w: window.ZH[i][0], m: window.ZH[i][1] });
      }
      return out;
    };
    if (!searchZh.p) searchZh.p = loadScript('data/zh.js').catch(function (e) { searchZh.p = null; throw e; });
    return searchZh.p.then(go);
  }

  var dictQuery = '';
  var passage = '';      // 粘贴进来的整句报错/英文，用来给生词本当例句
  function renderDict() {
    setTitle('词典', '离线 · ' + (META.dict || 0).toLocaleString() + ' 词');
    view.innerHTML = '<div class="search"><input id="q" type="search" placeholder="查单词、中文，或粘贴一整句报错" autocomplete="off" autocapitalize="off" spellcheck="false"></div>' +
      '<div id="res" class="list"></div>';
    var q = $('#q');
    q.value = dictQuery;
    q.oninput = function () { dictQuery = q.value; runSearch(); };
    runSearch();
  }
  function runSearch() {
    var res = $('#res');
    var q = dictQuery.trim();
    if (!q) {
      var my = Object.keys(S.my).sort(function (a, b) { return S.my[b].at - S.my[a].at; }).slice(0, 8);
      res.innerHTML = '<p class="muted small">可以查英文（支持 denied → deny 这种变形），也可以输中文反查；把终端里的整句报错粘贴进来，会拆成单词一个个点着查。查到的词可以一键加进生词本，之后按遗忘曲线复习。</p>' +
        (my.length ? '<p class="small muted">最近加进生词本的：</p>' + my.map(function (k) {
          return '<div class="item" data-w="' + esc(S.my[k].w) + '"><b>' + esc(S.my[k].w) + '</b><span class="m">' + esc(S.my[k].m) + '</span></div>';
        }).join('') : '');
      bindItems(res);
      return;
    }
    // 粘贴进来的是一整句英文（报错、文档）：拆成单词，点哪个查哪个
    if (/[a-zA-Z]/.test(q) && /\s/.test(q) && !/[\u4e00-\u9fa5]/.test(q)) {
      passage = q;
      var seen = {}, words = (q.match(/[A-Za-z][A-Za-z'-]*/g) || []).filter(function (w) {
        var k = w.toLowerCase(); if (seen[k] || k.length < 2) return false; seen[k] = 1; return true;
      });
      res.innerHTML = '<div class="card"><div class="small muted">原句（点下面的词查意思，加进生词本时会把这句话存成例句）</div>' +
        '<div class="passage">' + esc(q) + '</div><div class="chips">' + words.map(function (w) {
          return '<button class="wchip" data-w="' + esc(w) + '">' + esc(w) + '</button>';
        }).join('') + '</div></div>';
      bindItems(res);
      return;
    }
    passage = '';
    var isEn = /^[a-zA-Z][a-zA-Z\-']*$/.test(q);
    var mine = q;
    (isEn ? searchEn(q) : searchZh(q)).then(function (list) {
      if (mine !== dictQuery.trim()) return;      // 用户已经接着打字了，丢掉旧结果
      res.innerHTML = list.length ? list.map(function (x) {
        return '<div class="item" data-w="' + esc(x.w) + '"><b>' + esc(x.w) + '</b><span class="m">' + esc(x.m) + '</span></div>';
      }).join('') : '<div class="empty">没查到「' + esc(q) + '」' + (isEn ? '' : '<br><span class="small">中文反查只收了最常用的 2.5 万个词，换个说法试试</span>') + '</div>';
      bindItems(res);
    }).catch(function (e) { res.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; });
  }
  function bindItems(el) {
    $$('[data-w]', el).forEach(function (it) { it.onclick = function () { openEntrySheet(it.getAttribute('data-w')); }; });
  }

  /*
   * 词性表：词典里的缩写 → 中文名、怎么用、去哪一课学。
   * 顺序有讲究：vt./vi. 要排在 v. 前面，不然会被 v. 先匹配走。
   */
  var POS = [
    ['vt', '及物动词', '后面直接跟宾语：{w} + 东西/人', 'L17'],
    ['vi', '不及物动词', '后面不能直接跟宾语；要接对象时得先加介词（像 wait for me）', 'L17'],
    ['v', '动词', '看例句判断后面直接跟宾语，还是要带介词', 'L17'],
    ['aux', '助动词', '帮别的动词构成时态、疑问、否定', 'L17'],
    ['n', '名词', '可数的有复数（一般加 s），不可数的没有复数、不加 a', 'L2'],
    ['pl', '复数名词', '本身就是复数形式', 'L2'],
    ['a', '形容词', '放在名词前修饰它，或放在 be、look 这类词后面', 'L5'],
    ['adj', '形容词', '放在名词前修饰它，或放在 be、look 这类词后面', 'L5'],
    ['ad', '副词', '修饰动词、形容词或整句，说"怎么样地、多么"', 'L5'],
    ['adv', '副词', '修饰动词、形容词或整句，说"怎么样地、多么"', 'L5'],
    ['prep', '介词', '后面跟名词、代词或 doing', 'L8'],
    ['conj', '连词', '连接两个词或两个句子', 'L9'],
    ['pron', '代词', '代替名词，看它在句子里做主语还是宾语', 'L4'],
    ['num', '数词', '表示数量或第几', 'L7'],
    ['art', '冠词', 'a / an / the', 'L3'],
    ['int', '感叹词', '单独用，表示情绪', ''],
    ['interj', '感叹词', '单独用，表示情绪', ''],
    ['abbr', '缩写', '', '']
  ];
  var FIELD = { '计': '计算机', '医': '医学', '经': '经济', '化': '化学', '电': '电学', '数': '数学', '物': '物理', '法': '法律', '网络': '网络释义' };
  /** 把一行 "vt. 记录, 记载" 拆成 {pos: 词性表那一行或 null, text: '记录, 记载', label: '计算机' 这种领域名}。 */
  function splitPos(line) {
    var m = /^([a-z]+)\.\s*(.*)$/.exec(line);
    if (m) for (var i = 0; i < POS.length; i++) if (POS[i][0] === m[1]) return { pos: POS[i], text: m[2] };
    m = /^\[([^\]]+)\]\s*(.*)$/.exec(line);
    if (m) return { pos: null, label: FIELD[m[1]] || m[1], text: m[2] };
    return { pos: null, label: '', text: line };
  }
  /** 英文释义一行开头是 "n. " 或 "v "（没有点），统一拆出词性。 */
  function splitDef(line) {
    var m = /^([a-z]+)\.?\s+(.*)$/.exec(line);
    if (m) for (var i = 0; i < POS.length; i++) if (POS[i][0] === m[1]) return { pos: POS[i], text: m[2] };
    return { pos: null, text: line };
  }
  /** 中文释义拆成一个个意思：按逗号、分号切开，去重。 */
  function senses(text) {
    var seen = {};
    return text.split(/\s*[,;，；]\s*/).filter(function (x) { if (!x || seen[x]) return false; seen[x] = 1; return true; });
  }
  /** 词条的主体：按词性分组的全部中文意思 + 用法 + 变形 + 英文释义 + 例句。词典弹层和学习卡背面都用这一份。 */
  function entryCore(r, skipEx) {
    var e = r.entry, html = '';
    var groups = [], other = [];
    e[2].forEach(function (line) {
      var sp = splitPos(line);
      if (sp.pos) {
        var g = groups.filter(function (x) { return x.pos[1] === sp.pos[1]; })[0];
        if (!g) { g = { pos: sp.pos, abbr: line.split('.')[0] + '.', list: [] }; groups.push(g); }
        senses(sp.text).forEach(function (x) { if (g.list.indexOf(x) < 0) g.list.push(x); });
      } else {
        other.push(sp);
      }
    });
    if (groups.length) {
      html += '<div class="sec">词性和意思<span class="muted">（共 ' + groups.length + ' 种词性）</span></div>';
      html += groups.map(function (g) {
        return '<div class="posg"><div class="posh"><span class="pos">' + esc(g.abbr) + '</span><b>' + esc(g.pos[1]) + '</b>' +
          (g.pos[3] ? '<a href="#" class="small" data-lesson="' + g.pos[3] + '">这类词怎么用 →</a>' : '') + '</div>' +
          '<ol class="senses">' + g.list.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol>' +
          (g.pos[2] ? '<div class="use">用法：' + esc(g.pos[2].replace('{w}', e[0])) + '</div>' : '') + '</div>';
      }).join('');
    }
    if (other.length) {
      html += '<div class="sec">' + (groups.length ? '其他' : '意思') + '</div>' + other.map(function (o) {
        return '<div class="tr-o">' + (o.label ? '<span class="chip">' + esc(o.label) + '</span>' : '') + esc(o.text) + '</div>';
      }).join('');
    }
    var ex = e[4] ? formatExchange(e[4], e[0]) : '';
    if (ex) html += '<div class="sec">变形</div><div class="forms">' + ex.split('，').map(function (x) {
      var kv = x.split(' ');
      return '<span><i>' + esc(kv[0]) + '</i>' + esc(kv.slice(1).join(' ')) + '</span>';
    }).join('') + '</div>';
    var exs = (EXAMPLES[r.key] || []).filter(function (x) { return x[0] !== skipEx; });
    var card = BY_ID['t:' + r.key];
    if (card && card.e && card.e !== skipEx && !exs.some(function (x) { return x[0] === card.e; })) exs.unshift([card.e, card.ez]);
    if (exs.length) html += '<div class="sec">例句</div>' + exs.map(function (x) {
      return '<div class="exl"><button class="speak sm" data-say="' + esc(x[0]) + '">🔊</button><div><div class="en">' + esc(x[0]) +
        '</div><div class="muted small">' + esc(x[1]) + '</div></div></div>';
    }).join('');
    if (e[6] && e[6].length) {
      html += '<details class="defs"><summary>英文释义（' + e[6].length + ' 条）</summary>' + e[6].map(function (l) {
        var d = splitDef(l);
        return '<div>' + (d.pos ? '<span class="pos">' + esc(d.pos[1]) + '</span>' : '') + esc(d.text) + '</div>';
      }).join('') + '</details>';
    }
    if (e[3] && e[3].length) html += '<div style="margin-top:12px">' + e[3].map(function (t) { return '<span class="chip">' + esc(t) + '</span>'; }).join('') + '</div>';
    return html;
  }
  function entryHtml(r, word) {
    if (!r) return '<div class="empty">词典里没有「' + esc(word) + '」</div>';
    var e = r.entry;
    var key = r.key;
    var inMy = !!S.my[key];
    var card = S.c['m:' + key] || S.c['t:' + key] || S.c['d:' + key];
    var inDeck = BY_ID['t:' + key] ? '技术词' : BY_ID['d:' + key] ? '日常词' : '';
    var html = '<div class="entry"><div class="row between"><div class="grow"><h2>' + esc(e[0]) + '</h2>' +
      (e[1] ? '<div class="muted">/' + esc(e[1]) + '/</div>' : '') + '</div><button class="speak" data-say="' + esc(e[0]) + '">🔊</button></div>';
    if (r.from) html += '<p class="small muted">你查的「' + esc(r.from) + '」是它的' + r.forms.map(function (x) { return x[1]; }).join('、') + '</p>';
    else if (r.forms && r.forms.length) html += '<p class="small">也是 ' + r.forms.map(function (x) {
      return '<a href="#" data-look="' + esc(x[0]) + '">' + esc(x[0]) + '</a> 的' + esc(x[1]);
    }).join('，') + ' →</p>';
    html += entryCore(r);
    html += '<div style="margin-top:16px">' + (card
      ? '<span class="chip ok">学习中</span><span class="small muted">下次复习：' + (card.due > now() ? F.human(card.due - now()) + '后' : '今天') + '</span>'
      : inMy ? '<span class="chip">已在生词本，今天会出现</span>'
        : inDeck ? '<span class="chip">已在「' + inDeck + '」牌组里，会按顺序学到</span>'
        : '<button class="btn" data-add="' + esc(key) + '">＋ 加进生词本</button>') + '</div></div>';
    return html;
  }
  /** 给词条里的链接、朗读按钮、语法课链接挂上点击。 */
  function bindEntry(el) {
    $$('[data-look]', el).forEach(function (a) {
      a.onclick = function (ev) { ev.preventDefault(); openEntrySheet(a.getAttribute('data-look')); };
    });
    $$('[data-say]', el).forEach(function (b) { b.onclick = function () { speak(b.getAttribute('data-say')); }; });
    $$('[data-lesson]', el).forEach(function (a) {
      a.onclick = function (ev) { ev.preventDefault(); session = null; openLesson(a.getAttribute('data-lesson')); };
    });
  }
  function formatExchange(x, self) {
    var names = { p: '过去式', d: '过去分词', i: '现在分词', 3: '三单', r: '比较级', t: '最高级', s: '复数' };
    return x.split('/').map(function (p) {
      var kv = p.split(':');
      return names[kv[0]] && kv[1] && kv[1].toLowerCase() !== String(self).toLowerCase() ? names[kv[0]] + ' ' + kv[1] : '';
    })
      .filter(Boolean).join('，');
  }
  function openEntrySheet(word) {
    openSheet('<div class="empty">查词中…</div>');
    lookup(word).then(function (r) {
      var body = $('#sheetBody');
      body.innerHTML = entryHtml(r, word);
      bindEntry(body);
      var add = $('[data-add]', body);
      if (add) add.onclick = function () {
        var e = r.entry;
        var lines = e[2].filter(function (l) { return l.charAt(0) !== '['; });
        S.my[r.key] = { w: e[0], p: e[1], m: (lines.length ? lines : e[2]).slice(0, 2).join('；').slice(0, 60), at: now() };
        if (passage && new RegExp('\\b' + (r.from || r.key) + '\\b', 'i').test(passage)) S.my[r.key].e = passage.slice(0, 200);
        save();
        toast('已加进生词本，今天就会出现');
        openEntrySheet(word);
      };
    });
  }

  /* ===================== 6. 词库 ===================== */
  var wordsTab = 'tech', wordsFilter = '';
  function deckList(key) {
    if (key === 'my') {
      return Object.keys(S.my).sort(function (a, b) { return S.my[b].at - S.my[a].at; })
        .map(function (k) { return cardData('m:' + k); });
    }
    return CARDS[key] || [];
  }
  function renderWords() {
    var tabs = [['tech', '技术词'], ['sent', '整句'], ['daily', '日常词'], ['my', '生词本']];
    setTitle('词库', '');
    view.innerHTML = '<div class="seg" id="seg">' + tabs.map(function (t) {
      return '<button data-k="' + t[0] + '"' + (t[0] === wordsTab ? ' class="on"' : '') + '>' + t[1] + '</button>';
    }).join('') + '</div><div class="search" style="top:52px"><input id="wf" type="search" placeholder="在这一组里找" autocomplete="off" autocapitalize="off"></div>' +
      '<div id="wsum" class="small muted"></div><div id="wl" class="list"></div>';
    $$('#seg button').forEach(function (b) { b.onclick = function () { wordsTab = b.getAttribute('data-k'); renderWords(); }; });
    var wf = $('#wf');
    wf.value = wordsFilter;
    wf.oninput = function () { wordsFilter = wf.value; fillWords(); };
    fillWords();
  }
  function fillWords() {
    var list = deckList(wordsTab);
    var f = wordsFilter.trim().toLowerCase();
    var shown = f ? list.filter(function (c) { return c.w.toLowerCase().indexOf(f) >= 0 || (c.m || '').indexOf(f) >= 0; }) : list;
    var count = { '新': 0, '不牢': 0, '巩固中': 0, '已掌握': 0 };
    list.forEach(function (c) { count[F.level(S.c[c.id])] += 1; });
    $('#wsum').textContent = '共 ' + list.length + '：没学 ' + count['新'] + '，不牢 ' + count['不牢'] + '，巩固中 ' + count['巩固中'] + '，已掌握 ' + count['已掌握'];
    var wl = $('#wl');
    if (!shown.length) {
      wl.innerHTML = '<div class="empty">' + (wordsTab === 'my' && !list.length ? '生词本还是空的。去「词典」查词，点「加进生词本」。' : '没有符合的') + '</div>';
      return;
    }
    wl.innerHTML = shown.slice(0, 400).map(function (c) {
      return '<div class="item" data-id="' + esc(c.id) + '">' + levelChip(c.id) + '<b>' + esc(c.w) + '</b><span class="m">' + esc(c.m) + '</span></div>';
    }).join('') + (shown.length > 400 ? '<p class="small muted">只列出前 400 个，用上面的搜索框找具体的词。</p>' : '');
    $$('[data-id]', wl).forEach(function (it) { it.onclick = function () { openCardSheet(it.getAttribute('data-id')); }; });
  }
  function openCardSheet(id) {
    var c = cardData(id), st = S.c[id];
    var html = '<div class="entry"><div class="row between"><div class="grow"><h2 style="font-size:' + (id.indexOf('s:') === 0 ? '20px' : '28px') + '">' + esc(c.w) + '</h2>' +
      (c.p ? '<div class="muted">/' + esc(c.p) + '/</div>' : '') + '</div><button class="speak" id="ssay">🔊</button></div>' +
      '<div class="mean" style="font-size:18px;margin-top:8px">' + esc(c.m) + '</div>' +
      (c.e ? '<div class="card" style="background:var(--bg)"><div>' + esc(c.e) + '</div><div class="muted">' + esc(c.ez) + '</div></div>' : '') +
      '<p class="small muted">' + deckName(id) + (c.tp ? ' · ' + esc(c.tp) : '') + ' · ' + F.level(st) +
      (st ? '，已复习 ' + st.reps + ' 次，忘过 ' + st.lapses + ' 次，下次：' + (st.due > now() ? F.human(st.due - now()) + '后' : '已到期') : '') + '</p>' +
      '<div class="row" style="flex-wrap:wrap;gap:8px">' +
      (id.indexOf('s:') < 0 ? '<button class="btn ghost" id="sdict">查词典</button>' : '') +
      (st ? '<button class="btn ghost" id="sreset">重新学这个</button>' : '') +
      (id.indexOf('m:') === 0 ? '<button class="btn ghost" id="sdel">移出生词本</button>' : '') + '</div></div>';
    openSheet(html);
    $('#ssay').onclick = function () { speak(c.w); };
    var dl = $('#sdict');
    if (dl) dl.onclick = function () { openEntrySheet(c.w); };
    var rs = $('#sreset');
    if (rs) rs.onclick = function () { delete S.c[id]; save(); toast('已重置，会当新卡重新出现'); closeSheet(); fillWords(); };
    var del = $('#sdel');
    if (del) del.onclick = function () { delete S.my[id.slice(2)]; delete S.c[id]; save(); toast('已移出生词本'); closeSheet(); fillWords(); };
  }

  /* ===================== 7. 语法 ===================== */
  var lessonId = null;          // 正在看的课；null = 看课程表
  var lessonQ = null;           // 这一课小测的状态：{ order: [[显示顺序]...], picked: [选了第几个 或 null] }
  function lessonCards(L) { return L.q.map(function (_, i) { return 'g:' + L.id + '#' + i; }); }
  function renderGrammar() {
    if (lessonId && LESSON[lessonId]) return renderLesson();
    lessonId = null;
    var done = LESSON_ORDER.filter(function (id) { return S.gl[id]; }).length;
    setTitle('语法', '已学 ' + done + ' / ' + LESSON_ORDER.length + ' 课');
    var next = LESSON_ORDER.filter(function (id) { return !S.gl[id]; })[0];
    var html = '<div class="card"><b>从词性学到从句、虚拟、倒装</b><div class="small muted" style="margin-top:4px">每课：一句话规则 → 讲解 → 例句（日常 + 技术）→ 易错点 → 小测。' +
      '做完小测，这课的题会进「今天」的复习，按遗忘曲线再考你。</div>' +
      '<div class="progress"><div style="width:' + Math.round(done / Math.max(1, LESSON_ORDER.length) * 100) + '%"></div></div>' +
      (next ? '<button class="btn block" style="margin-top:12px" data-open="' + next + '">' + (done ? '接着学：' : '从第一课开始：') + esc(LESSON[next].title) + '</button>' : '<p class="small">全部学完了，复习交给「今天」。</p>') + '</div>';
    GRAMMAR.forEach(function (u) {
      var n = u.lessons.filter(function (l) { return S.gl[l.id]; }).length;
      html += '<div class="unit"><span>' + esc(u.name) + '</span><span class="small muted">' + n + '/' + u.lessons.length + '</span></div><div class="list">' +
        u.lessons.map(function (l) {
          var g = S.gl[l.id];
          return '<div class="item" data-open="' + l.id + '"><span class="num">' + esc(l.id.slice(1)) + '</span><b class="grow">' + esc(l.title) + '</b>' +
            (g ? '<span class="chip ok">' + g.right + '/' + g.total + '</span>' : '<span class="chip">没学</span>') + '</div>';
        }).join('') + '</div>';
    });
    view.innerHTML = html;
    $$('[data-open]').forEach(function (b) { b.onclick = function () { openLesson(b.getAttribute('data-open')); }; });
  }
  function openLesson(id) {
    lessonId = id;
    lessonQ = null;
    if (tab !== 'grammar') go('grammar'); else { renderGrammar(); window.scrollTo(0, 0); }
  }
  function renderLesson() {
    var L = LESSON[lessonId];
    if (!lessonQ) lessonQ = { order: L.q.map(function (q) { return shuffle(q.o.length); }), picked: L.q.map(function () { return null; }) };
    setTitle('第 ' + L.id.slice(1) + ' 课', L.unit);
    var html = '<a href="#" id="lback" class="small">← 全部课程</a><h2 class="ltitle">' + esc(L.title) + '</h2>' +
      '<div class="rule"><b>规则</b>' + esc(L.rule) + '</div>' +
      '<div class="card">' + L.say.map(function (x) { return '<p class="say">' + esc(x) + '</p>'; }).join('') + '</div>' +
      '<div class="sec">例句</div><div class="card">' + L.ex.map(function (x) {
        return '<div class="exl"><button class="speak sm" data-say="' + esc(x[0]) + '">🔊</button><div><div class="en">' + esc(x[0]) +
          '</div><div class="small">' + esc(x[1]) + '</div><div class="small note">' + esc(x[2]) + '</div></div></div>';
      }).join('') + '</div>';
    if (L.warn.length) html += '<div class="warn"><b>易错</b>' + L.warn.map(function (x) { return '<p>' + esc(x) + '</p>'; }).join('') + '</div>';
    html += '<div class="sec">小测（' + L.q.length + ' 题）</div>';
    L.q.forEach(function (q, k) {
      var p = lessonQ.picked[k];
      html += '<div class="card"><div class="gq sm">' + (k + 1) + '. ' + esc(q.q) + '</div>' +
        optsHtml(q, lessonQ.order[k], p).replace(/data-o="/g, 'data-k="' + k + '" data-o="') +
        (p != null ? '<div class="why ' + (p === q.a ? 'ok' : 'bad') + '"><b>' + (p === q.a ? '对' : '错，答案是：' + esc(q.o[q.a])) + '</b>　' + esc(q.why) + '</div>' : '') + '</div>';
    });
    var answered = lessonQ.picked.filter(function (p) { return p != null; }).length;
    var right = lessonQ.picked.filter(function (p, k) { return p === L.q[k].a; }).length;
    var g = S.gl[L.id];
    if (answered < L.q.length) {
      html += '<p class="hint">做完 ' + L.q.length + ' 道题，才能点"学完了"（已做 ' + answered + '）</p>';
    } else {
      html += '<div class="card"><b>答对 ' + right + ' / ' + L.q.length + '</b><div class="small muted">' +
        (right === L.q.length ? '全对。' : '错的题会安排得更早再考你。') + '</div>' +
        '<button class="btn block" style="margin-top:10px" id="ldone">' + (g ? '更新成绩' : '学完了，把这课的题加进复习') + '</button></div>';
    }
    var idx = LESSON_ORDER.indexOf(L.id);
    html += '<div class="row" style="gap:8px;margin-top:8px">' +
      (idx > 0 ? '<button class="btn ghost grow" data-open="' + LESSON_ORDER[idx - 1] + '">← 上一课</button>' : '') +
      (idx < LESSON_ORDER.length - 1 ? '<button class="btn ghost grow" data-open="' + LESSON_ORDER[idx + 1] + '">下一课 →</button>' : '') + '</div>';
    view.innerHTML = html;
    $('#lback').onclick = function (e) { e.preventDefault(); lessonId = null; renderGrammar(); window.scrollTo(0, 0); };
    bindEntry(view);
    $$('[data-k]').forEach(function (b) {
      b.onclick = function () {
        var k = +b.getAttribute('data-k');
        if (lessonQ.picked[k] != null) return;
        lessonQ.picked[k] = +b.getAttribute('data-o');
        var y = window.scrollY;
        renderLesson();
        window.scrollTo(0, y);
      };
    });
    $$('[data-open]').forEach(function (b) { b.onclick = function () { openLesson(b.getAttribute('data-open')); }; });
    var dn = $('#ldone');
    if (dn) dn.onclick = function () {
      var t = now(), added = 0;
      lessonCards(L).forEach(function (cid, k) {
        var gr = lessonQ.picked[k] === L.q[k].a ? 3 : 1;
        if (!S.c[cid]) { S.c[cid] = F.grade({}, gr, t, S.cfg.retention); added++; S.log.push({ id: cid, g: gr, t: t }); }
      });
      S.gl[L.id] = { at: t, right: right, total: L.q.length };
      today().r += 0;
      save();
      toast(added ? '这课的 ' + added + ' 道题进了复习' : '成绩已更新');
      renderLesson();
    };
  }

  /* ===================== 8. 我的 ===================== */
  function renderMe() {
    setTitle('我的', '');
    var all = Object.keys(S.c).filter(function (id) { return cardData(id); });
    var mastered = all.filter(function (id) { return F.level(S.c[id]) === '已掌握'; }).length;
    var weak = all.filter(function (id) { return F.level(S.c[id]) === '不牢'; }).length;
    var html = '<div class="card"><div class="stats3">' +
      '<div><b>' + streak() + '</b><span>连续天数</span></div>' +
      '<div><b>' + all.length + '</b><span>学过的卡</span></div>' +
      '<div><b>' + mastered + '</b><span>已掌握</span></div></div>' +
      '<p class="small muted" style="margin:10px 0 0">还不牢的 ' + weak + ' 张，会更频繁地出现。最近 30 天答对率：' + recentRate() + '</p></div>';
    html += '<div class="card"><b>接下来 7 天要复习多少</b>' + barsHtml(upcoming()) + '</div>';
    html += '<div class="card"><b>每天学多少新卡</b>' +
      stepRow('技术词', 'newTech', 0, 50) + stepRow('日常词', 'newDaily', 0, 50) + stepRow('整句', 'newSent', 0, 20) +
      '<div class="set"><div>记住的把握<div class="small muted">越高复习越勤，每天花的时间越多</div></div>' +
      '<select id="ret" style="width:auto">' + [0.85, 0.9, 0.95].map(function (v) {
        return '<option value="' + v + '"' + (S.cfg.retention === v ? ' selected' : '') + '>' + Math.round(v * 100) + '%</option>';
      }).join('') + '</select></div></div>';
    html += '<div class="card"><b>提醒与外观</b>' +
      '<div class="set"><div>每天提醒我学英语<div class="small muted">' + (B ? '到点在通知栏提醒，已经学过就不打扰' : '手机 App 里才有提醒') + '</div></div>' +
      '<button class="switch' + (S.cfg.remind ? ' on' : '') + '" id="rem"></button></div>' +
      '<div class="set"><div>提醒时间</div><input id="rtime" type="time" style="width:auto" value="' +
      ('0' + S.cfg.remindH).slice(-2) + ':' + ('0' + S.cfg.remindM).slice(-2) + '"></div>' +
      '<div class="set"><div>深色模式</div><select id="theme" style="width:auto">' +
      [['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']].map(function (o) {
        return '<option value="' + o[0] + '"' + (S.cfg.theme === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select></div></div>';
    html += '<div class="card"><b>备份与恢复</b><p class="small muted">换手机、重装之前先导出。备份是一个 JSON 文件，里面是全部学习进度和生词本。</p>' +
      '<div class="row" style="gap:8px"><button class="btn ghost grow" id="exp">导出备份</button><button class="btn ghost grow" id="imp">从备份恢复</button></div></div>';
    html += '<p class="small muted" style="text-align:center">工程英语 · 卡片 ' + ((META.tech || 0) + (META.sent || 0) + (META.daily || 0)) +
      ' 张 · 词典 ' + (META.dict || 0).toLocaleString() + ' 词（ECDICT，MIT 许可）· 数据 ' + esc(META.built || '') + '</p>';
    view.innerHTML = html;
    $$('[data-step]').forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-step'), dlt = +b.getAttribute('data-d');
        var lim = b.parentNode.getAttribute('data-lim').split(',');
        S.cfg[k] = Math.min(+lim[1], Math.max(+lim[0], S.cfg[k] + dlt));
        save();
        b.parentNode.querySelector('span').textContent = S.cfg[k];
      };
    });
    $('#ret').onchange = function () { S.cfg.retention = +this.value; save(); toast('以后的复习按 ' + Math.round(S.cfg.retention * 100) + '% 安排'); };
    $('#rem').onclick = function () {
      S.cfg.remind = !S.cfg.remind;
      this.classList.toggle('on', S.cfg.remind);
      save();
      if (S.cfg.remind && B && B.askNotify) B.askNotify();
    };
    $('#rtime').onchange = function () {
      var p = this.value.split(':');
      S.cfg.remindH = +p[0]; S.cfg.remindM = +p[1];
      save();
      toast('每天 ' + this.value + ' 提醒');
    };
    $('#theme').onchange = function () { S.cfg.theme = this.value; save(); applyTheme(); };
    $('#exp').onclick = exportBackup;
    $('#imp').onclick = function () { if (B && B.pickImport) B.pickImport(); else $('#filePick').click(); };
  }
  function stepRow(label, key, lo, hi) {
    return '<div class="set"><div>' + label + '</div><div class="stepper" data-lim="' + lo + ',' + hi + '">' +
      '<button data-step="' + key + '" data-d="-1">−</button><span>' + S.cfg[key] + '</span>' +
      '<button data-step="' + key + '" data-d="1">＋</button></div></div>';
  }
  function upcoming() {
    var out = [], base = new Date(); base.setHours(0, 0, 0, 0);
    for (var i = 0; i < 7; i++) {
      var a = base.getTime() + i * DAY, b = a + DAY;
      var n = Object.keys(S.c).filter(function (id) {
        var c = S.c[id];
        return c.st && (i === 0 ? c.due < b : c.due >= a && c.due < b) && cardData(id);
      }).length;
      out.push([i === 0 ? '今天' : (new Date(a).getMonth() + 1) + '/' + new Date(a).getDate(), n]);
    }
    return out;
  }
  function barsHtml(rows) {
    var max = Math.max.apply(null, rows.map(function (r) { return r[1]; }).concat([1]));
    return '<div class="bars">' + rows.map(function (r) {
      return '<div><span>' + r[1] + '</span><i style="height:' + Math.round(r[1] / max * 60) + 'px"></i>' + r[0] + '</div>';
    }).join('') + '</div>';
  }
  function recentRate() {
    var since = now() - 30 * DAY;
    var rows = S.log.filter(function (l) { return l.t >= since; });
    if (!rows.length) return '还没有记录';
    var ok = rows.filter(function (l) { return l.g >= 3; }).length;
    return Math.round(ok / rows.length * 100) + '%（' + rows.length + ' 次）';
  }

  function exportBackup() {
    var name = 'english-backup-' + dayKey().replace(/-/g, '') + '.json';
    var text = JSON.stringify(S, null, 1);
    if (B && B.exportFile) {
      toast(B.exportFile(name, text) === 'ok' ? '已存到手机的"下载"文件夹：' + name : '导出失败');
      return;
    }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    a.click();
  }
  /** 恢复备份：Java 读完文件调这个；电脑上由文件选择框调。 */
  function importBackup(text) {
    var o;
    try { o = JSON.parse(text); } catch (e) { toast('这个文件不是备份（读不出 JSON）'); return; }
    if (!o || typeof o !== 'object' || !o.c || !o.cfg || (o.app && o.app !== APP_ID)) { toast('这个文件不是工程英语的备份'); return; }
    if (o.v > STATE_VERSION) { toast('这个备份是更新版本的 App 导出的，请先升级 App'); return; }
    var n = Object.keys(o.c).length;
    if (!confirm('用这个备份覆盖现在的进度吗？\n备份里有 ' + n + ' 张学过的卡、' + Object.keys(o.my || {}).length + ' 个生词。')) return;
    var before = JSON.stringify(S);
    try { if (B && B.keep) B.keep('english.before-import.json', before); else localStorage.setItem(LS_KEY + '-before-import', before); } catch (e) { /* 尽力而为 */ }
    S = migrate(o);
    session = null;
    readOnly = false;
    save();
    applyTheme();
    toast('已恢复');
    go('me');
  }
  window.__import = importBackup;
  $('#filePick').onchange = function () {
    var f = this.files[0];
    if (!f) return;
    var r = new FileReader();
    r.onload = function () { importBackup(r.result); };
    r.readAsText(f);
    this.value = '';
  };

  /* ===================== 9. 启动、导航、返回键 ===================== */
  var tab = 'today';
  function setTitle(t, sub) { $('#title').textContent = t; $('#sub').textContent = sub || ''; }
  function go(t) {
    tab = t;
    $$('#tabs button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === t); });
    closeSheet();
    ({ today: renderToday, dict: renderDict, words: renderWords, grammar: renderGrammar, me: renderMe })[t]();
    window.scrollTo(0, 0);
  }
  $$('#tabs button').forEach(function (b) { b.onclick = function () { go(b.getAttribute('data-tab')); }; });

  function openSheet(html) {
    $('#sheetBody').innerHTML = html;
    $('#sheet').hidden = false;
  }
  function closeSheet() { $('#sheet').hidden = true; }
  $('#sheet').onclick = function (e) { if (e.target.id === 'sheet') closeSheet(); };

  function applyTheme() {
    var dark = S.cfg.theme === 'dark' || (S.cfg.theme === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    if (B && B.setDark) B.setDark(dark);
  }
  if (window.matchMedia) {
    var mq = matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', applyTheme);
  }

  /** 安卓返回键：先关弹层，再退出学习，再回"今天"；都没有就交给系统（退出 App）。 */
  window.__back = function () {
    if (!$('#sheet').hidden) { closeSheet(); return true; }
    if (tab === 'today' && session) { session = null; renderToday(); return true; }
    if (tab === 'grammar' && lessonId) { lessonId = null; renderGrammar(); return true; }
    if (tab !== 'today') { go('today'); return true; }
    return false;
  };
  /** 回到 App 时：日期可能变了，重新排今天。 */
  window.__resume = function () { if (tab === 'today' && !session) renderToday(); };
  window.__perm = function (ok) { if (!ok) toast('没有通知权限，提醒发不出来；可以在系统设置里打开'); };
  window.__ready = function () { return true; };
  window.__noTts = function () { toast('手机没有英语朗读引擎：去系统设置 → 文字转语音，装一个英语语音包'); };
  window.__nav = function (t) { go(t); };

  applyTheme();
  go('today');
})();
