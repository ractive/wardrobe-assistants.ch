import * as React from "react";
import { render } from "react-email";
import { Resend } from "resend";
import { type ParamsFor, type TemplateKey, templates } from "./email-templates";
import { env } from "./env";

export type SendEmailInput = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

function maskEmail(address: string): string {
  const at = address.indexOf("@");
  if (at <= 0) return "[redacted]";
  const local = address.slice(0, at);
  const domain = address.slice(at);
  const visible = local.slice(0, 1);
  return `${visible}${"*".repeat(Math.max(local.length - 1, 1))}${domain}`;
}

/** Strip CR/LF from a string to prevent email header injection. */
function stripCrLf(value: string): string {
  return value.replace(/[\r\n]+/g, " ");
}

// The List-Unsubscribe header satisfies Gmail/Yahoo bulk-sender requirements.
// We include it on all sends (templated + single) for simplicity — the header
// is harmless on transactional mail and removes the need for per-template
// decisions.
const LIST_UNSUBSCRIBE_HEADER =
  "<mailto:info@wardrobe-assistants.ch?subject=unsubscribe>";

/**
 * The first setting the chosen mail service (ADR-027, `MAIL_PROVIDER`) lacks,
 * or undefined when it has all it needs. There is no falling back to the other
 * service: without the chosen one's values, development logs the mail and
 * every other environment throws (production never boots that way, see env.ts).
 */
function missingMailSetting(): string | undefined {
  if (env.mailProvider === "scaleway") {
    if (env.scalewayTemSecretKey === undefined)
      return "SCALEWAY_TEM_SECRET_KEY";
    if (env.scalewayTemProjectId === undefined)
      return "SCALEWAY_TEM_PROJECT_ID";
    return undefined;
  }
  return env.resendApiKey === undefined ? "RESEND_API_KEY" : undefined;
}

const SCALEWAY_TIMEOUT_MS = 15_000;

// Scaleway Transactional Email exists only in the region fr-par.
const SCALEWAY_TEM_URL =
  "https://api.scaleway.com/transactional-email/v1alpha1/regions/fr-par/emails";

/** `Name <address>` or a bare address, split as Scaleway wants the sender. */
export function splitSender(from: string): { email: string; name?: string } {
  const named = /^\s*"?([^"<]*?)"?\s*<([^<>\s]+)>\s*$/.exec(from);
  if (!named) return { email: from.trim() };
  const [, name = "", email = ""] = named;
  return name ? { email, name } : { email };
}

// Scaleway's error `type` (`invalid_arguments`, `permissions_denied`,
// `quotas_exceeded`, …) is one lower-case word, safe for a log line once
// checked. Its `message` is never logged: it may name the recipient.
const ERROR_TYPE = /^[a-z][a-z0-9_]{0,63}$/;

type OutgoingMail = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

/**
 * Hands one mail to Scaleway Transactional Email with plain `fetch` (no SDK
 * for one request). Throws a generic error when Scaleway refuses it or cannot
 * be reached; the log line carries the status and Scaleway's error type, never
 * its message or the full address.
 */
async function sendViaScaleway(mail: OutgoingMail): Promise<void> {
  const secretKey = env.scalewayTemSecretKey;
  const projectId = env.scalewayTemProjectId;
  if (secretKey === undefined || projectId === undefined) {
    throw new Error("Scaleway Transactional Email is not configured");
  }
  let response: Response;
  try {
    response = await fetch(SCALEWAY_TEM_URL, {
      method: "POST",
      // A stalled Scaleway must not hold a password reset or an offer action
      // for undici's 300 s default: give up and report the generic error.
      signal: AbortSignal.timeout(SCALEWAY_TIMEOUT_MS),
      headers: {
        "X-Auth-Token": secretKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: splitSender(env.emailFrom),
        to: [{ email: mail.to }],
        subject: mail.subject,
        text: mail.text,
        ...(mail.html !== undefined ? { html: mail.html } : {}),
        project_id: projectId,
        additional_headers: [
          { key: "List-Unsubscribe", value: LIST_UNSUBSCRIBE_HEADER },
        ],
      }),
    });
  } catch (err) {
    console.error("[email] Scaleway send threw", {
      name: err instanceof Error ? err.name : typeof err,
      to: maskEmail(mail.to),
    });
    throw new Error("Email could not be sent.");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => undefined)) as
      | { type?: unknown }
      | undefined;
    const type =
      typeof body?.type === "string" && ERROR_TYPE.test(body.type)
        ? body.type
        : undefined;
    console.error("[email] Scaleway send failed", {
      status: response.status,
      ...(type !== undefined ? { type } : {}),
      to: maskEmail(mail.to),
    });
    throw new Error("Email could not be sent.");
  }
  // Release the connection; the accepted mail's id is not needed.
  await response.body?.cancel();
}

