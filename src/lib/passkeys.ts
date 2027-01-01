import { b64, derivePasskey, random, unb64 } from "../../shared/crypto.ts";

/**
 * Passkeys in the browser. Besides signing somebody in, a passkey works out a secret that is always the same for this
 * site ("prf"). That secret opens the passkey's own copy of the vault key. It is used here and never sent anywhere.
 */

type Bytes = Uint8Array<ArrayBuffer>;
/** The same for everyone: what comes out differs for every passkey. */
const ASKED = new TextEncoder().encode("koel.email vault key, version one") as Bytes;
type Prf = { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } };
const prf = { prf: { eval: { first: ASKED } } } as AuthenticationExtensionsClientInputs;

/** Passkeys belong to a web address, so the desktop app and a bare IP address have none. */
export const canPasskey = (): boolean => !window.koel && window.isSecureContext && "PublicKeyCredential" in window && !/^[\d.]+$|:/.test(location.hostname);

const CANNOT = "This passkey can sign you in somewhere, but it cannot unlock your mail here. Try another kind, such as your phone, or a newer browser.";
/** The browser's own errors are written for developers. */
function plain(err: unknown): Error {
  const name = (err as Error)?.name;
  if (name === "NotAllowedError" || name === "AbortError") return new Error("Nothing happened: the passkey window was closed, or it took too long.");
  if (name === "InvalidStateError") return new Error("You already have a passkey there. Use another device or another password app.");
  if (name === "SecurityError") return new Error("Passkeys do not work at this web address.");
  return err as Error;
}

type Listed = { id: string; transports?: string[] };
export type AskOptions = { challenge: string; rpId?: string; timeout?: number; allowCredentials?: Listed[] };
export type AddOptions = {
  challenge: string; rp: { id?: string; name: string }; user: { id: string; name: string; displayName: string }; pubKeyCredParams: PublicKeyCredentialParameters[]; timeout?: number;
  excludeCredentials?: Listed[]; authenticatorSelection?: AuthenticatorSelectionCriteria;
};
const listed = (xs: Listed[] = []): PublicKeyCredentialDescriptor[] => xs.map((x) => ({ type: "public-key", id: unb64(x.id), transports: x.transports as AuthenticatorTransport[] | undefined }));

/** What goes to the server. The secret is left out on purpose. */
const answer = (c: PublicKeyCredential, response: Record<string, unknown>) => ({ id: c.id, rawId: c.id, type: c.type, authenticatorAttachment: c.authenticatorAttachment ?? undefined, clientExtensionResults: {}, response });

export type Answered = { id: string; answer: object; /** Opens this passkey's copy of the vault key. */ kek: CryptoKey };

export async function askPasskey(o: AskOptions): Promise<Answered> {
  const c = (await navigator.credentials.get({
    publicKey: { challenge: unb64(o.challenge), rpId: o.rpId, timeout: o.timeout, allowCredentials: listed(o.allowCredentials), userVerification: "required", extensions: prf },
  }).catch((err) => Promise.reject(plain(err)))) as PublicKeyCredential | null;
  if (!c) throw new Error("No passkey was used.");
  const secret = (c.getClientExtensionResults() as Prf).prf?.results?.first;
  if (!secret) throw new Error(CANNOT);
  const r = c.response as AuthenticatorAssertionResponse;
  return {
    id: c.id, kek: await derivePasskey(new Uint8Array(secret)),
    answer: answer(c, { clientDataJSON: b64(r.clientDataJSON), authenticatorData: b64(r.authenticatorData), signature: b64(r.signature), userHandle: r.userHandle ? b64(r.userHandle) : undefined }),
  };
}

/** Without a connection nobody asks a question, and only the secret matters. */
export const askLocally = (ids: string[]): Promise<Answered> => askPasskey({ challenge: b64(random(32)), allowCredentials: ids.map((id) => ({ id })) });

export async function makePasskey(o: AddOptions): Promise<Answered> {
  // Some browsers can say beforehand that it will not work. Better no passkey than one that is no use.
  const can = await (PublicKeyCredential as unknown as { getClientCapabilities?: () => Promise<Record<string, boolean>> }).getClientCapabilities?.().catch(() => null);
  if (can?.["extension:prf"] === false) throw new Error("This browser cannot unlock your mail with a passkey yet. Try a newer one, or your phone.");
  const c = (await navigator.credentials.create({
    publicKey: {
      challenge: unb64(o.challenge), rp: o.rp, user: { ...o.user, id: unb64(o.user.id) }, pubKeyCredParams: o.pubKeyCredParams, timeout: o.timeout, attestation: "none",
      excludeCredentials: listed(o.excludeCredentials), authenticatorSelection: o.authenticatorSelection, extensions: prf,
    },
  }).catch((err) => Promise.reject(plain(err)))) as PublicKeyCredential | null;
  if (!c) throw new Error("No passkey was made.");
  const r = c.response as AuthenticatorAttestationResponse;
  const out = (c.getClientExtensionResults() as Prf).prf;
  const drop = () => dropPasskey(c.id, o.rp.id);
  let kek: CryptoKey;
  if (out?.results?.first) kek = await derivePasskey(new Uint8Array(out.results.first));
  else if (out?.enabled === false || !out) { drop(); throw new Error(CANNOT); }
  // Many can only do it when they are used, not yet when they are made. Then the browser asks a second time.
  else kek = (await askPasskey({ challenge: b64(random(32)), rpId: o.rp.id, allowCredentials: [{ id: c.id, transports: r.getTransports?.() }] }).catch((err) => { drop(); throw err; })).kek;
  return { id: c.id, kek, answer: answer(c, { clientDataJSON: b64(r.clientDataJSON), attestationObject: b64(r.attestationObject), transports: r.getTransports?.() ?? [] }) };
}

/** Tell the password app that a passkey is no longer good for anything, where the browser can pass that on. */
export function dropPasskey(credentialId: string, rpId = location.hostname): void {
  const say = (PublicKeyCredential as unknown as { signalUnknownCredential?: (o: object) => Promise<void> }).signalUnknownCredential;
  void say?.call(PublicKeyCredential, { rpId, credentialId })?.catch(() => {});
}
