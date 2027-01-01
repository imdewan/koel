import { type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { caps, command, runCommand, titleOf } from "../lib/commands.ts";
import { hashSeed, tile } from "../lib/dither.ts";
import { proofOf, usePicture } from "../lib/pictures.ts";
import { isDark } from "../lib/theme.ts";
import { Icon, type IconName } from "./icons.tsx";

export const cx = (...names: (string | false | null | undefined)[]): string => names.filter(Boolean).join(" ");

export function Keys({ keys }: { keys: string }) {
  return (
    <span className="keys" aria-hidden="true">
      {caps(keys).map((k, i) => <kbd key={i}>{k}</kbd>)}
    </span>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "solid" | "line" | "quiet"; icon?: IconName; busy?: boolean; keys?: string; size?: "s" | "m" | "l" };
export function Button({ kind = "line", icon, busy, keys, size = "m", children, className, disabled, ...rest }: ButtonProps) {
  return (
    <button type="button" {...rest} disabled={disabled || busy} className={cx("btn", kind, size, busy && "busy", className)}>
      {icon && <Icon name={icon} />}
      {children && <span className="btn-text">{children}</span>}
      {busy && <Dots />}
      {keys && <Keys keys={keys} />}
    </button>
  );
}

/** An icon that runs a command, with its name and key shown on hover. */
export function Tool({ id, icon, label, onClick, active, tip = "below", disabled }: { id?: string; icon: IconName; label?: string; onClick?: () => void; active?: boolean; tip?: "below" | "above"; disabled?: boolean }) {
  const c = id ? command(id) : undefined;
  const name = label ?? (c ? titleOf(c) : "");
  return (
    <button type="button" className={cx("tool", active && "on", tip)} aria-label={name} aria-pressed={active} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onClick ?? (() => id && runCommand(id))}>
      <Icon name={icon} fill={active && icon === "star"} />
      <span className="tip" aria-hidden="true">
        {name}
        {c?.keys && <Keys keys={c.keys[0]} />}
      </span>
    </button>
  );
}

export const Dots = () => (
  <span className="dots" aria-hidden="true">
    <i /><i /><i />
  </span>
);

export function Tile({ seed, size = 20, label, color }: { seed: number; size?: number; label?: string; color?: string }) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const fn = () => redraw((n) => n + 1);
    window.addEventListener("koel:theme", fn);
    return () => window.removeEventListener("koel:theme", fn);
  }, []);
  return <img className="tile" src={tile(seed, Math.max(10, Math.round(size / 1.5)), isDark(), color)} width={size} height={size} alt={label ?? ""} draggable={false} />;
}

/** A person or a company: their picture when there is one, and their own pattern until then. */
export function Face({ email, size = 20, look = true, auth }: { email: string; size?: number; look?: boolean; auth?: "pass" | "fail" }) {
  const found = usePicture(email, look && auth !== "fail");
  // Mail that only pretends to be from someone does not get to wear their face.
  const pic = auth === "fail" ? null : found;
  const [bad, setBad] = useState(false);
  // Site icons are often tiny. They sit at their own size on the tile rather than being blown up.
  const [pad, setPad] = useState(0);
  return (
    <i className="face-pic" style={{ width: size, height: size }}>
      <Tile seed={hashSeed(email.toLowerCase())} size={size} />
      {pic && !bad && <img key={pic.src.length} className={pic.mark ? "certified" : pic.logo ? "logo" : undefined} src={pic.src} alt="" draggable={false} style={pic.logo && !pic.mark ? { padding: Math.max(size * 0.14, pad) } : undefined} onLoad={(e) => pic.logo && !pic.mark && setPad((size - e.currentTarget.naturalWidth) / 2)} onError={() => setBad(true)} />}
    </i>
  );
}

/** One account, or the first few of several on one small tile. */
export function Faces({ of }: { of: string[] }) {
  return of.length === 1 ? <Face email={of[0]} size={16} /> : <span className="all-face small">{of.slice(0, 4).map((e) => <Face key={e} email={e} size={7} look={false} />)}</span>;
}

