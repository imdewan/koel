import type { RowStyle } from "../../shared/types.ts";

/** What stands before the subject in a list: the sender's logo, the account or profile a mail came to, and where that goes. */
export const ROW_STYLES: { id: RowStyle; name: string; logo: boolean; home: "front" | "end" | null }[] = [
  { id: "logo-home", name: "Logo", logo: true, home: "end" },
  { id: "logo", name: "Logo only", logo: true, home: null },
  { id: "home-name", name: "Account first", logo: false, home: "front" },
  { id: "home-logo", name: "Account, then logo", logo: true, home: "front" },
  { id: "name-home", name: "Name", logo: false, home: "end" },
  { id: "name", name: "Name only", logo: false, home: null },
];
export const rowStyle = (id: RowStyle | undefined) => ROW_STYLES.find((r) => r.id === id) ?? ROW_STYLES[0];
