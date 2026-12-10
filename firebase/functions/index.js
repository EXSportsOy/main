// Cloud Functions for the `feedback` collection.
//
// notifyFeedback sends an email when a new document is created. Email goes out
// through Proton Mail SMTP submission (custom domain, no extra provider account
// needed).
//
// purgeFeedback deletes feedback once a day when it reaches the retention
// limit, see retention.js.
//
// Secret (Secret Manager):  SMTP_PASSWORD  Proton SMTP submission token
// Params (.env or deploy prompt):
//   SMTP_USERNAME      the Proton address the token was generated for
//   NOTIFY_EMAIL_TO    where notifications go, comma-separated
//   NOTIFY_EMAIL_FROM  sender, must match the token's address

import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { defineSecret, defineString } from "firebase-functions/params";
import { logger } from "firebase-functions";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import nodemailer from "nodemailer";
import { buildEmail } from "./email.js";
import { purgeExpiredFeedback } from "./retention.js";

initializeApp();

const SMTP_PASSWORD = defineSecret("SMTP_PASSWORD");
const SMTP_USERNAME = defineString("SMTP_USERNAME", { default: "info@exsports.fi" });
const NOTIFY_EMAIL_TO = defineString("NOTIFY_EMAIL_TO", { default: "info@exsports.fi" });
const NOTIFY_EMAIL_FROM = defineString("NOTIFY_EMAIL_FROM", { default: "info@exsports.fi" });

export const notifyFeedback = onDocumentCreated(
  { document: "feedback/{id}", region: "europe-north1", secrets: [SMTP_PASSWORD], retry: false },
  async (event) => {
    const row = event.data?.data();
    // Rows copied from Supabase were already notified once.
    if (!row || row.source === "supabase-import") return;

    const { subject, html, replyTo } = buildEmail(row, { id: event.params.id, projectId: process.env.GCLOUD_PROJECT });
    const transport = nodemailer.createTransport({
      host: "smtp.protonmail.ch",
      port: 465,
      secure: true,
      auth: { user: SMTP_USERNAME.value(), pass: SMTP_PASSWORD.value() },
    });
    try {
      await transport.sendMail({
        from: NOTIFY_EMAIL_FROM.value(),
        to: NOTIFY_EMAIL_TO.value().split(",").map((s) => s.trim()),
        replyTo,
        subject,
        html,
      });
    } catch (err) {
      logger.error("notify-feedback email failed", { id: event.params.id, error: String(err) });
      throw err;
    } finally {
      transport.close();
    }
  },
);

// Cloud Scheduler has no europe-north1 location, so this function and its job
// run in europe-west1. It reads document ids and `created_at` only; the
// feedback itself stays in the europe-north1 database.
export const purgeFeedback = onSchedule(
  { schedule: "every day 03:30", timeZone: "Europe/Helsinki", region: "europe-west1", retryCount: 3 },
  async () => {
    try {
      const { scanned, deleted, cutoff } = await purgeExpiredFeedback(getFirestore());
      logger.info("purge-feedback done", { scanned, deleted, cutoff: cutoff.toISOString() });
    } catch (err) {
      logger.error("purge-feedback failed", { error: String(err) });
      throw err;
    }
  },
);
