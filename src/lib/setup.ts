import { createStore } from "./store.ts";

/** Where someone is in the welcome setup. `active` keeps it open after the login itself exists. */
export type Step = "welcome" | "sign-in" | "recover" | "login" | "recovery" | "profiles" | "accounts" | "practice" | "done";
export const setup = createStore<{ active: boolean; step: Step; recoveryKey: string }>({ active: false, step: "welcome", recoveryKey: "" });
export const to = (step: Step): void => setup.set({ step, active: true });
export const finishSetup = (): void => setup.set({ active: false, step: "welcome", recoveryKey: "" });
