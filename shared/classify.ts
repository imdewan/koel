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
const URGENT = new RegExp([
  "\\b(verification|security|access|confirmation|single[- ]use|authentication|activation|(sign|log)[- ]?in|temporary( access)?|one[- ]time|backup) codes?\\b", "\\bone[- ]time (pass|pin|otp|link|sign|log)", "\\b(otp|passcode|2fa|two[- ]factor|2[- ]step)\\b", "\\b\\d{4,8} is your\\b",
  "\\bverify your\\b", "\\bpassword (reset|(was |has been )?(changed|updated))\\b", "\\breset your .{0,24}password\\b", "\\b(app[- ]specific|new app) password\\b",
  "\\bnew ((sign|log)[- ]?in|device)\\b", "\\b(unusual|suspicious) (activity|(sign|log)[- ]?in)\\b", "\\b(sign|log)[- ]?in (attempt|detected)\\b", "\\bused to sign in\\b", "\\bsecurity (alert|notice|notification|incident)\\b", "\\baccount (has been |was |is )?(locked|suspended|disabled|compromised)\\b",
].join("|"), "i");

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
  "(?<!\\bfor )\\bsale( (ends|starts|is|now)\\b|[!:])", "\\b\\d+[- ](hours?|days?) sale\\b", "\\b(flash|summer|winter|spring|autumn|fall|holiday|year[- ]end|end[- ]of[- ]season|clearance|big|new year'?s?|weekend|mid[- ]season|warehouse) sale\\b",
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
  if (SHOP.test(local) || (m.from.email.split("@")[1] ?? "").split(".").slice(0, -2).some((l) => SHOP.test(l))) return true;
  // By law and by habit, advertising comes with a way out of it.
  if (!m.unsub || NOTICE.test(local)) return false;
  if (OFFER.test(m.subject)) return true;
  const hints = hintsIn(m.subject);
  if (OFFER.test(m.snippet)) return hints.size > 0 || m.cat === "other" || !/\b(issue|edition|no\.?|vol\.?|#) ?\d+/i.test(m.subject);
  return hints.size > 0 && hintsIn(`${m.subject} ${m.snippet}`).size > 1;
}

/* Which tab. The mail server's headers give a first idea. This looks again at what the list holds, so mail that was loaded long ago moves too. */

/** An invitation to something with a time, whoever's calendar sent it. */
const INVITE = /^((updated|cancell?ed) )?(invitation|event|einladung|invitaci[oó]n|convite)( with note)?: .+ @ /i;
/** How a mail begins that was made for thousands: with a way to read it elsewhere. People never write that. */
const ELSEWHERE = /\b(view|read|open|see|show|display)(ing)?\b.{0,60}\b(in|with) (your |a |the )?(web ?)?browser\b|\b(view|read) (it |this |this email |this message )?online\b|\b(web|online|browser) version\b|\bim browser (ansehen|anzeigen|[öo]ffnen|lesen)\b|\bdans (votre|le|ton) navigateur\b|\ben (el|tu|su) navegador\b|\bnel (tuo )?browser\b/i;
/** Suggestions to look at more of what they have. */
const PICKS = /^(recommend(ations?|ed|s)?|suggest(ions?|ed)?|discover|explore|inspir(e|ation)|trending|popular|pins?|pinbot|picks?|foryou|for-you)([+._-].*)?$/i;
const DESK = /^(reminders?|connect|comms?|communications?|engage(ment)?|welcome|greetings|(customer)?[._-]?care|help(desk)?|contact(us)?|enquir(y|ies)|outreach|returns?|refunds?|e-?bills?|statements?|transactions?|recruiting|apply)([+._-].*)?$/i;
/** The same said at the end, as in bank-statement or drive-shares-noreply. */
const TAIL = /([._+-](team|support|alerts?|updates?|notifications?|marketing|news|digest|billing|statements?)|(statement|customercare|customerservice|custcomm|newsletter|notifications?|rewards|no[-_.]?reply))$/i;
const NOBODY = /(^|[._+-])(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|bounces?)([._+-]|$)/i;
/** The part of an address that big senders keep for sending, as in e.shop.com or explore.pinterest.com. */
const SENDS = /^(t|e|em|ems|e-?mails?|e-?mailers?|mailers?|mailing|news(letters?)?|notif(y|ications?)|marketing|mktg?|inspire|explore|discover|updates?|sends?|sent|campaigns?|promo(tions?)?|offers?|engage|post|replies|bounces?|alerts?|announce(ments?)?|info|team)\d*$/i;
const GROUP = /\b(team|support|newsletter|association|society|foundation|community|network|club|store|shop|careers|customer (care|service|success)|no-?reply)\b/i;
/** About the reader's own business with them, so not an advert. */
const OWN = /\b(accounts?|password|(sign|log)[- ]?(in|up)|security|verif(y|ied|ication)|confirm|invit(ed?|ation)|reminder|payments?|subscription|policy|terms|(your|new) .{0,20}bill|due|expir(es?|ed|ing|y)|appointment|booking|reservation)\b/i;

