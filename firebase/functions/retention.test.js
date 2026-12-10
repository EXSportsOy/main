import { test } from "node:test";
import assert from "node:assert/strict";
import { RETENTION_DAYS, purgeExpiredFeedback, retentionCutoff, submittedAt } from "./retention.js";

const NOW = new Date("2026-12-10T01:30:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(NOW.getTime() - days * DAY_MS);
const ts = (date) => ({ toDate: () => date });

// The slice of the Admin SDK that purgeExpiredFeedback uses.
function fakeDb(rows) {
  const calls = { collection: null, select: null, batches: [] };
  const docs = rows.map(({ id, created_at, createTime }) => ({
    ref: { id },
    // Documents written by the browser are created at their created_at.
    createTime: createTime ? ts(createTime) : created_at,
    get: (field) => (field === "created_at" ? created_at : undefined),
  }));
  return {
    calls,
    collection(name) {
      calls.collection = name;
      return {
        select(...fields) {
          calls.select = fields;
          return { get: async () => ({ docs, size: docs.length }) };
        },
      };
    },
    batch() {
      const ids = [];
      return {
        delete: (ref) => ids.push(ref.id),
        commit: async () => { calls.batches.push(ids); },
      };
    },
  };
}

test("the retention period stays inside 3 calendar months with a daily run", () => {
  // Shortest 3-month span: 1 Feb to 1 May in a common year.
  const shortest = (Date.UTC(2027, 4, 1) - Date.UTC(2027, 1, 1)) / DAY_MS;
  assert.equal(shortest, 89);
  assert.ok(RETENTION_DAYS + 1 < shortest);
  assert.equal(retentionCutoff(NOW).toISOString(), "2026-09-16T01:30:00.000Z");
});

test("deletes feedback at the cutoff and older, keeps newer", async () => {
  const db = fakeDb([
    { id: "fresh", created_at: ts(daysAgo(1)) },
    { id: "almost", created_at: ts(new Date(daysAgo(RETENTION_DAYS).getTime() + 1)) },
    { id: "at-cutoff", created_at: ts(daysAgo(RETENTION_DAYS)) },
    { id: "old", created_at: ts(daysAgo(200)) },
  ]);
  const result = await purgeExpiredFeedback(db, NOW);
  assert.equal(db.calls.collection, "feedback");
  assert.deepEqual(db.calls.select, ["created_at"]);
  assert.deepEqual(db.calls.batches, [["at-cutoff", "old"]]);
  assert.deepEqual(result, { scanned: 4, deleted: 2, cutoff: retentionCutoff(NOW) });
});

test("imported rows expire by their original time, not the import time", async () => {
  const db = fakeDb([
    { id: "imported-old", created_at: ts(daysAgo(120)), createTime: daysAgo(10) },
    { id: "imported-recent", created_at: ts(daysAgo(30)), createTime: daysAgo(10) },
  ]);
  await purgeExpiredFeedback(db, NOW);
  assert.deepEqual(db.calls.batches, [["imported-old"]]);
});

test("a missing, malformed or postponed created_at falls back to Firestore's creation time", async () => {
  const future = new Date(NOW.getTime() + 365 * DAY_MS);
  const db = fakeDb([
    { id: "missing-old", created_at: undefined, createTime: daysAgo(100) },
    { id: "string-old", created_at: "2026-01-01", createTime: daysAgo(100) },
    { id: "null-old", created_at: null, createTime: daysAgo(100) },
    { id: "postponed-old", created_at: ts(future), createTime: daysAgo(100) },
    { id: "missing-fresh", created_at: undefined, createTime: daysAgo(2) },
  ]);
  await purgeExpiredFeedback(db, NOW);
  assert.deepEqual(db.calls.batches, [["missing-old", "string-old", "null-old", "postponed-old"]]);
  assert.deepEqual(submittedAt({ createTime: ts(daysAgo(2)), get: () => undefined }), daysAgo(2));
});

test("nothing to delete commits no batch", async () => {
  const db = fakeDb([{ id: "fresh", created_at: ts(daysAgo(3)) }]);
  const result = await purgeExpiredFeedback(db, NOW);
  assert.deepEqual(db.calls.batches, []);
  assert.equal(result.deleted, 0);

  const empty = fakeDb([]);
  assert.equal((await purgeExpiredFeedback(empty, NOW)).scanned, 0);
  assert.deepEqual(empty.calls.batches, []);
});

test("large purges are split into batches below Firestore's 500-write limit", async () => {
  const rows = Array.from({ length: 950 }, (_, i) => ({ id: `d${i}`, created_at: ts(daysAgo(100)) }));
  const db = fakeDb(rows);
  const result = await purgeExpiredFeedback(db, NOW);
  assert.equal(result.deleted, 950);
  assert.deepEqual(db.calls.batches.map((b) => b.length), [400, 400, 150]);
  assert.deepEqual(db.calls.batches.flat(), rows.map((r) => r.id));
});
