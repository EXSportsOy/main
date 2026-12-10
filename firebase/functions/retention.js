// Retention for the `feedback` collection.
//
// The privacy notice promises that feedback is deleted no later than 3 months
// after it was sent. The shortest span of 3 calendar months is 89 days, and the
// purge runs once a day, so documents are deleted once they are 85 days old.
// That leaves room for three failed daily runs before the promise is at risk.
//
// No Firebase imports here: the Firestore handle is passed in, so the unit
// tests run without credentials or an emulator.

export const RETENTION_DAYS = 85;

const DAY_MS = 24 * 60 * 60 * 1000;
// Firestore accepts at most 500 writes in one batch.
const BATCH_SIZE = 400;

export function retentionCutoff(now = new Date()) {
  return new Date(now.getTime() - RETENTION_DAYS * DAY_MS);
}

// When the feedback was sent. `created_at` is the server timestamp enforced by
// the security rules, or the original time for rows imported from Supabase.
// Firestore's own creation time covers documents where `created_at` is missing,
// malformed or was moved forward by hand, so nothing can outlive the limit.
export function submittedAt(doc) {
  const stored = doc.createTime.toDate();
  const createdAt = doc.get("created_at");
  if (typeof createdAt?.toDate !== "function") return stored;
  const claimed = createdAt.toDate();
  return claimed < stored ? claimed : stored;
}

// Deletes every feedback document sent on or before the cutoff. The whole
// collection is read, with only `created_at` fetched, instead of querying by
// `created_at`: a query would silently skip documents that lack the field. The
// collection never holds more than about 3 months of feedback, so the scan is
// small. Safe to run again after a failure.
export async function purgeExpiredFeedback(db, now = new Date()) {
  const cutoff = retentionCutoff(now);
  const snapshot = await db.collection("feedback").select("created_at").get();
  const expired = snapshot.docs.filter((doc) => submittedAt(doc) <= cutoff);
  for (let i = 0; i < expired.length; i += BATCH_SIZE) {
    const batch = db.batch();
    for (const doc of expired.slice(i, i + BATCH_SIZE)) batch.delete(doc.ref);
    await batch.commit();
  }
  return { scanned: snapshot.size, deleted: expired.length, cutoff };
}
