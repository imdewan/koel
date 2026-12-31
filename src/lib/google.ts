import { api, type Me } from "./api.ts";
import { session } from "./session.ts";
import { setup, to } from "./setup.ts";
import { toast, ui } from "./ui.ts";

/** Signing in to Koel with a Google account. Google says who someone is. Only the master password opens the vault. */

/** Leaves this page for Google's, and comes back to `/app?signin=…`. */
export async function goToGoogle(join = false): Promise<void> {
  location.assign((await api.google(join)).url);
}

const WHY: Record<string, string> = {
  account_not_linked: "There is already a Koel login for that address. Sign in with its master password. You can turn on Google in Settings, under Security.",
  account_already_linked_to_different_user: "That Google account belongs to another Koel login.",
  access_denied: "You left Google before finishing.",
};
const why = (code: string): string => WHY[code] ?? "Google did not finish signing you in. Try again.";

/** Called once on startup. Returns true when the welcome screens have something to carry on with. */
export async function backFromGoogle(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const from = q.get("signin");
  if (!from) return;
  const error = q.get("error");
  if (from === "joined") {
    history.replaceState(null, "", location.pathname);
    if (session.get().status !== "open") return;
    ui.set({ settings: "security" });
    return void toast(error ? why(error) : "You can now sign in with Google");
  }
  // Kept in the address until the vault is open, so a reload in between does not start over.
  if (session.get().status !== "new") return clearGoogle();
  if (error) {
    clearGoogle();
    setup.set({ step: "sign-in", active: false, notice: why(error) });
    return;
  }
  const me = await api.me().catch(() => null);
  if (!me) {
    clearGoogle();
    return setup.set({ step: "sign-in", active: false, notice: why("") });
  }
  arrive(me);
}

const arrive = (me: Me): void => setup.set({ google: me, step: me.login ? "sign-in" : "login", active: false, notice: "" });

export const clearGoogle = (): void => history.replaceState(null, "", location.pathname + location.hash);

/** Not this Google account after all. */
export async function forgetGoogle(): Promise<void> {
  clearGoogle();
  setup.set({ google: null });
  to("welcome");
  setup.set({ active: false });
  await api.logout().catch(() => {});
}
