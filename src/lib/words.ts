import { escapeHtml } from "../../shared/markdown.ts";

/** Plain text as the editor keeps it, one block for each line. */
export const asHtml = (text: string): string => text.trim().split("\n").map((l) => `<div>${escapeHtml(l) || "<br>"}</div>`).join("");
