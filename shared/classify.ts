import type { Sorted } from "./types.ts";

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
export function classify(s: Signals): Sorted {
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

/* Promotions: mail that wants to sell something, told apart from newsletters and from notices about what you did. */

const SHOP = /^(offers?|promo(tions?)?|deals?|marketing|sales?|shop|store|rewards?|coupons?|loyalty|specials?|outlet|savings)([+._-].*)?$/i;
/** Notices, whatever they talk about: an issue named "Add a discount code" is not an offer. */
const NOTICE = /^(notifications?|notify|alerts?|security|billing|receipts?|invoices?|orders?|support|accounts?|jobs?|careers|calendar|bookings?|tickets?|shipping|delivery|payments?|builds?|github|root|postmaster|mailer(-daemon)?)([+._-].*)?$/i;
const DONE = /\b(receipt|invoice|order (#|no|number|confirm|placed|shipped|update)|your order|refund|statement|payment (received|due|failed|of)|has (shipped|been (sent|delivered|paid))|out for delivery|booking confirm|itinerary|ticket #|renewal|terms of service|privacy policy)/i;
/** Each of these sells on its own. */
const OFFER = new RegExp([
  "\\d{1,2}\\s?% (off|rabatt|korting|de (descuento|r[eé]duction|desconto)|di sconto|indirim)", "(save|up to|extra|flat) (up to )?[$€£₹¥]?\\s?\\d+\\s?(%|[$€£₹¥]|off\\b)", "(save|get) [$€£₹¥]\\s?\\d+", "[$€£₹¥]\\s?\\d+ off\\b",
  "(?<!\\bfor )\\bsale( (ends|starts|is|now)\\b|[!:])", "\\b(flash|summer|winter|spring|autumn|fall|holiday|year[- ]end|end[- ]of[- ]season|clearance|big|new year'?s?|weekend|mid[- ]season|warehouse) sale\\b",
  "\\b(promo|discount|coupon|voucher) codes?\\b", "\\bcoupons?\\b", "\\bcash ?back\\b", "\\bfree (shipping|delivery)\\b", "\\b(special|exclusive|limited[- ]time|welcome|introductory) (offers?|deals?|prices?|discounts?)\\b",
  "\\b(black friday|cyber monday|prime day|singles'? day)\\b", "\\b(shop|buy) now\\b", "\\bbuy (one|1|2|two)\\b.{0,12}\\bget\\b", "\\b(top|best|today'?s|hot|daily|weekly|weekend|travel|flight|hotel) deals\\b", "\\bdeal of the (day|week)\\b",
  "\\b(rabattcode|gutschein|sonderangebot|schlussverkauf|soldes|code promo|offre sp[eé]ciale|rebajas|oferta especial|descuentos|sconti|saldi|aanbieding|korting|promo[cç][aã]o|indirim)\\b",
].join("|"), "i");
/** These only hint at it. Two together are enough. */
const HINT = /\b(ends (today|tonight|soon|sunday|monday)|last (chance|call|day)|hurry|don'?t miss|limited (time|edition|stock)|new arrivals?|just (landed|dropped|in)|back in stock|collection|bestsellers?|discounts?|deals|offers?|savings?|rewards?|gift cards?|free (gift|trial)|upgrade (now|today)|exclusive|you left something|your (cart|basket)|picked for you|early access|members? only)\b/gi;

export type Advert = { from: { email: string }; subject: string; snippet: string; unsub?: unknown; cat: string };

const hintsIn = (text: string): Set<string> => new Set((text.match(HINT) ?? []).map((h) => h.toLowerCase().replace(/s$/, "")));

/** Worked out from what the list already holds, so mail that arrived long ago is sorted too. */
export function isPromotion(m: Advert): boolean {
  if (m.cat !== "news" && m.cat !== "other") return false;
  const local = m.from.email.split("@")[0] ?? "";
  if (/^(re|aw|sv|antw)\s*:/i.test(m.subject) || DONE.test(m.subject)) return false;
  if (SHOP.test(local)) return true;
  // By law and by habit, advertising comes with a way out of it.
  if (!m.unsub || NOTICE.test(local)) return false;
  if (OFFER.test(m.subject)) return true;
  const hints = hintsIn(m.subject);
  if (OFFER.test(m.snippet)) return hints.size > 0 || m.cat === "other" || !/\b(issue|edition|no\.?|vol\.?|#) ?\d+/i.test(m.subject);
  return hints.size > 0 && hintsIn(`${m.subject} ${m.snippet}`).size > 1;
}
