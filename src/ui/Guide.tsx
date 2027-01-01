import { type CSSProperties, useId, useState } from "react";
import { ICLOUD_ADDRESS, type Line, type Shot, type Step } from "../lib/guides.ts";
import { Choice, cx } from "./bits.tsx";

/** An arrow in the same pixels as everything else. */
const ARROW = ["1", "11", "121", "1221", "12221", "122221", "1222221", "12222221", "122222221", "1222221111", "1221221", "121 1221", "11  1221", "     1221", "      11"];
const dots = (mark: string) => ARROW.flatMap((row, y) => [...row].map((c, x) => (c === mark ? `M${x} ${y}h1v1h-1z` : ""))).join("");
const Arrow = () => <svg className="walk-arrow" viewBox="0 0 11 15" width="16.5" height="22.5" shapeRendering="crispEdges"><path className="edge" d={dots("1")} /><path className="fill" d={dots("2")} /></svg>;

/** What is between stars stands on the provider's page word for word. */
const words = (text: string) => text.split("*").map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part));

function Row({ line }: { line: Line }) {
  if (typeof line === "number") return <i className="walk-blank" style={{ width: `${line * 10}%` }} />;
  const as = line.as ?? "row";
  return (
    <div className={cx("walk-line", as, line.on && "here")}>
      {as === "check" && <i className="walk-box" />}
      <span>{line.t}</span>
      {line.v && <em>{line.v}</em>}
      {as === "switch" && <i className="walk-switch" />}
      {line.on && as !== "code" && <Arrow />}
    </div>
  );
}

const Screen = ({ shot }: { shot: Shot }) => (
  <div className="walk-screen">
    <div className="walk-bar"><i /><i /><i /><span>{shot.bar}</span></div>
    <div className="walk-page">{shot.title && <strong>{shot.title}</strong>}{shot.lines.map((line, i) => <Row key={i} line={line} />)}</div>
  </div>
);

/** All steps at a glance, and the drawing of the one being done. Pressing another step, or the drawing, moves on. */
export function Walk({ steps }: { steps: Step[] }) {
  const [at, setAt] = useState(0);
  const id = useId();
  return (
    <ol className="walk">
      {steps.map((step, i) => (
        <li key={step.text} className={cx(i === at && "on", i < at && "past")}>
          <button type="button" className="walk-step" aria-expanded={i === at} aria-controls={`${id}${i}`} onClick={() => setAt(i)}><i>{i + 1}</i><span>{words(step.text)}</span></button>
          <div className="walk-more" id={`${id}${i}`} inert={i !== at}>
            <div>
              {step.shot && <div className="walk-shot" aria-hidden="true" key={i === at ? "on" : "off"} onClick={() => setAt(Math.min(i + 1, steps.length - 1))} style={{ "--n": i } as CSSProperties}><Screen shot={step.shot} /></div>}
              {(step.link || i < steps.length - 1) && (
                <div className="walk-foot">
                  {step.link && <a className="btn line s" href={step.link[1]} target="_blank" rel="noopener noreferrer"><span className="btn-text">{step.link[0]}</span></a>}
                  {i < steps.length - 1 && <button type="button" className="link" onClick={() => setAt(i + 1)}>Next step</button>}
                </div>
              )}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Apple lets people sign in with any address, but the mailbox only opens to the one that ends in @icloud.com. */
export function FindICloud({ open = false }: { open?: boolean }) {
  const [shown, setShown] = useState(open);
  const [on, setOn] = useState(ICLOUD_ADDRESS[0].id);
  if (!shown) return <button type="button" className="link" onClick={() => setShown(true)}>Where do I find my @icloud.com address?</button>;
  return (
    <div className="help find">
      <b>Find your @icloud.com address</b>
      <Choice label="Where to look" value={on} options={ICLOUD_ADDRESS.map(({ id, name }) => ({ id, name }))} onChange={setOn} />
      <Walk key={on} steps={ICLOUD_ADDRESS.find((x) => x.id === on)!.steps} />
    </div>
  );
}
