/**
 * Stripe → Supabase Webhook (Edge Function)
 *
 * Business workflow (plain English):
 * 1) Stripe sends us a webhook when an invoice payment succeeds.
 * 2) We verify the webhook signature so we only trust messages from Stripe.
 * 3) We read the invoice to get: Stripe customer, customer email, phone (if present), and the
 *    plan interval (month/year/etc.).
 * 4) We UPSERT (insert-or-update) the subscription in `public.users`, keyed by the email of the
 *    account that subscribed. Checkout is started by a signed-in user with that email locked,
 *    so the row belongs to the account they already use; no separate sign-up follows.
 *      - A renewal is matched by Stripe customer id, so it reaches the same account even if
 *        the customer's Stripe email has changed since.
 *
 * Notes:
 * - Stripe may deliver the same webhook more than once (retries). The UPSERT keeps the database safe.
 */

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import Stripe from "npm:stripe@22.1.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createStructuredLogger } from "../_shared/logging.ts";

// -------------------- Config (set as Supabase Edge Function Secrets) --------------------
const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
const STRIPE_WEBHOOK_SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SUPABASE_DB_SCHEMA = Deno.env.get("SUPABASE_DB_SCHEMA") ?? "public";
const stripe = new Stripe(STRIPE_SECRET_KEY, { apiVersion: "2026-03-25.dahlia" });

/**
 * Stripe line item descriptions include words like "Monthly", and sometimes "(... / month)".
 * Example: "1 × Owner’s Stock Report — Monthly (at $29.00 / month)"
 *
 * We normalize to: "day" | "week" | "month" | "quarter" | "year" (or "missing" if we can't determine).
 */
function deriveIntervalFromDescription(description: unknown): string {
  if (typeof description !== "string" || !description.trim()) return "missing";

  const labelMatch = description.match(/[–—-]\s*(monthly|annual|yearly|weekly|quarterly|daily)\b/i);
  const label = labelMatch?.[1]?.toLowerCase();

  if (label === "monthly") return "month";
  if (label === "annual" || label === "yearly") return "year";
  if (label === "weekly") return "week";
  if (label === "quarterly") return "quarter";
  if (label === "daily") return "day";

  const slashMatch = description.match(/\/\s*(day|week|month|year)\b/i);
  const unit = slashMatch?.[1]?.toLowerCase();

  return unit ?? "missing";
}

// -------------------- Main webhook handler (business logic) --------------------
async function processStripeEvent(logger: ReturnType<typeof createStructuredLogger>, event: any) {
  // Only act on successful invoice payments
  if (event?.type !== "invoice.payment_succeeded") {
    logger.info(
      "S10",
      "Ignore non-payment Stripe event because it does not change subscriber access",
      {
        eventType: event?.type,
      }
    );
    return;
  }

  const invoice = event?.data?.object;
  const emailRaw = invoice?.customer_email;
  const phoneRaw = invoice?.customer_phone;
  const customerRaw = invoice?.customer;
  const lineDescription = invoice?.lines?.data?.[0]?.description;

  const invoiceEmail = typeof emailRaw === "string" ? emailRaw.trim().toLowerCase() : "";
  const phone = typeof phoneRaw === "string" && phoneRaw.trim() ? phoneRaw.trim() : null;
  const customerId =
    (typeof customerRaw === "string" ? customerRaw : customerRaw?.id)?.trim() || null;

  const interval = deriveIntervalFromDescription(lineDescription);

  // Only log as an error if we couldn't derive it (we can still proceed safely)
  if (interval === "missing") {
    logger.warn("S12", "Subscription interval could not be inferred from Stripe description", {
      eventType: event.type,
      email: invoiceEmail,
      description: typeof lineDescription === "string" ? lineDescription : "missing",
      invoiceId: invoice?.id ?? "missing",
      subscriptionId: invoice?.subscription ?? "none",
    });
  }

  // Insert or update the subscription in Supabase
  try {
    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      db: { schema: SUPABASE_DB_SCHEMA }, // default "public"
      auth: { persistSession: false },
    });

    // A renewal belongs to the account that subscribed, whatever email Stripe holds now.
    let email = invoiceEmail;
    if (customerId) {
      const { data: subscriber, error: lookupError } = await supabase
        .from("users")
        .select("email")
        .eq("stripe_customer_id", customerId)
        .maybeSingle();
      if (lookupError) throw lookupError;
      if (subscriber?.email) email = String(subscriber.email).trim().toLowerCase();
    }

    if (!email) {
      logger.error("S11", "Cannot record subscription because invoice has no customer email", {
        eventType: event.type,
        invoiceId: invoice?.id,
      });
      return;
    }

    const payload = {
      email,
      phone,
      subscription_interval: interval === "missing" ? null : interval,
      last_payment_at: new Date().toISOString(),
      ...(customerId ? { stripe_customer_id: customerId } : {}),
    };

    logger.info("S13", "Prepare customer subscription payload for users table upsert", {
      email,
      phone,
      subscriptionInterval: interval,
      hasCustomerId: Boolean(customerId),
    });

    const { data, error } = await supabase
      .from("users")
      .upsert(payload, { onConflict: "email" }) // requires a UNIQUE constraint on email for best results
      .select()
      .single();

    if (error) {
      logger.error("S14", "Users table upsert failed; cannot record the paid subscription", {
        email,
        error: error.message,
      });
      throw error;
    }

    logger.info("S15", "Users table upsert succeeded after successful payment", {
      email,
      userId: data?.id,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error("S16", "Subscription database step failed after payment webhook", {
      eventType: event.type,
      email: invoiceEmail,
      message: msg,
    });
    throw err;
  }
}

// -------------------- HTTP entry point --------------------
serve(async (req: Request) => {
  const logger = createStructuredLogger("stripe-webhook");
  logger.info("S0", "Receive Stripe webhook request for subscription billing workflow", {
    method: req.method,
    hasStripeSignature: Boolean(req.headers.get("stripe-signature")),
  });

  const sig = req.headers.get("stripe-signature");
  if (!sig) {
    logger.error("S1", "Reject webhook because Stripe signature header is missing", {
      headerName: "stripe-signature",
    });
    return new Response("Missing stripe-signature header", { status: 400 });
  }

  const body = await req.text();

  try {
    // Verify the signature so we only process real Stripe events
    const event = await stripe.webhooks.constructEventAsync(body, sig, STRIPE_WEBHOOK_SECRET);
    logger.info(
      "S2",
      "Stripe webhook signature verified; proceeding with business event processing",
      {
        eventType: event?.type,
        eventId: event?.id,
      }
    );

    await processStripeEvent(logger, event);

    logger.info("S3", "Stripe webhook processing completed successfully", {
      eventType: event?.type,
      eventId: event?.id,
    });
    return new Response("ok", { status: 200 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error("S99", "Stripe webhook processing failed", {
      message: msg,
    });
    // 400 tells Stripe the payload/signature was invalid (or we failed to process). Stripe may retry depending on status.
    return new Response(`Webhook Error: ${msg}`, { status: 400 });
  }
});
