import { LOOK_COLORS, type Tag } from "../../shared/types.ts";
import { setTag } from "../lib/automate.ts";
import { tagsOf } from "../lib/noted.ts";
import type { Thread } from "../lib/mailbox.ts";
import { session } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { go, ui } from "../lib/ui.ts";
import { cx, Tool } from "./bits.tsx";

const paint = (t: Pick<Tag, "color">) => ({ "--c": t.color ? LOOK_COLORS[t.color] : "var(--soft)" }) as React.CSSProperties;

export const Dot = ({ tag, on = false }: { tag: Pick<Tag, "color">; on?: boolean }) => <i className={cx("dot", on && "on")} style={paint(tag)} aria-hidden="true" />;

/** In a list: two at most, so the subject keeps its room. */
export function TagChips({ t }: { t: Thread }) {
  // Tags can change while the conversation itself stays the same.
  useStore(session, (s) => s.vault.noted);
  useStore(session, (s) => s.vault.tags);
  const tags = tagsOf(t);
  if (!tags.length) return null;
  return (
    <span className="chips" aria-label={`Tagged ${tags.map((x) => x.name).join(", ")}`}>
      {tags.slice(0, 2).map((x) => <span key={x.id} className="label"><Dot tag={x} /><span>{x.name}</span></span>)}
      {tags.length > 2 && <span className="label">+{tags.length - 2}</span>}
    </span>
  );
}

/** Under a subject: every tag, each one removable. */
export function TagLine({ t, children }: { t: Thread; children?: React.ReactNode }) {
  useStore(session, (s) => s.vault.noted);
  const some = useStore(session, (s) => s.vault.tags).length > 0;
  const tags = tagsOf(t);
  if (!some) return children ? <div className="tag-line">{children}</div> : null;
  return (
    <div className="tag-line">
      {children}
      {tags.map((x) => (
        <span key={x.id} className="label big">
          <button type="button" onClick={() => go({ kind: "tag", id: x.id })}><Dot tag={x} />{x.name}</button>
          <Tool icon="close" label={`Remove ${x.name}`} onClick={() => setTag([t.id], x.id, false)} />
        </span>
      ))}
      <button type="button" className="link" onClick={() => ui.set({ overlay: { kind: "tag", threads: [t.id] } })}>{tags.length ? "Change" : "Add a tag"}</button>
    </div>
  );
}
