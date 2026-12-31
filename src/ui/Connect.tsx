import { useEffect, useState } from "react";
import { sha256 } from "../../shared/crypto.ts";
import type { AgentScope } from "../../shared/types.ts";
import { api } from "../lib/api.ts";
import { newSecret, session, wrapForAgent } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { Button, PasswordField } from "./bits.tsx";
import { Bird } from "./scene.tsx";
import { ProfilePicker, ScopePicker } from "./Settings.tsx";

const ALL: AgentScope[] = ["read", "organize", "draft", "send"];

/** An agent asked to be let in. The person decides what it may do, here, before anything is shared. */
export function Connect({ query, onDone }: { query: string; onDone: () => void }) {
  const q = new URLSearchParams(query);
  const demo = useStore(session, (s) => s.demo);
  const redirect = q.get("redirect_uri") ?? "";
  const asked = (q.get("scope") ?? "").split(/\s+/).filter((s): s is AgentScope => ALL.includes(s as AgentScope));
  const [client, setClient] = useState<{ name: string; verified?: string; returnsTo: string } | null>(null);
  // Sending is never ticked for someone. They choose it, or it stays off.
  const [scopes, setScopes] = useState<AgentScope[]>(["read", ...ALL.filter((s) => s !== "read" && s !== "send" && (!asked.length || asked.includes(s)))]);
  const [profiles, setProfiles] = useState<string[]>([]);
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<false | "yes" | "no">(false);
  useEffect(() => {
    if (!demo) api.agentClient(q.get("client_id") ?? "", redirect).then(setClient).catch((e: Error) => setError(e.message));
  }, []);
  const back = (params: Record<string, string>) => {
    const url = new URL(redirect);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    if (q.get("state")) url.searchParams.set("state", q.get("state")!);
    setSent(params.code ? "yes" : "no");
    // A "no" is only told to a web address: a stranger must not get to open one of the person's apps by being turned down.
    if (!params.code && !/^https?:$/.test(url.protocol)) return;
    // On the desktop the agent is waiting in a browser or another app, never in this window.
    if (window.koel) window.koel.openExternal(url.toString());
    else location.href = url.toString();
  };
  const approve = async () => {
    if (!pass) return setError("Type your master password.");
    setBusy(true);
    setError(null);
    try {
      const code = newSecret("mgc_");
      const { iss } = await api.approveAgent({ clientId: q.get("client_id"), redirectUri: redirect, challenge: q.get("code_challenge"), codeHash: await sha256(code), wrap: await wrapForAgent(pass, code), scopes, profiles, name: client!.name });
      back({ code, iss });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  if (sent) return <main className="lock-screen"><div className="lock-bird"><Bird horizon={false} cell={2} /></div><div className="stack lock-form"><h1>{sent === "yes" ? "All set" : "Nothing was allowed"}</h1><p className="lead">{sent === "yes" ? `Go back to ${client?.name ?? "your agent"}. You can change what it may do in Settings, under Agents.` : `${client?.name ?? "The agent"} cannot see any of your mail. You can close it.`}</p><Button size="l" onClick={onDone}>Open inbox</Button></div></main>;
  if (!client) {
    return (
      <main className="lock-screen"><div className="stack lock-form"><h1>{error ? "This request cannot continue" : "Checking who is asking"}</h1>{error && <><p className="lead">{error}</p><Button size="l" onClick={onDone}>Open inbox</Button></>}</div></main>
    );
  }
  return (
    <main className="lock-screen">
      <form noValidate className="stack lock-form wide" onSubmit={(e) => { e.preventDefault(); void approve(); }}>
        <h1>Let {client.name} use your mail?</h1>
        <p className="lead">{client.verified ? `This request comes from ${client.verified}.` : "This name was given by the agent itself."} You will return to {client.returnsTo}. Only continue if you started this.</p>
        <ScopePicker scopes={scopes} onChange={setScopes} />
        <ProfilePicker picked={profiles} onChange={setProfiles} />
        <PasswordField label="Master password" value={pass} onChange={(v) => { setPass(v); setError(null); }} autoComplete="current-password" autoFocus error={error} hint="Needed so the agent can open your encrypted accounts. The agent never sees it." />
        <div className="sheet-foot start"><Button kind="solid" size="l" type="submit" busy={busy}>Allow</Button><Button size="l" onClick={() => back({ error: "access_denied" })}>Do not allow</Button></div>
      </form>
    </main>
  );
}
