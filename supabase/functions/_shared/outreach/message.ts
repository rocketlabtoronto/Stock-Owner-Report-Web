import { InputError, type Copy, type State } from "./types.ts";
import { normalize, validEmail } from "./mail-http.ts";

type Env = (name: string) => string;
const unsafe = /[\p{Cc}\u2028\u2029]/u;
const invalidBody = /(?![\t\r\n])\p{Cc}/u;

export function validateName(name: unknown) {
  if (
    typeof name !== "string" ||
    !name.trim() ||
    unsafe.test(name) ||
    /[{}]/.test(name) ||
    name.length > 100
  )
    throw new InputError("Use a single line of plain text for the name (up to 100 characters).");
  return name.trim();
}

export function validateCopy(copy: Copy, allowPartial = false): Copy {
  if (
    typeof copy?.subject !== "string" ||
    typeof copy.body !== "string" ||
    copy.subject.length > 250 ||
    copy.body.length > 12000 ||
    unsafe.test(copy.subject) ||
    invalidBody.test(copy.body) ||
    (!allowPartial && (!copy.subject.trim() || !copy.body.trim()))
  )
    throw new InputError(
      "Enter a single-line subject (up to 250 characters) and message (up to 12,000 characters)."
    );
  if ([copy.subject, copy.body].some((t) => /[{}]/.test(t.replaceAll("{name}", ""))))
    throw new InputError("Only {name} is supported. Remove unknown or incomplete placeholders.");
  return { subject: copy.subject.trim(), body: copy.body.trim() };
}

export function identity(env: Env) {
  const mailbox = env("OUTREACH_MAILBOX"),
    name = env("OUTREACH_SENDER_NAME"),
    address = env("OUTREACH_POSTAL_ADDRESS");
  const sender = (name || "[Sender name]") + " <" + (mailbox || "mailbox not configured") + ">";
  const footer =
    "Commercial message from " + sender + "\n" + (address || "[Postal address required]");
  const ready = !!(
    name.trim() &&
    address.trim() &&
    validEmail(mailbox) &&
    !unsafe.test(name + address) &&
    !/[{}<>]/.test(name + address)
  );
  return { sender, footer, ready };
}

// Graph sends plain text and previews are React text nodes. Never interpret HTML or
// replacement directives like "$&" in a contact's name.
export function renderMessage(env: Env, copy: Copy, name: string, url: string): Copy {
  const validated = validateCopy(copy);
  const first = validateName(name);
  const merge = (text: string) => text.replaceAll("{name}", () => first);
  const subject = merge(validated.subject);
  const body =
    merge(validated.body) +
    "\n\n" +
    identity(env).footer +
    "\nUnsubscribe from all SOR outreach: " +
    url;
  if (unsafe.test(subject) || /[{}]/.test(subject + body) || unsafe.test(url))
    throw new InputError("Review sender details and unresolved placeholders.");
  return { subject, body };
}

const encoder = new TextEncoder();
async function tokenKey(env: Env) {
  const secret = env("OUTREACH_UNSUBSCRIBE_SECRET");
  if (secret.length < 32) throw new InputError("Configure an unsubscribe key.");
  const raw = await crypto.subtle.digest("SHA-256", encoder.encode("outreach-optout-v1:" + secret));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export function unsubscribeOrigin(env: Env) {
  return (env("OUTREACH_PUBLIC_ORIGIN") || env("APP_BASE_URL")).replace(/\/$/, "");
}

export function unsubscribeBase(env: Env) {
  const site = unsubscribeOrigin(env);
  const project = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(env("SUPABASE_URL"));
  if (
    !project ||
    !/^https:\/\/[a-z0-9.-]+$/i.test(site) ||
    env("OUTREACH_UNSUBSCRIBE_SECRET").length < 32
  )
    return "";
  return site + "/outreach-unsubscribe.html#" + project[1] + ".";
}

export async function optOutLink(env: Env, email: string) {
  const base = unsubscribeBase(env);
  if (!base || !validEmail(normalize(email))) throw new InputError("Unsubscribe link unavailable.");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await tokenKey(env),
    encoder.encode(normalize(email))
  );
  return (
    base +
    btoa(String.fromCharCode(...iv, ...new Uint8Array(data)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "")
  );
}

export async function optOutEmail(env: Env, token: unknown) {
  try {
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,420}$/.test(token)) throw Error();
    const data = Uint8Array.from(atob(token.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
      c.charCodeAt(0)
    );
    const bytes = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: data.slice(0, 12) },
      await tokenKey(env),
      data.slice(12)
    );
    const email = new TextDecoder().decode(bytes);
    if (validEmail(email)) return email;
  } catch {
    /* no token contents or cryptographic details in logs */
  }
  throw new InputError("This unsubscribe link is invalid. Please reply to the sender to opt out.");
}

export function suppress(s: State, email: string, at: string) {
  const address = normalize(email);
  if (address) (s.mail.suppressions ??= {})[address] ??= at;
  for (const contact of Object.values(s.contacts)) {
    if (address && normalize(contact.email) === address) contact.suppressed = true;
  }
}
