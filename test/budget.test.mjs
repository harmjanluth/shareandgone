import test from 'node:test';
import assert from 'node:assert/strict';
import { createBudget } from '../server/budget.mjs';
import { memoryStore } from '../server/store.mjs';

const GB = 1024 ** 3, MINUTE = 60_000;

test('servers share one total, and keep what they could not tell', async () => {
  const clock = { now: Date.UTC(2027, 0, 5) }, store = memoryStore();
  const server = (over) => createBudget({ store: { ...store, ...over }, now: () => clock.now, stops: { large: 1, send: 2, all: 3 } });
  const one = server(), two = server();
  await two.settle();
  one.item(10 * GB); // 1.20 dollar
  await one.settle();
  two.check('large'); // hasn't heard it yet
  clock.now += 5 * MINUTE;
  await two.settle();
  assert.throws(() => two.check('large'), { status: 509 });
  two.check('send');

  const busy = server({ addUp: async () => null });
  busy.item(10 * GB);
  await busy.settle();
  assert.throws(() => busy.check('large'), { status: 509 });
});

test('time counts once, however many requests there are at the same time', () => {
  const clock = { now: 0 };
  const cost = (work) => {
    const budget = createBudget({ store: memoryStore(), now: () => clock.now, stops: { get all() { return limit; } } });
    let limit = 0;
    work(budget);
    for (; ; limit += 0.0001) { try { budget.check('all'); return limit; } catch { /* more than this */ } }
  };
  const hour = 3600 * 0.000034; // dollars
  const together = cost((b) => { const a = b.request(), c = b.request(); clock.now += 30 * MINUTE; a(); clock.now += 30 * MINUTE; c(); });
  assert.ok(Math.abs(together - hour) < 0.0003, String(together));
});
