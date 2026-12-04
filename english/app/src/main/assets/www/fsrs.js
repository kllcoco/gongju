/*
 * 遗忘曲线算法：FSRS（Free Spaced Repetition Scheduler，第 4.5 版公式）。
 *
 * 核心想法：每张卡片有两个数字
 *   S 稳定性（stability）：记忆能保持多少天。S=10 的意思是"过 10 天，还有 90% 的把握记得"。
 *   D 难度（difficulty）：1～10，越大越难记，S 涨得越慢。
 * 遗忘曲线：过了 t 天，还记得的概率 R(t) = (1 + F·t/S)^DECAY。
 * 每复习一次，按你点的四档（忘了/模糊/记得/很熟）和当时的 R，更新 S 和 D，
 * 然后算出"R 掉到目标保持率（默认 90%）的那一天"，就是下次复习的日子。
 *
 * 这个文件只放纯函数，不碰页面、不碰存储：App 和 tools/test_fsrs.js 都用它。
 * 参数 W 是 FSRS 官方在大量真实复习记录上训练出来的默认值，和大模型字典 App 里用的同一组。
 */
(function (root) {
  'use strict';

  var W = [0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474,
    0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755];
  var F = 19 / 81;
  var DECAY = -0.5;
  var MIN = 60000;
  var DAY = 86400000;
  var MAX_DAYS = 365;

  /** 卡片状态：0 新卡（还没学过） 1 复习中 2 短期重学（刚忘了 / 刚学，几分钟后再看一次） */
  var NEW = 0, REVIEW = 1, RELEARN = 2;

  function clampD(d) { return Math.min(10, Math.max(1, d)); }

  /** 第一次学时，按评分给出的初始难度。 */
  function d0(g) { return clampD(W[4] - (g - 3) * W[5]); }

  /** 遗忘曲线：过了 days 天，记得的概率。 */
  function retrievability(days, s) { return Math.pow(1 + F * days / s, DECAY); }

  /** 想让记得的概率不低于 ret，最多能隔几天（遗忘曲线反过来解）。 */
  function intervalDays(s, ret) { return s / F * (Math.pow(ret, 1 / DECAY) - 1); }

  function elapsedDays(c, now) { return Math.max(0, now - (c.last || now)) / DAY; }

  /**
   * 评分。g：1 忘了 2 模糊 3 记得 4 很熟。ret：目标保持率（0.8～0.97）。
   * 返回一张新卡片对象（不改原对象），方便"预览四个按钮各自的下次时间"。
   */
  function grade(card, g, now, ret) {
    if (g < 1 || g > 4) throw new Error('评分只能是 1～4');
    ret = ret || 0.9;
    var c = {
      st: card.st || NEW, s: card.s || 0, d: card.d || 0, due: card.due || 0,
      last: card.last || 0, reps: card.reps || 0, lapses: card.lapses || 0
    };
    var wasNew = c.st === NEW;
    if (wasNew) {
      c.s = W[g - 1];
      c.d = d0(g);
    } else {
      var s = Math.max(0.1, c.s);
      var r = retrievability(elapsedDays(c, now), s);
      if (g === 1) {
        c.s = Math.min(s, W[11] * Math.pow(c.d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r)));
      } else {
        c.s = s * (1 + Math.exp(W[8]) * (11 - c.d) * Math.pow(s, -W[9]) * (Math.exp(W[10] * (1 - r)) - 1)
          * (g === 2 ? W[15] : 1) * (g === 4 ? W[16] : 1));
      }
      c.d = clampD(W[7] * d0(4) + (1 - W[7]) * (c.d - W[6] * (g - 3)));
    }
    c.s = Math.max(0.1, c.s);
    c.reps += 1;
    if (g === 1) {
      if (c.st === REVIEW) c.lapses += 1;
      c.st = RELEARN;
      c.due = now + (wasNew ? 1 : 10) * MIN;      // 新卡忘了 1 分钟后再看；复习时忘了 10 分钟后再看
    } else if (wasNew && g === 2) {
      c.st = RELEARN;
      c.due = now + 10 * MIN;                     // 新卡只是"模糊"：10 分钟后再确认一次
    } else {
      c.st = REVIEW;
      var days = Math.round(intervalDays(c.s, ret));
      c.due = now + Math.min(MAX_DAYS, Math.max(1, days)) * DAY;
    }
    c.last = now;
    return c;
  }

  /** 四个按钮各自"下次什么时候再见"，给按钮上的小字用。 */
  function preview(card, now, ret) {
    var out = [];
    for (var g = 1; g <= 4; g++) out.push(grade(card, g, now, ret).due - now);
    return out;
  }

  /** 把毫秒数说成人话：1 分钟 / 10 分钟 / 3 天 / 2 个月。 */
  function human(ms) {
    var m = Math.round(ms / MIN);
    if (m < 60) return Math.max(1, m) + ' 分钟';
    var h = Math.round(m / 60);
    if (h < 24) return h + ' 小时';
    var d = Math.round(ms / DAY);
    if (d < 30) return d + ' 天';
    var mo = Math.round(d / 30);
    if (mo < 12) return mo + ' 个月';
    return (d / 365).toFixed(1) + ' 年';
  }

  /** 掌握程度，用在列表上的小标签。 */
  function level(card) {
    if (!card || !card.st) return '新';
    if (card.st === RELEARN || card.s < 3) return '不牢';
    return card.s < 21 ? '巩固中' : '已掌握';
  }

  var api = {
    W: W, NEW: NEW, REVIEW: REVIEW, RELEARN: RELEARN, MIN: MIN, DAY: DAY,
    grade: grade, preview: preview, retrievability: retrievability,
    intervalDays: intervalDays, human: human, level: level
  };
  root.FSRS = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
