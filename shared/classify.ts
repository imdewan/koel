import { companyOf } from "./known.ts";
import type { Category, Sorted } from "./types.ts";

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
const URGENT = /\b(verification code|security code|access code|one[- ]time|(sign|log)[- ]?in (code|attempt)|otp|passcode|verify your|password reset|reset your password|new (sign|log)[- ]?in|(unusual|suspicious) (activity|(sign|log)[- ]?in)|two[- ]factor|2[- ]step|2fa)\b/i;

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

/* Which tab. The mail server's headers give a first idea. This looks again at what the list holds, so mail that was loaded long ago moves too. */

/** An invitation to something with a time, whoever's calendar sent it. */
const INVITE = /^(updated )?(invitation|einladung|invitaci[oó]n|convite): .+ @ /i;
/** How a mail begins that was made for thousands: with a way to read it elsewhere. People never write that. */
const ELSEWHERE = /\b(view|read|open|see|show|display)(ing)?\b.{0,60}\b(in|with) (your |a |the )?(web ?)?browser\b|\b(view|read) (it |this |this email |this message )?online\b|\b(web|online|browser) version\b|\bim browser (ansehen|anzeigen|[öo]ffnen|lesen)\b|\bdans (votre|le|ton) navigateur\b|\ben (el|tu|su) navegador\b|\bnel (tuo )?browser\b/i;
/** Suggestions to look at more of what they have. */
const PICKS = /^(recommend(ations?|ed|s)?|suggest(ions?|ed)?|discover|explore|inspir(e|ation)|trending|popular|pins?|pinbot|picks?|foryou|for-you)([+._-].*)?$/i;
const DESK = /^(reminders?|connect|comms?|communications?|engage(ment)?|welcome|greetings|(customer)?[._-]?care|help(desk)?|contact(us)?|enquir(y|ies)|outreach)([+._-].*)?$/i;
/** The part of an address that big senders keep for sending, as in e.shop.com or explore.pinterest.com. */
const SENDS = /^(e|em|ems|emails?|e-?mailers?|mailers?|mailing|news(letters?)?|notif(y|ications?)|marketing|mktg?|inspire|explore|discover|updates?|sends?|sent|campaigns?|promo(tions?)?|offers?|engage|post|replies|bounces?|alerts?|announce(ments?)?|info)\d*$/i;
const GROUP = /\b(team|support|newsletter|association|society|foundation|community|network|club|store|shop|careers|customer (care|service|success)|no-?reply)\b/i;
/** About the reader's own business with them, so not an advert. */
const OWN = /\b(accounts?|password|(sign|log)[- ]?(in|up)|security|verif(y|ied|ication)|confirm|invit(ed?|ation)|reminder|payments?|subscription|policy|terms|bill|due|expir(es?|ed|ing|y)|appointment|booking|reservation)\b/i;

const plainName = (s: string): string => s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
/** "Pinterest" writing from pinterest.com is the company, not somebody who works there. */
function selfNamed(name: string, local: string, domain: string): boolean {
  const n = plainName(name.replace(/\.(com|in|co|io|net|org)\b.*$/i, ""));
  if (n.length < 2) return false;
  const company = companyOf(domain);
  if (company && plainName(company.name) === n) return true;
  // One word only: Jane Doe may well write from janedoe.com. And lena@lena.dev is Lena.
  return !/\s/.test(name.trim()) && plainName(local) !== n && domain.split(".").slice(0, -1).some((l) => l.length > 2 && plainName(l) === n);
}

export type Held = { from: { name: string; email: string }; subject: string; snippet: string; unsub?: unknown; cat: Sorted };

export function tabOf(m: Held): Category {
  if (URGENT.test(m.subject) || INVITE.test(m.subject)) return "important";
  if (m.cat !== "important") return isPromotion(m) ? "promo" : m.cat;
  const [local = "", domain = ""] = m.from.email.toLowerCase().split("@");
  const elsewhere = ELSEWHERE.test(m.snippet.slice(0, 260));
  const itself = selfNamed(m.from.name, local, domain);
  const labels = domain.split(".");
  const picks = PICKS.test(local);
  const machine = elsewhere || itself || picks || DESK.test(local) || GROUP.test(m.from.name) || (labels.length > 2 && labels.slice(0, -2).some((l) => SENDS.test(l)));
  if (!machine || /^(re|aw|sv|antw)\s*:/i.test(m.subject)) return "important";
  const own = OWN.test(m.subject) || DONE.test(m.subject) || NOTICE.test(local);
  if (!own && (picks || (elsewhere && itself))) return "promo";
  if (isPromotion({ ...m, cat: "other", unsub: m.unsub ?? (elsewhere || undefined) })) return "promo";
  return elsewhere && !own ? "news" : "other";
}
