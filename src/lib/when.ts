/** Turn "tomorrow 8am", "fri", "in 2 hours" or "15 jan 3pm" into a moment. */

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MORNING = 8;

const at = (d: Date, h: number, m = 0): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0, 0);
const plus = (d: Date, days: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, d.getHours(), d.getMinutes());

function clock(text: string): { h: number; m: number; rest: string } | null {
  const named = /\b(noon|midday|midnight|morning|afternoon|evening|tonight)\b/i.exec(text);
  const exact = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)\b/i.exec(text) ?? /\b(?:at\s+)?(\d{1,2}):(\d{2})()\b/i.exec(text) ?? /\bat\s+(\d{1,2})()()\b/i.exec(text);
  if (exact) {
    let h = Number(exact[1]);
    const m = Number(exact[2] || 0);
    const half = exact[3]?.toLowerCase()[0];
    if (h > 23 || m > 59) return null;
    if (half === "p" && h < 12) h += 12;
    else if (half === "a" && h === 12) h = 0;
    else if (!half && !exact[2] && h >= 1 && h <= 6) h += 12;
    return { h, m, rest: text.replace(exact[0], " ") };
  }
  if (named) {
    const h = { noon: 12, midday: 12, midnight: 0, morning: MORNING, afternoon: 13, evening: 18, tonight: 18 }[named[1].toLowerCase()]!;
    return { h, m: 0, rest: text.replace(named[0], named[1].toLowerCase() === "tonight" ? " today " : " ") };
  }
  return null;
}

export function parseWhen(input: string, now = new Date()): Date | null {
  const text = input.trim().toLowerCase().replace(/,/g, " ");
  if (!text) return null;

  const span = /^(?:in\s+)?(\d+(?:\.\d+)?|an?)\s*(m|mins?|minutes?|h|hrs?|hours?|d|days?|w|wks?|weeks?|mo|months?)$/.exec(text);
  if (span) {
    const n = /^an?$/.test(span[1]) ? 1 : Number(span[1]);
    const unit = span[2];
    if (/^mo/.test(unit)) {
      // A month after 31 January is the last day of February, not early March.
      const last = new Date(now.getFullYear(), now.getMonth() + Math.round(n) + 1, 0);
      return at(new Date(last.getFullYear(), last.getMonth(), Math.min(now.getDate(), last.getDate())), MORNING);
    }
    if (/^m/.test(unit)) return new Date(now.getTime() + n * 60_000);
    if (/^h/.test(unit)) return new Date(now.getTime() + n * 3600_000);
    return at(plus(now, Math.round(n * (/^w/.test(unit) ? 7 : 1))), MORNING);
  }

  const time = clock(text);
  const rest = (time?.rest ?? text).replace(/\b(on|at|this|the)\b/g, " ").replace(/\s+/g, " ").trim();
  const h = time?.h ?? MORNING;
  const m = time?.m ?? 0;
  const future = (d: Date, step: number) => (d.getTime() > now.getTime() ? d : plus(d, step));

  if (!rest) return time ? future(at(now, h, m), 1) : null;
  if (/^(today|tod)$/.test(rest)) {
    const d = at(now, time ? h : Math.min(23, now.getHours() + 3), m);
    return d > now ? d : null;
  }
  if (/^(tomorrow|tom|tmrw|tmr)$/.test(rest)) return at(plus(now, 1), h, m);
  if (rest === "weekend") return at(plus(now, (6 - now.getDay() + 7) % 7 || 7), time ? h : 9, m);
  if (/^next week$/.test(rest)) return at(plus(now, (1 - now.getDay() + 7) % 7 || 7), h, m);
  if (/^next month$/.test(rest)) return new Date(now.getFullYear(), now.getMonth() + 1, 1, h, m);

  const day = /^(next\s+)?([a-z]{2,9})$/.exec(rest);
  if (day) {
    const i = DAYS.findIndex((d) => d.startsWith(day[2]) && day[2].length >= 2);
    if (i >= 0 && !(day[2].length < 3 && ["t", "s"].includes(day[2][0]) && DAYS.filter((d) => d.startsWith(day[2])).length > 1)) {
      const d = at(plus(now, (i - now.getDay() + 7) % 7), h, m);
      return future(d, 7);
    }
  }
  const date = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})(?:\s+(\d{4}))?$/.exec(rest) ?? null;
  const usDate = /^([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s+(\d{4}))?$/.exec(rest);
  const [dd, mon, yy] = date ? [date[1], date[2], date[3]] : usDate ? [usDate[2], usDate[1], usDate[3]] : [];
  if (dd && mon) {
    const mi = MONTHS.findIndex((x) => x.startsWith(mon));
    if (mi >= 0 && Number(dd) <= 31) {
      const d = new Date(yy ? Number(yy) : now.getFullYear(), mi, Number(dd), h, m);
      const next = d > now || yy ? d : new Date(now.getFullYear() + 1, mi, Number(dd), h, m);
      // There is no 31 February.
      return next > now && next.getDate() === Number(dd) ? next : null;
    }
  }
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(rest);
  if (iso) {
    const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), h, m);
    return d > now && d.getDate() === Number(iso[3]) ? d : null;
  }
  return null;
}

export function presets(now = new Date()): { label: string; date: Date }[] {
  const out: { label: string; date: Date }[] = [];
  const hour = now.getHours();
  if (hour < 16) out.push({ label: "Later today", date: at(now, Math.max(hour + 3, 13)) });
  if (hour < 17) out.push({ label: "This evening", date: at(now, 18) });
  out.push({ label: "Tomorrow", date: at(plus(now, 1), MORNING) });
  if (now.getDay() >= 1 && now.getDay() <= 4) out.push({ label: "This weekend", date: at(plus(now, 6 - now.getDay()), 9) });
  out.push({ label: "Next week", date: at(plus(now, (1 - now.getDay() + 7) % 7 || 7), MORNING) });
  out.push({ label: "In two weeks", date: at(plus(now, 14), MORNING) });
  // Late in the month, the 1st is only days away. "Next month" should not mean tomorrow.
  const first = new Date(now.getFullYear(), now.getMonth() + 1, 1, MORNING);
  if (first.getTime() - out.at(-1)!.date.getTime() > 0) out.push({ label: "Next month", date: first });
  return out;
}

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const dateFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const yearFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const fullFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** The short form for the list. */
export function shortDate(t: number, now = new Date()): string {
  const d = new Date(t);
  if (d.toDateString() === now.toDateString()) return timeFmt.format(d);
  const days = (now.getTime() - t) / 86_400_000;
  if (days < 6 && days > -6) return dayFmt.format(d);
  return d.getFullYear() === now.getFullYear() || days < 180 ? dateFmt.format(d) : yearFmt.format(d);
}
export const fullDate = (t: number): string => fullFmt.format(new Date(t));
export const clockTime = (t: number): string => timeFmt.format(new Date(t));
