import type { Me } from "./api.ts";
import { createStore } from "./store.ts";

/** Where someone is in the welcome setup. `active` keeps it open after the login itself exists. */
export type Step = "welcome" | "sign-in" | "recover" | "login" | "recovery" | "profiles" | "accounts" | "practice" | "done";
type Setup = {
  active: boolean;
  step: Step;
  recoveryKey: string;
  /** Someone Google vouched for, who still has to choose or type a master password. */
  google: Me | null;
  /** Set while someone who lost both keys replaces their login: the address they typed so far. */
  over: string | null;
  /** Why the last try at signing in did not work, shown on the next screen. */
  notice: string;
};
export const setup = createStore<Setup>({ active: false, step: "welcome", recoveryKey: "", google: null, over: null, notice: "" });

/** Kept so a reload or a closed tab carries on at the same step. Never holds the key itself. */
const KEY = "koel:setup";
const RESUMES: Step[] = ["recovery", "profiles", "accounts", "practice", "done"];

export const to = (step: Step): void => {
  if (RESUMES.includes(step)) localStorage.setItem(KEY, step);
  setup.set({ step, active: true, notice: "" });
};
export const finishSetup = (): void => {
  localStorage.removeItem(KEY);
  setup.set({ active: false, step: "welcome", recoveryKey: "", google: null, over: null, notice: "" });
};
export const resumeSetup = (): void => {
  const step = localStorage.getItem(KEY) as Step | null;
  if (step && RESUMES.includes(step) && !setup.get().active) setup.set({ step, active: true });
};
