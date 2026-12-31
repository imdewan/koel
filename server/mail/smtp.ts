import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { Address, MailAccess, Outgoing } from "../../shared/types.ts";
import { MailError, toMailError } from "./errors.ts";
import { resolveTarget } from "./guard.ts";
import { appendMessage } from "./imap.ts";
import { accessTokenFor } from "./oauth-token.ts";

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+$/;

const toAddress = (a: Address) => {
  if (!EMAIL.test(a.email)) throw new MailError("refused", `${a.email || "An empty address"} is not an email address.`);
  return { name: a.name.replace(/[\r\n]/g, " "), address: a.email };
};

/** Ids come from other people's mail. */
const bracket = (id: string) => `<${id.replace(/[\s<>]/g, "")}>`;

/** Build the finished message once, so what is sent and what is filed in Sent are the same bytes. */
export async function compose(m: Outgoing, keepBcc = false): Promise<{ raw: Buffer; messageId: string; recipients: string[] }> {
  const domain = m.from.email.split("@")[1] || "magpie.local";
  const messageId = m.messageId ?? `${randomUUID()}@${domain}`;
  const composer = new MailComposer({
    from: toAddress(m.from),
    to: m.to.map(toAddress),
    cc: m.cc.map(toAddress),
    bcc: m.bcc.map(toAddress),
    subject: m.subject.replace(/[\r\n]+/g, " "),
    text: m.text,
    html: m.html || undefined,
    messageId: `<${messageId}>`,
    inReplyTo: m.inReplyTo ? bracket(m.inReplyTo) : undefined,
    references: m.references?.length ? m.references.map(bracket).join(" ") : undefined,
    attachments: m.attachments.map((a) => ({ filename: a.name, contentType: /^[\w.+-]+\/[\w.+-]+$/.test(a.type) ? a.type : undefined, content: Buffer.from(a.data, "base64") })),
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const node = composer.compile();
  node.keepBcc = keepBcc;
  const raw = await node.build();
  return { raw, messageId, recipients: [...m.to, ...m.cc, ...m.bcc].map((a) => a.email) };
}

async function transport(access: MailAccess) {
  const target = await resolveTarget(access.smtp);
  const auth =
    access.auth.type === "password"
      ? { user: access.auth.user, pass: access.auth.pass }
      : { type: "OAuth2" as const, user: access.auth.user, accessToken: await accessTokenFor(access.auth) };
  return nodemailer.createTransport({
    host: target.host,
    port: target.port,
    secure: access.smtp.security === "tls",
    requireTLS: access.smtp.security === "starttls",
    auth,
    connectionTimeout: 12_000,
    greetingTimeout: 10_000,
    socketTimeout: 60_000,
    tls: { rejectUnauthorized: !target.local, minVersion: "TLSv1.2", ...(target.servername ? { servername: target.servername } : {}) },
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

export async function verifySmtp(access: MailAccess): Promise<void> {
  const t = await transport(access);
  try {
    await t.verify();
  } catch (err) {
    throw toMailError(err, access.smtp.host);
  } finally {
    t.close();
  }
}

const UNSURE = "The connection dropped just as this was being handed over, so it may or may not have gone out. Look in Sent before you send it again.";

/** `accepted` runs as soon as the mail server has taken the message, before the slower work of filing a copy. */
export async function sendMail(access: MailAccess, m: Outgoing, fileSent: boolean, accepted?: () => Promise<void>): Promise<{ messageId: string; filed: boolean }> {
  const { raw, messageId, recipients } = await compose(m);
  if (!recipients.length) throw new MailError("refused", "Add at least one person to send this to.");
  const t = await transport(access);
  let handedOver = false;
  const body = Readable.from([raw]);
  body.once("end", () => (handedOver = true));
  try {
    await t.sendMail({ envelope: { from: m.from.email, to: recipients }, raw: body });
  } catch (err) {
    // The whole message was on its way and no answer came. Only a server that answers "no" makes a failure certain.
    if (handedOver && !(err as { response?: string }).response) throw new MailError("unsure", UNSURE);
    throw toMailError(err, access.smtp.host);
  } finally {
    t.close();
  }
  await accepted?.().catch(() => {});
  if (!fileSent) return { messageId, filed: false };
  // The message is already on its way. A problem filing the copy must not look like a failed send.
  try {
    await appendMessage(access, "sent", m.bcc.length ? (await compose({ ...m, messageId }, true)).raw : raw, ["\\Seen"]);
    return { messageId, filed: true };
  } catch {
    return { messageId, filed: false };
  }
}

export async function saveDraft(access: MailAccess, m: Outgoing): Promise<{ path: string; uid?: number; messageId: string }> {
  const { raw, messageId } = await compose(m, true);
  return { ...(await appendMessage(access, "drafts", raw, ["\\Draft", "\\Seen"])), messageId };
}