/** An answer to something they applied for. */
const APPLIED = /\b(thanks?|thank you) for (applying|your application)\b|\byour application\b/i;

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

/* Receipts, orders, bills and the bank. Only ever asked about mail that a machine sent: an invoice from Maya is mail from Maya. */

const SUM = "(?:[$€£₹¥]|\\b(?:rs|inr|usd|eur|gbp|myr|rm|aed|sgd|aud|cad)\\b\\.?) ?\\d[\\d,.]*";
const MONEY = new RegExp([
  `${SUM}.{0,60}\\b(debited|credited|paid|spent|received|withdrawn|refunded|charged|added to|transferred|deducted|due|is here)\\b`, "\\b(debited|credited|withdrawn|refunded)\\b", "\\ba/c\\b",
  "\\b(e-?|account |bank |card |portfolio |consolidated |(?:\\w+[- ])?\\d{4} )statements?\\b", "\\bstatement (for|is|ready|as on|of (?!work|purpose|intent|support))",
  "\\btxn\\b", "\\b(upi|neft|imps|rtgs|card|wire) (transactions?|payments?|transfers?)\\b", "\\btransactions?\\b.{0,30}\\b(alert|confirm\\w*|receipt|success\\w*|fail\\w*|declined|advice|in your)\\b",
  "\\b(payment|transfer|deposit|withdrawal|refund|payout|premium|instal?ment|emi|autopay|recharge|purchase)\\b.{0,30}\\b(received|sent|success\\w*|failed|unsuccessful|declined|initiated|processed|due|overdue|confirm\\w*|completed?|pending|scheduled)\\b", "\\bupcoming (premium|payment|instal?ment|bill)\\b",
  "\\b(receipt|invoice) (from|for|#|no|is|attached|\\d)", "\\byour .{0,30}\\b(receipt|invoice|bill)\\b", "\\b(new )?bill (for|from|is|of|due|generated|payment)\\b", "^(tax )?(receipt|invoice|bill)\\b",
  "\\border (#|no\\b|number|id\\b|confirm\\w*|update|placed|received|status)", "\\border .{0,14}\\d{4,}", "\\b(your|the) (.{0,40} )?(orders?|package|parcel|shipment|delivery|return|items?)\\b.{0,60}\\b(placed|confirmed|received|shipped|dispatched|delivered|on (its|the) way|arriving|out for delivery|cancell?ed|complete|delayed|returned)\\b",
  "^(ordered|shipped|dispatched|delivered|arriving( \\w+)?|out for delivery|delivery attempted|refunded|returned)\\b ?:", "\\b(processing|delivered|shipped|received|packed|regarding) your (recent )?(order|package|item|return)\\b", "\\byour (return|refund) (of|for|is|has)\\b", "\\breturn received\\b",
  "\\b(subscription|membership|plan)\\b.{0,40}\\b(confirmed|renew(s|ed|al)?|expir(ed|es|ing|y)|cancell?ed|activated)\\b", "\\byou will be charged\\b", "\\b(booking|reservation)\\b.{0,30}\\b(confirm\\w*|id|ref\\w*|number)\\b", "\\b(itinerary|e-?ticket|boarding pass|contract note|units allocated|trades? executed|demat account)\\b", "\\bhere are your tickets\\b", "\\bfunds ?/ ?securities balance\\b",
].join("|"), "i");
/** Addresses that write about nothing else. */
const TILL = /(^|[._-])(receipts?|invoices?|billing|e-?bills?|orders?|order-updates?|auto-confirm|shipments?(-tracking)?|returns?|refunds?|transactions?|transaction-updates?|statements?)([._+-]|$)|statement$/i;
/** Waits for the reader to pay, or for a payment to be put right. */
const DUE = /\b(bill|payment|premium|invoice|instal?ment|emi|rent|amount|balance)s?\b.{0,40}\b(over)?due\b(?! to)|\b(over)?due (on|by|date|today|tomorrow|soon)\b|\bupcoming (premium|payment|instal?ment|bill)\b|\bnew bill\b|\bpayment (has |was )?(failed|declined|unsuccessful)\b|\binsufficient (balance|funds)\b/i;
export const isDue = (subject: string): boolean => DUE.test(subject);

