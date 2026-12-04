// 遗忘曲线算法的自动测试。运行：node tools/test_fsrs.js（在 english/ 目录下）
// CI 打包前会先跑它，算法改坏了就不出包。
'use strict';
const assert = require('assert');
const F = require('../app/src/main/assets/www/fsrs.js');

const DAY = F.DAY, MIN = F.MIN;
const t0 = Date.UTC(2026, 11, 4, 6, 0, 0);
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('通过：' + name); }

test('遗忘曲线：刚复习完记得的概率是 100%，过 S 天正好 90%', () => {
  assert.strictEqual(F.retrievability(0, 5), 1);
  assert(Math.abs(F.retrievability(5, 5) - 0.9) < 1e-9);
  assert(Math.abs(F.intervalDays(5, 0.9) - 5) < 1e-9);
});

test('新卡：忘了 1 分钟后再见，模糊 10 分钟后再见', () => {
  const p = F.preview({}, t0, 0.9);
  assert.strictEqual(p[0], 1 * MIN);
  assert.strictEqual(p[1], 10 * MIN);
});

test('新卡：记得、很熟直接排到几天后，很熟比记得更远', () => {
  const p = F.preview({}, t0, 0.9);
  assert(p[2] >= DAY && p[3] > p[2]);
});

test('按时复习、一直记得：间隔越来越长', () => {
  let c = F.grade({}, 3, t0, 0.9);
  let prev = c.due - t0, now = c.due;
  for (let i = 0; i < 5; i++) {
    c = F.grade(c, 3, now, 0.9);
    const gap = c.due - now;
    assert(gap > prev || gap === 365 * DAY, `第 ${i + 2} 次间隔应该变长（或者已经到一年上限）：${gap} <= ${prev}`);
    prev = gap; now = c.due;
  }
});

test('复习时忘了：进入短期重学，10 分钟后再见，遗忘次数 +1，稳定性下降', () => {
  let c = F.grade({}, 3, t0, 0.9);
  const now = c.due;
  const before = c.s;
  c = F.grade(c, 1, now, 0.9);
  assert.strictEqual(c.st, F.RELEARN);
  assert.strictEqual(c.due - now, 10 * MIN);
  assert.strictEqual(c.lapses, 1);
  assert(c.s < before);
});

test('目标保持率调高（95%），下次复习来得更早', () => {
  const a = F.grade({}, 3, t0, 0.9);
  const b = F.grade({}, 3, t0, 0.95);
  assert(b.due < a.due);
});

test('评分不改原卡片（预览不会偷偷记账）', () => {
  const c = { st: 1, s: 5, d: 5, last: t0, due: t0 + 5 * DAY, reps: 1, lapses: 0 };
  const copy = JSON.stringify(c);
  F.preview(c, t0 + 5 * DAY, 0.9);
  assert.strictEqual(JSON.stringify(c), copy);
});

test('间隔最长不超过一年', () => {
  let c = F.grade({}, 4, t0, 0.9), now = c.due;
  for (let i = 0; i < 20; i++) { c = F.grade(c, 4, now, 0.9); now = c.due; }
  const last = F.grade(c, 4, now, 0.9);
  assert(last.due - now <= 365 * DAY);
});

test('难度始终在 1～10 之间', () => {
  let c = {}, now = t0;
  for (let i = 0; i < 30; i++) { c = F.grade(c, i % 2 ? 1 : 4, now, 0.9); now = c.due; }
  assert(c.d >= 1 && c.d <= 10);
});

test('把时间说成人话', () => {
  assert.strictEqual(F.human(MIN), '1 分钟');
  assert.strictEqual(F.human(3 * DAY), '3 天');
  assert.strictEqual(F.human(60 * DAY), '2 个月');
});

console.log(`\n全部 ${passed} 项通过`);