export async function sendEmail(input: SendEmailInput): Promise<void> {
  const { to, text, html } = input;
  // Defense-in-depth: strip CR/LF from caller-supplied subject so single-shot
  // callers get the same header-injection guard that sendTemplated applies.
  const subject = stripCrLf(input.subject);

  const missing = missingMailSetting();
  if (missing !== undefined && env.nodeEnv === "development") {
    // Dev fallback: print the email so template work doesn't require a real
    // mail key. Setting the chosen service's key(s) in dev opts back into
    // real sends.
    console.log(
      [
        `--- dev email (${missing} unset) ---`,
        `to:      ${maskEmail(to)}`,
        `subject: ${subject}`,
        "",
        text,
        "--- end dev email ---",
      ].join("\n"),
    );
    return;
  }

  // The env tripwire requires the chosen service's settings in production, so
  // they are present by the time we get here outside the dev fallback.
  if (missing !== undefined) {
    throw new Error(`${missing} is required to send email`);
  }

  if (env.mailProvider === "scaleway") {
    await sendViaScaleway({
      to,
      subject,
      text,
      ...(html !== undefined ? { html } : {}),
    });
    return;
  }

  const resend = new Resend(env.resendApiKey);
  const { error } = await resend.emails.send({
    from: env.emailFrom,
    to,
    subject,
    text,
    ...(html !== undefined ? { html } : {}),
    headers: {
      "List-Unsubscribe": LIST_UNSUBSCRIBE_HEADER,
    },
  });
  if (error) {
    // iter-16f / C-SEC-08: don't propagate provider error text — it can
    // include partial recipient strings or upstream details. Log only
    // non-PII fields server-side; throw a generic message that is safe
    // to surface. We deliberately omit `error.message` because Resend's
    // error text occasionally echoes the recipient address back.
    console.error("[email] Resend send failed", {
      name: error.name,
      to: maskEmail(to),
    });
    throw new Error("Email could not be sent.");
  }
}

/**
 * Renders a named template with the given params and sends the email.
 * Type-safe: the compiler enforces that `params` matches the template's
 * declared param type.
 */
export async function sendTemplated<K extends TemplateKey>(
  key: K,
  to: string,
  params: ParamsFor<K>,
): Promise<void> {
  const entry = templates[key];
  const element = React.createElement(
    entry.component as (p: ParamsFor<K>) => React.ReactElement,
    params,
  );
  const [html, text] = await Promise.all([
    render(element),
    render(element, { plainText: true }),
  ]);
  const subject = (entry.subject as (p: ParamsFor<K>) => string)(params);
  await sendEmail({ to, subject: stripCrLf(subject), text, html });
}

/**
 * Renders a named template once per recipient and sends it through the
 * chosen mail service. Resend: its batch API (up to 100 per HTTP call),
 * larger lists chunked sequentially; per-chunk errors count all recipients in
 * that chunk as failed. Scaleway has no batch endpoint: one request per
 * recipient, sequentially, each failure counted on its own.
 *
 * Returns aggregate `{ sent, failed }`. Errors are logged but do not throw.
 *
 * In dev (without the chosen service's key), prints a summary to the console
 * instead of sending.
 */
export async function sendTemplatedBatch<K extends TemplateKey>(
  key: K,
  recipients: ReadonlyArray<{ to: string; params: ParamsFor<K> }>,
): Promise<{ sent: number; failed: number }> {
  if (recipients.length === 0) return { sent: 0, failed: 0 };

  const entry = templates[key];

  // Dev fallback: console-log a summary, don't send.
  const missing = missingMailSetting();
  if (missing !== undefined && env.nodeEnv === "development") {
    console.log(
      [
        `--- dev batch email (${missing} unset) ---`,
        `template: ${key}`,
        `recipients: ${recipients.map((r) => maskEmail(r.to)).join(", ")}`,
        "--- end dev batch email ---",
      ].join("\n"),
    );
    return { sent: recipients.length, failed: 0 };
  }

  if (missing !== undefined) {
    throw new Error(`${missing} is required to send email`);
  }

  // Render each recipient's email (params may differ per recipient).
  const rendered = await Promise.all(
    recipients.map(async (r) => {
      const element = React.createElement(
        entry.component as (p: ParamsFor<K>) => React.ReactElement,
        r.params,
      );
      const [html, text] = await Promise.all([
        render(element),
        render(element, { plainText: true }),
      ]);
      const subject = (entry.subject as (p: ParamsFor<K>) => string)(r.params);
      return { to: r.to, subject: stripCrLf(subject), html, text };
    }),
  );

  let sent = 0;
  let failed = 0;

  if (env.mailProvider === "scaleway") {
    for (const r of rendered) {
      try {
        await sendViaScaleway(r);
        sent += 1;
      } catch {
        // sendViaScaleway has logged the status and error type already.
        failed += 1;
      }
    }
    return { sent, failed };
  }

  const resend = new Resend(env.resendApiKey);

  // Chunk into batches of 100 (Resend API limit) and send sequentially.
  const CHUNK_SIZE = 100;

  for (let i = 0; i < rendered.length; i += CHUNK_SIZE) {
    const chunk = rendered.slice(i, i + CHUNK_SIZE);
    const payload = chunk.map((r) => ({
      from: env.emailFrom,
      to: r.to,
      subject: r.subject,
      html: r.html,
      text: r.text,
      headers: {
        "List-Unsubscribe": LIST_UNSUBSCRIBE_HEADER,
      },
    }));

    try {
      const { error } = await resend.batch.send(payload);
      if (error) {
        console.error("[email] Resend batch send failed", {
          name: error.name,
          chunkStart: i,
          chunkSize: chunk.length,
        });
        failed += chunk.length;
      } else {
        sent += chunk.length;
      }
    } catch (err) {
      console.error("[email] Resend batch send threw", {
        chunkStart: i,
        chunkSize: chunk.length,
        err,
      });
      failed += chunk.length;
    }
  }

  return { sent, failed };
}
