// Runs purgeExpiredFeedback against the Firestore emulator through the real
// Admin SDK. Skipped unless the emulator is running; start it with
// `npm run test:retention` in tests/feedback.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { RETENTION_DAYS, purgeExpiredFeedback } from "./retention.js";

const skip = process.env.FIRESTORE_EMULATOR_HOST ? false : "Firestore emulator is not running";
const DAY_MS = 24 * 60 * 60 * 1000;

let app;
let db;

before(() => {
  if (skip) return;
  app = initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-exs-feedback" }, "retention-test");
  db = getFirestore(app);
});
after(() => app && deleteApp(app));

const ids = async (ref) => (await ref.get()).docs.map((d) => d.id).sort();

test("purges expired feedback and leaves everything else alone", { skip }, async () => {
  const now = new Date();
  const at = (days) => Timestamp.fromMillis(now.getTime() - days * DAY_MS);
  const feedback = db.collection("feedback");
  const base = { category: "website", app: "website", message: "Retention test", status: "new" };

  await Promise.all([
    feedback.doc("fresh").set({ ...base, created_at: at(1) }),
    feedback.doc("just-inside").set({ ...base, created_at: at(RETENTION_DAYS - 1) }),
    feedback.doc("just-outside").set({ ...base, created_at: at(RETENTION_DAYS + 1) }),
    feedback.doc("handled-old").set({ ...base, status: "resolved", created_at: at(200) }),
    feedback.doc("imported-old").set({ ...base, source: "supabase-import", created_at: at(400) }),
    feedback.doc("imported-recent").set({ ...base, source: "supabase-import", created_at: at(20) }),
    feedback.doc("no-created-at").set(base),
    db.collection("other").doc("old").set({ created_at: at(400) }),
  ]);

  const first = await purgeExpiredFeedback(db, now);
  assert.equal(first.scanned, 7);
  assert.equal(first.deleted, 3);
  assert.deepEqual(await ids(feedback), ["fresh", "imported-recent", "just-inside", "no-created-at"]);
  assert.deepEqual(await ids(db.collection("other")), ["old"]);

  // A second run finds nothing more to delete.
  assert.equal((await purgeExpiredFeedback(db, now)).deleted, 0);

  // Without created_at the document's own creation time counts.
  const later = new Date(now.getTime() + (RETENTION_DAYS + 1) * DAY_MS);
  const second = await purgeExpiredFeedback(db, later);
  assert.equal(second.deleted, 4);
  assert.deepEqual(await ids(feedback), []);
});
