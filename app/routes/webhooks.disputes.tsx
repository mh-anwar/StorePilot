// disputes/create and disputes/update.
//
// Shopify wants a 2xx within about five seconds and drops subscriptions that
// keep failing, so this only does the cheap part: store the dispute from the
// payload and queue the rest (GraphQL re-read, evidence pack, auto-draft) as
// a dispute.process job. The job is keyed on the delivery id, so Shopify's
// retries and duplicate deliveries queue it once.
import type { ActionFunctionArgs } from "react-router";
import prisma from "../db.server";
import { acceptDisputeWebhook } from "../lib/disputes/sync.server";
import { disputeJobKey, isDisputeCreateTopic, queueDisputeProcess } from "../lib/jobs/dispute-jobs.server";
import { jobsMode, kickJobWorker, runJobsOnce } from "../lib/jobs/worker.server";
import type { DisputeWebhookPayload } from "../lib/shopify/normalize";
import { authenticate } from "../shopify.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, topic, webhookId } = await authenticate.webhook(request);
  // Our own shop row says whether the app is installed. The library's `admin`
  // is no test for that: it is also missing when the shop's offline token
  // can't be refreshed (a store nobody opened for 90 days), and that store
  // still needs to hear about its dispute. Storing it needs no Admin API; the
  // job looks for a client itself.
  const shopRow = await prisma.shop.findUnique({ where: { domain: shop } });
  if (!shopRow || shopRow.uninstalledAt) return new Response();

  const body = payload as DisputeWebhookPayload;
  let jobId: string;
  try {
    const result = await acceptDisputeWebhook({ shop: shopRow }, body);
    const key = disputeJobKey(shopRow, topic, body, webhookId || request.headers.get("X-Shopify-Webhook-Id"));
    // "New" comes from the delivery itself as well as from this request's
    // insert: if the job insert below fails, Shopify redelivers, the row is
    // already there, and `result.created` alone would call a new dispute old.
    const created = result.created || isDisputeCreateTopic(String(topic));
    const { job } = await queueDisputeProcess(shopRow, { shopifyId: result.row.shopifyId, created }, key);
    jobId = job.id;
  } catch (error) {
    // Returning 500 makes Shopify retry, which is what we want for transient failures.
    console.error(`[webhook] ${topic} for ${shop} failed`, error);
    return new Response("retry", { status: 500 });
  }

  if (jobsMode() === "inline") {
    try {
      await runJobsOnce({ id: jobId });
    } catch (error) {
      console.error(`[webhook] inline job ${jobId} failed`, error);
    }
  } else {
    kickJobWorker();
  }
  return new Response();
};
