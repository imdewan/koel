export type MailErrorCode = "auth" | "connect" | "blocked" | "timeout" | "missing" | "refused" | "server" | "unsure";

export class MailError extends Error {
  code: MailErrorCode;
  constructor(code: MailErrorCode, message: string) {
    super(message);
    this.code = code;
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

/** Turn a library or socket error into something a person can act on. */
export function toMailError(err: unknown, host = "the mail server"): MailError {
  if (err instanceof MailError) return err;
  const e = err as Raw;
  const text = [e.responseText, e.response, e.message].filter(Boolean).join(" ");
  if (e.authenticationFailed || e.code === "EAUTH" || /auth(entication|enticate)? ?failed|invalid credentials|LOGIN failed|authenticated but not connected/i.test(text)) {
    return new MailError("auth", `${host} did not accept that sign-in.`);
  }
  if (e.tlsFailed) return new MailError("connect", `${host} did not offer an encrypted connection.`);
  if (e.code === "ENOTFOUND" || e.code === "EAI_AGAIN" || e.code === "EDNS") return new MailError("connect", `Could not find ${host}. Check the server name.`);
  if (/^(ENETUNREACH|EHOSTUNREACH|ENETDOWN|EHOSTDOWN|EADDRNOTAVAIL)$/.test(e.code ?? "")) return new MailError("connect", `Could not reach ${host}. Check your connection.`);
  if (e.code === "ECONNREFUSED") return new MailError("connect", `${host} refused the connection. Check the port.`);
  if (/timeout|ETIMEDOUT|CONNECT_TIMEOUT/i.test(`${e.code} ${text}`)) return new MailError("timeout", `${host} took too long to answer.`);
  if (/certificate|self[- ]signed|SSL|TLS|wrong version/i.test(`${e.code} ${text}`)) return new MailError("connect", `Could not make a secure connection to ${host}.`);
  if (/NoConnection|ECONNRESET|EPIPE|Unexpected close|Connection not available/i.test(`${e.code} ${text}`)) return new MailError("connect", `The connection to ${host} dropped.`);
  const detail = (e.responseText ?? e.response ?? e.message ?? "").toString().slice(0, 200);
  return new MailError("server", detail || `${host} returned an error.`);
}
