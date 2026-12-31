import { useEffect, useRef, useState } from "react";
import { type Account, LOOK_COLORS, LOOK_ICONS, type LookColor, type LookIcon, type Profile } from "../../shared/types.ts";
import type { Picture } from "../lib/api.ts";
import { glyphTile, photoReady, photoTile } from "../lib/dither.ts";
import { usePicture } from "../lib/pictures.ts";
import { session } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { isDark } from "../lib/theme.ts";
import { Choice, Tile } from "./bits.tsx";
import { Icon, pathOf } from "./icons.tsx";

export type Look = Pick<Profile, "name" | "seed" | "look" | "icon" | "color" | "photo">;
export const newSeed = (): number => Math.floor(Math.random() * 9999);

/** The whole first character, so a name can start with an emoji too. */
const first = (name: string): string => {
  const s = name.trim();
  return (typeof Intl.Segmenter === "function" ? [...new Intl.Segmenter().segment(s)][0]?.segment : [...s][0])?.toUpperCase() ?? "";
};

/** The icon that a name asks for. */
const GUESS: [RegExp, LookIcon][] = [[/school|uni|college|study|class/i, "school"], [/home|personal|private|family/i, "home"], [/code|dev|open.?source/i, "code"], [/shop|store/i, "shop"], [/bank|money|finance|bills/i, "money"], [/travel|trip/i, "travel"], [/work|job|office|business/i, "work"]];
const iconOf = (of: Look): LookIcon => of.icon ?? GUESS.find(([re]) => re.test(of.name))?.[1] ?? "star";

/** Draw again when the theme changes, and once the font for the letters is there. */
function useRedraw(): void {
  const [, redraw] = useState(0);
  useEffect(() => {
    const fn = () => redraw((n) => n + 1);
    window.addEventListener("koel:theme", fn);
    if (!document.fonts.check("650 20px Geist")) void document.fonts.load("650 20px Geist").then(fn, () => {});
    return () => window.removeEventListener("koel:theme", fn);
  }, []);
}

function PhotoTile({ pic, size, color, instead }: { pic: Picture; size: number; color?: string; instead: React.ReactNode }) {
  useRedraw();
  const dark = isDark();
  const [, drawn] = useState(0);
  const src = photoReady(pic.src, size, dark, color);
  useEffect(() => {
    if (!src) void photoTile(pic.src, size, dark, color, !!pic.logo && !pic.mark).then(() => drawn((n) => n + 1), () => {});
  }, [src, pic, size, dark, color]);
  return src ? <img className="tile" src={src} width={size} height={size} alt="" draggable={false} /> : instead;
}

/** A profile's picture: a pattern, a letter, an icon, or the photo of one of its accounts. All of them in dots. */
export function ProfileFace({ of, size = 20 }: { of: Look | undefined; size?: number }) {
  useRedraw();
  const wanted = of?.look === "photo" ? of.photo : undefined;
  const email = useStore(session, (s) => (wanted && s.vault.accounts.find((a) => a.id === wanted)?.email) || "");
  const pic = usePicture(email);
  const seed = of?.seed ?? 1;
  const color = of?.color && LOOK_COLORS[of.color];
  const pattern = <Tile seed={seed} size={size} color={color} />;
  if (wanted && pic) return <PhotoTile pic={pic} size={size} color={color} instead={pattern} />;
  if (of?.look !== "letter" && of?.look !== "icon") return pattern;
  // On the smallest ones there is only room for the color.
  const glyph = size < 12 ? { letter: "" } : of.look === "letter" ? { letter: first(of.name) } : { path: pathOf(iconOf(of)) };
  return <img className="tile" src={glyphTile(glyph, seed, size, isDark(), color)} width={size} height={size} alt="" draggable={false} />;
}

/** The big one while editing. Pressing a pattern draws another one. */
export function ProfileButton({ value, size, onSeed }: { value: Look; size: number; onSeed: (seed: number) => void }) {
  if ((value.look ?? "pixels") !== "pixels") return <span className="reroll still"><ProfileFace of={value} size={size} /></span>;
  return <button type="button" className="reroll" aria-label="Another pattern" title="Another pattern" onClick={() => onSeed(newSeed())}><ProfileFace key={value.seed} of={value} size={size} /></button>;
}

function PhotoOf({ account, color, on, onPick, onFound }: { account: Account; color?: string; on: boolean; onPick: () => void; onFound: () => void }) {
  const pic = usePicture(account.email);
  useEffect(() => { if (pic) onFound(); }, [!!pic]);
  if (!pic) return null;
  return <button type="button" role="radio" aria-checked={on} aria-label={`The photo of ${account.email}`} title={account.email} onClick={onPick}><PhotoTile pic={pic} size={36} color={color} instead={<Tile seed={1} size={36} />} /></button>;
}

/** Pattern, letter, icon or photo, and a color for the dots. */
export function LookPicker({ value, onChange, accounts = [], photos = false }: { value: Look; onChange: (change: Partial<Look>) => void; accounts?: Account[]; photos?: boolean }) {
  const look = value.look ?? "pixels";
  // The first photo there is gets put on right away.
  const settled = useRef(!!value.photo);
  const pick = (photo: string) => { settled.current = true; onChange({ photo }); };
  return (
    <div className="look">
      <Choice
        label="Picture" value={look} onChange={(next) => onChange({ look: next })}
        options={[{ id: "pixels", name: "Pattern" }, { id: "letter", name: "Letter" }, { id: "icon", name: "Icon" }, ...(photos ? [{ id: "photo" as const, name: "Photo" }] : [])]}
      />
      {look === "icon" && (
        <div className="look-icons" role="radiogroup" aria-label="Icon">
          {LOOK_ICONS.map((name) => <button key={name} type="button" role="radio" aria-checked={iconOf(value) === name} aria-label={name} title={name[0].toUpperCase() + name.slice(1)} onClick={() => onChange({ icon: name })}><Icon name={name} size={18} /></button>)}
        </div>
      )}
      {look === "photo" && (
        <div className="look-photos" role="radiogroup" aria-label="Photo">
          {accounts.map((a) => <PhotoOf key={a.id} account={a} color={value.color && LOOK_COLORS[value.color]} on={value.photo === a.id} onPick={() => pick(a.id)} onFound={() => settled.current || pick(a.id)} />)}
          <p>None of your accounts has a photo yet. Connect one with Google or Microsoft, and its photo shows up here.</p>
        </div>
      )}
      <div className="look-colors" role="radiogroup" aria-label="Color">
        {([undefined, ...Object.keys(LOOK_COLORS)] as (LookColor | undefined)[]).map((c) => (
          <button key={c ?? "none"} type="button" role="radio" aria-checked={value.color === c} aria-label={c ?? "black and white"} title={c ? c[0].toUpperCase() + c.slice(1) : "Black and white"} onClick={() => onChange({ color: c })}>
            <i style={{ background: c && LOOK_COLORS[c] }} />
          </button>
        ))}
      </div>
    </div>
  );
}