/** The check mark next to a sender who has proven who they are. It says why when pointed at or pressed. */
export function Verified({ email, auth, size = 15 }: { email: string; auth?: "pass" | "fail"; size?: number }) {
  const proof = proofOf(email, auth, usePicture(email));
  if (!proof) return null;
  return (
    <button type="button" className={cx("verified", proof.gold && "gold")} aria-label={`${proof.strong}. ${proof.text}`} onClick={(e) => e.stopPropagation()}>
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true"><path className="seal" d="M8 .6l1.9 1.3 2.3-.1.6 2.2 1.9 1.3-.8 2.2.8 2.1-1.9 1.4-.6 2.2-2.3-.1L8 14.4l-1.9-1.3-2.3.1-.6-2.2-1.9-1.4.8-2.1-.8-2.2 1.9-1.3.6-2.2 2.3.1z" /><path className="tick" d="M5.2 7.7l2 2 3.7-4" /></svg>
      <span className="proof" role="tooltip"><b>{proof.strong}</b>{proof.text}</span>
    </button>
  );
}

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange"> & { label: string; aside?: ReactNode; hint?: ReactNode; error?: string | null; onChange: (v: string) => void; after?: ReactNode };
export function Field({ label, aside, hint, error, onChange, after, className, ...rest }: FieldProps) {
  const id = useId();
  return (
    <div className={cx("field", error && "wrong", className)}>
      {aside ? <div className="field-top"><label htmlFor={id}>{label}</label>{aside}</div> : <label htmlFor={id}>{label}</label>}
      <div className="field-box">
        <input id={id} {...rest} aria-invalid={!!error} aria-describedby={error || hint ? `${id}-note` : undefined} onChange={(e) => onChange(e.target.value)} />
        {after}
      </div>
      {(error || hint) && <p id={`${id}-note`} className={error ? "note error" : "note"} role={error ? "alert" : undefined}>{error || hint}</p>}
    </div>
  );
}

export function PasswordField(props: Omit<FieldProps, "type" | "after">) {
  const [shown, setShown] = useState(false);
  return (
    <Field
      {...props}
      type={shown ? "text" : "password"}
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      after={
        <button type="button" className="tool" aria-label={shown ? "Hide password" : "Show password"} aria-pressed={shown} onClick={() => setShown(!shown)}>
          <Icon name="eye" />
        </button>
      }
    />
  );
}

export function Toggle({ on, onChange, label, note }: { on: boolean; onChange: (on: boolean) => void; label: string; note?: ReactNode }) {
  return (
    <label className="row-setting">
      <span>
        <b>{label}</b>
        {note && <small>{note}</small>}
      </span>
      <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <i className="switch" aria-hidden="true" />
    </label>
  );
}

/** A few choices side by side, with a marker that glides between them. */
export function Choice<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; name: string; icon?: IconName }[]; onChange: (v: T) => void; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [mark, setMark] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current?.querySelector<HTMLElement>("[aria-checked=true]");
    if (el) setMark({ x: el.offsetLeft, w: el.offsetWidth });
  }, [value, options.length]);
  return (
    <div className="choice" role="radiogroup" aria-label={label} ref={box}>
      {mark && <i className="choice-mark" style={{ transform: `translateX(${mark.x}px)`, width: mark.w }} />}
      {options.map((o, i) => (
        <button
          key={o.id} type="button" role="radio" aria-checked={o.id === value} tabIndex={o.id === value ? 0 : -1} onClick={() => onChange(o.id)}
          onKeyDown={(e) => {
            const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            e.stopPropagation();
            const next = (i + step + options.length) % options.length;
            onChange(options[next].id);
            (e.currentTarget.parentElement?.querySelectorAll("button")[next] as HTMLElement).focus();
          }}
        >
          {o.icon && <Icon name={o.icon} />}
          {o.name}
        </button>
      ))}
    </div>
  );
}

/** A sheet over the app. Keeps focus inside, and gives it back when it closes. */
export function Sheet({ children, onClose, label, className, top, style }: { children: ReactNode; onClose: () => void; label: string; className?: string; top?: boolean; style?: React.CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const box = ref.current!;
    if (!box.contains(document.activeElement)) (box.querySelector<HTMLElement>("[autofocus], input, textarea, button:not(.close)") ?? box).focus();
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  return (
    <div className={cx("scrim", top && "top")} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref} style={style} className={cx("sheet", className)} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key !== "Tab") return;
          const all = [...ref.current!.querySelectorAll<HTMLElement>("a[href], button:not([disabled]):not([tabindex='-1']), input:not([disabled]), textarea, select, [tabindex='0']")].filter((x) => x.offsetParent);
          const first = all[0];
          const last = all.at(-1);
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
        }}
      >
        {children}
      </div>
    </div>
  );
}

export function useCopy(): [boolean, (text: string) => void] {
  const [done, setDone] = useState(false);
  return [done, (text) => void navigator.clipboard.writeText(text).then(() => {
    setDone(true);
    setTimeout(() => setDone(false), 1600);
  })];
}
export function CopyButton({ text, children = "Copy", ...rest }: { text: string } & ButtonProps) {
  const [done, copy] = useCopy();
  return <Button {...rest} icon={done ? "done" : "copy"} onClick={() => copy(text)}>{done ? "Copied" : children}</Button>;
}

export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const fn = () => setOn(m.matches);
    m.addEventListener("change", fn);
    return () => m.removeEventListener("change", fn);
  }, [query]);
  return on;
}

export const bytes = (n: number): string => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