const LEGAL = /\b(terms of (service|use)|terms and conditions|privacy (policy|notice|statement)|legal agreements?|user agreement|polic(y|ies) (update|reminder))\b|^\[legal/i;
/** Places where people follow each other. */
const SOCIAL = /(^|\.)(facebook(mail)?\.com|instagram\.com|linkedin\.com|twitter\.com|x\.com|pinterest\.[a-z.]+|reddit(mail)?\.com|discord(app)?\.com|tiktok\.com|snapchat\.com|threads\.(net|com)|quora\.com|whatsapp\.com|telegram\.org|tumblr\.com|twitch\.tv|youtube\.com|strava\.com|meetup\.com|nextdoor\.[a-z.]+|bumble\.com|(go)?tinder\.com|hinge\.co|okcupid\.com|vk\.com|mastodon\.(social|online)|bsky\.app|bereal\.com|weibo\.com|xing\.com|goodreads\.com|letterboxd\.com|couchsurfing\.com)$/i;
/** Sent by a machine, but because of a person or for something that waits for an answer. */
const WAITS = /\b(shared with you|invited you to|assigned (you|to you)|requests? access|review requested|requested your|action (required|needed|advised)|(response|reply|signature|documents?|disposal) (is |are )?(required|needed)|your (.{0,16} )?(case|query|complaint|concern|ticket|enquiry|inquiry|grievance)\b|case (no|number|id)\b|support request)/i;
const PICTURE = /\p{Extended_Pictographic}/u;
/** Anyone can have an address here, so the domain says nothing about who writes. */
const ANYONE = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|rocketmail|icloud|me|mac|aol|proton(mail)?|pm|gmx|web|t-online|rediffmail|zoho(mail)?|fastmail|hey|yandex|mail|qq|163|126|naver)\./i;

/** Apple hides addresses like this: hi_at_shop_com_a1b2c3_d4e5f6a7@privaterelay.appleid.com. The real one is inside. */
function unhidden(email: string): string {
  const m = /^(.+)_at_(.+)_[a-z0-9]{6,}_[0-9a-f]{6,}@privaterelay\.appleid\.com$/.exec(email);
  return m ? `${m[1]}@${m[2].replace(/_/g, ".")}` : email;
}

/** Whether a company's computer wrote this, when the server took it for a person. */
function isMachine(name: string, local: string, domain: string): boolean {
  if (NOBODY.test(local) || TAIL.test(local) || DESK.test(local) || GROUP.test(name)) return true;
  if (ANYONE.test(domain)) return false;
  const labels = domain.split(".");
  if (labels.length > 2 && labels.slice(0, -2).some((l) => SENDS.test(l))) return true;
  const company = companyOf(domain);
  const words = name.split(/[\s,()|]+/).map(plainName).filter((w) => w.length > 2);
  if (company) return !name.trim() || name.includes("@") || plainName(name).includes(plainName(company.name));
  // "Uniform Shop" at uniform.example is the shop. "Rohan from Uniform", writing as rohan@, is Rohan.
  return words.length > 1 && labels.slice(0, -1).some((l) => l.length > 3 && words.includes(plainName(l))) && !words.some((w) => plainName(local).startsWith(w)) && !/^(hi|hey|hello|me|mail|contact|post)$/i.test(local);
}

/** The tab that fits best. Somebody who does not have that tab gets the mail in the next best one, see `landing`. */
export function tabOf(m: Held): Category {
  const { subject } = m;
  const [local = "", domain = ""] = unhidden(m.from.email.toLowerCase()).split("@");
  if (URGENT.test(subject) || INVITE.test(subject) || /^(mailer-daemon|postmaster)$/.test(local)) return "important";
  const elsewhere = ELSEWHERE.test(m.snippet.slice(0, 260));
  const itself = selfNamed(m.from.name, local, domain);
  const picks = PICKS.test(local);
  if (m.cat === "important") {
    if (/^(re|aw|sv|antw)\s*:/i.test(subject)) return "important";
    if (!(elsewhere || itself || picks || isMachine(m.from.name, local, domain))) return "important";
  }
  if (LEGAL.test(subject)) return "other";
  if ((MONEY.test(subject) && !OFFER.test(subject)) || TILL.test(local)) return "money";
  const own = OWN.test(subject) || APPLIED.test(subject) || DONE.test(subject) || NOTICE.test(local);
  if (m.cat !== "news" && !own && (picks || (elsewhere && itself))) return "promo";
  if (m.cat === "important" ? isPromotion({ ...m, cat: "other", unsub: m.unsub ?? (elsewhere || undefined) }) : isPromotion(m)) return "promo";
  if (SOCIAL.test(domain)) return picks ? "promo" : "social";
  if (!m.unsub && WAITS.test(subject)) return "important";
  if (m.cat === "news") return NOTICE.test(local) || APPLIED.test(subject) ? "other" : "news";
  // What is left tells the reader something. Is it about them, or the same for everybody?
  const sends = domain.split(".").slice(0, -2).some((l) => SENDS.test(l));
  return !own && (!!m.unsub || elsewhere || PICTURE.test(subject) || (sends && !NOBODY.test(local))) ? "news" : "other";
}

const NEXT: Record<Category, Category[]> = { important: [], other: [], news: ["other"], promo: ["news", "other"], money: ["other"], social: ["other"] };
/** Where mail goes for somebody who has only some of the tabs. */
export function landing(cat: Category, subject: string, has: (c: Category) => boolean): Category {
  if (has(cat)) return cat;
  if (cat === "money" && isDue(subject)) return "important";
  return NEXT[cat].find(has) ?? "important";
}
