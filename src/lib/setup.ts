import { createStore } from "./store.ts";

/** Where someone is in the welcome setup. `active` keeps it open after the login itself exists. */
export type Step = "welcome" | "sign-in" | "recover" | "login" | "recovery" | "profiles" | "accounts" | "practice" | "done";
export const setup = createStore<{ active: boolean; step: Step; recoveryKey: string }>({ active: false, step: "welcome", recoveryKey: "" });

/** Kept so a reload or a closed tab carries on at the same step. Never holds the key itself. */
const KEY = "magpie:setup";
const RESUMES: Step[] = ["recovery", "profiles", "accounts", "practice", "done"];

export const to = (step: Step): void => {
  if (RESUMES.includes(step)) localStorage.setItem(KEY, step);
  setup.set({ step, active: true });
};
export const finishSetup = (): void => {
  localStorage.removeItem(KEY);
  setup.set({ active: false, step: "welcome", recoveryKey: "" });
};
export const resumeSetup = (): void => {
  const step = localStorage.getItem(KEY) as Step | null;
  if (step && RESUMES.includes(step) && !setup.get().active) setup.set({ step, active: true });
};
