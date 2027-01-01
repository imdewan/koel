export type MailErrorCode = "auth" | "connect" | "blocked" | "timeout" | "missing" | "refused" | "server" | "unsure" | "closed";

export class MailError extends Error {
  code: MailErrorCode;
  /** The mail server's own words, where they help to find out why. */
  said?: string;
  /** A hiccup on the way there. The next try may well get through. */
  passing = false;
  constructor(code: MailErrorCode, message: string, said?: string) {
    super(message);
    this.code = code;
    if (said) this.said = said;
  }
}

type Raw = {
  code?: string;
  message?: string;
  authenticationFailed?: boolean;
  tlsFailed?: boolean;
  responseText?: string;
  serverResponseCode?: string;
  responseCode?: number;
  response?: string;
};

/** What the server answered, without the numbers and codes around it. */
const words = (e: Raw): string => String(e.responseText || e.response || "").replace(/^\S+ (NO|BAD) /i, "").replace(/\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim().slice(0, 160);

export const passing = (e: MailError): MailError => Object.assign(e, { passing: true });

/** Turn a library or socket error into something a person can act on. */
export function toMailError(err: unknown, host = "the mail server"): MailError {
  if (err instanceof MailError) return err;
  const e = err as Raw;
  const text = [e.responseText, e.response, e.message].filter(Boolean).join(" ");
  // Microsoft's ways of saying that the sign-in is fine and the door stays shut all the same.
  if (/SmtpClientAuthentication is disabled/i.test(text)) return new MailError("closed", "Microsoft does not let other apps send from this mailbox.", words(e));
  if (/authenticated but not connected/i.test(text)) return new MailError("closed", `${host} knows this sign-in, but did not open the mailbox.`, words(e));
  if (e.authenticationFailed || e.code === "EAUTH" || /auth(entication|enticate)? ?failed|invalid credentials|LOGIN failed/i.test(text)) {
    return new MailError("auth", `${host} did not accept that sign-in.`, words(e));
  }
  if (e.tlsFailed) return new MailError("connect", `${host} did not offer an encrypted connection.`);
  if (e.code === "EAI_AGAIN") return passing(new MailError("connect", `Could not look up ${host}.`));
  if (e.code === "ENOTFOUND" || e.code === "EDNS") return new MailError("connect", `Could not find ${host}. Check the server name.`);
  if (/^(ENETUNREACH|EHOSTUNREACH|ENETDOWN|EHOSTDOWN|EADDRNOTAVAIL)$/.test(e.code ?? "")) return passing(new MailError("connect", `Could not reach ${host}.`));
  if (e.code === "ECONNREFUSED") return new MailError("connect", `${host} refused the connection. Check the port.`);
  if (/timeout|ETIMEDOUT|CONNECT_TIMEOUT/i.test(`${e.code} ${text}`)) return new MailError("timeout", `${host} took too long to answer.`);
  if (/certificate|self[- ]signed|SSL|TLS|wrong version/i.test(`${e.code} ${text}`)) return new MailError("connect", `Could not make a secure connection to ${host}.`);
  if (/NoConnection|ECONNRESET|EPIPE|Unexpected close|Connection not available/i.test(`${e.code} ${text}`)) return passing(new MailError("connect", `The connection to ${host} dropped.`));
  const detail = (e.responseText ?? e.response ?? e.message ?? "").toString().slice(0, 200);
  return new MailError("server", detail || `${host} returned an error.`);
}
