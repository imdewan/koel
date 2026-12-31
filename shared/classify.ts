import type { Category } from "./types.ts";

const ROBOT =
  /^(no-?reply|do-?not-?reply|notifications?|notify|alerts?|updates?|mailer(-daemon)?|bounces?|automated|auto|system|root|postmaster|support|billing|receipts?|invoices?|orders?|team|hello|info|news(letter)?|marketing|digest|jobs?|careers|security|accounts?|service|admin|feedback|members?|offers?|promo(tions)?)([+._-].*)?$/i;

const NEWS = /^(news(letter)?|digest|marketing|offers?|promo(tions)?|deals?|weekly|daily|editor|community|events?)([+._-].*)?$/i;

export type Signals = {
  fromEmail: string;
  listId?: string;
  listUnsubscribe?: string;
  precedence?: string;
  autoSubmitted?: string;
  subject: string;
  gmailImportant?: boolean;
};

/** Sign-in codes and security notices are automated, but you are waiting for them. */
const URGENT = /\b(verification code|security code|one[- ]time|sign[- ]?in code|login code|otp|passcode|verify your|password reset|reset your password|new sign[- ]?in)\b/i;

/**
 * Sort a message without reading its body or asking a model: who wrote it (a person or a system)
 * and whether it went to a list. Runs in microseconds, and anything it gets wrong is one keystroke
 * to correct for good.
 */
export function classify(s: Signals): Category {
  const local = s.fromEmail.split("@")[0] ?? "";
  if (URGENT.test(s.subject)) return "important";
  const bulk = !!s.listUnsubscribe || !!s.listId || /^(bulk|list|junk)$/i.test(s.precedence ?? "");
  const robot = ROBOT.test(local) || (!!s.autoSubmitted && !/^no$/i.test(s.autoSubmitted));
  if (bulk && !robot) return "news";
  if (NEWS.test(local)) return "news";
  if (robot || bulk) return "other";
  return "important";
}

/** An address nobody writes to: no-reply senders, and bounce addresses that carry the receiver's own address inside ("1ax-you=example.com@bounce.shop.com"). */
export function machineAddress(email: string): boolean {
  const local = email.split("@")[0] ?? "";
  return local.includes("=") || local.length > 40 || /(^|[._+-])(no-?reply|do-?not-?reply|mailer-daemon|bounces?)([._+-]|$)/i.test(local);
}
