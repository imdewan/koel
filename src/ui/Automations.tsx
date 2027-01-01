import { useMemo, useState } from "react";
import { ACTS, FIELDS, inWords, lacking, type Sketch, TAG_IDEAS, WAITS } from "../../shared/automations.ts";
import { type Act, type Automation, type Category, LOOK_COLORS, type LookColor, newId, type Tag, type Test } from "../../shared/types.ts";
import { aiReady, aiShown, ask, said, withAi } from "../lib/ai.ts";
import { aiSorts, blankRule, building, deleteRule, deleteTag, type Match, newTag, newTagName, ruleFrom, runOn, saveRule, sortState, tagNamed, tagOld, tagsFor, tryOut, withSorting, wouldPass } from "../lib/automate.ts";
import { TAB } from "../lib/actions.ts";
import { openThread } from "../lib/commands.ts";
import { runCounts, tagCounts } from "../lib/noted.ts";
import { session, update, vault } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { go, toast } from "../lib/ui.ts";
import { builtIn } from "../lib/view.ts";
import { Button, Choice, cx, Dots, Field, Toggle, Tool } from "./bits.tsx";
import { Dot } from "./Tags.tsx";
import { Icon } from "./icons.tsx";

/** Settings, Tags and automations. */

export function Automations() {
  const now = useStore(building, (s) => s.now);
  return now ? <Builder key={now.id} start={now} /> : <><Rules /><Tags /><Sorting /></>;
}

const IDEAS = ["When a receipt or invoice arrives, tag it Receipts", "Mark GitHub notifications read", "When someone new wants to sell me something, tag it Cold pitches and mark it done", "Star mail from my accountant and remind me tomorrow"];

function Rules() {
  const list = useStore(session, (s) => s.vault.automations);
  const tags = useStore(session, (s) => s.vault.tags);
  const demo = useStore(session, (s) => s.demo);
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const ran = runCounts();
  const build = (text: string) => withAi(async () => {
    setWords(text);
    setBusy(true);
    setNote("");
    try {
      const { data } = await ask<Sketch>("rule", { say: text, tags: vault().tags.map((t) => ({ name: t.name })) }, AbortSignal.timeout(60_000));
      if (!data.acts.length && !data.tests.length && !data.ai) return setNote(data.unsure || "That could not be turned into an automation. Say which mail it is for, and what should happen.");
      building.set({ now: ruleFrom(data) });
      if (data.unsure) toast(data.unsure);
    } catch (err) {
      setNote(said(err));
    } finally {
      setBusy(false);
    }
  });
  return (
    <section className="group">
      <h2>Automations</h2>
      <p className="lead">When mail like this arrives, do that. They run while Koel is open on one of your devices, and never send mail.</p>
      {list.length > 0 && (
        <div className="rules">
          {[...list].sort((a, b) => a.order - b.order).map((a) => (
            <article key={a.id} className={cx("rule", !a.on && "off")}>
              <button type="button" className="rule-words" onClick={() => building.set({ now: a })}>
                {a.name && <b>{a.name}</b>}
                <span>{inWords(a, tags)}</span>
                <small>{[a.ai ? (aiShown() ? "Judged by AI" : "Does nothing while AI is off") : "", ran[a.id] ? `ran on ${ran[a.id]} ${ran[a.id] === 1 ? "message" : "messages"}` : a.on && !(a.ai && !aiShown()) ? "has not run yet" : ""].filter(Boolean).join(", ") || "off"}{a.on && a.ai && aiShown() && !aiSorts() ? ". Waits for AI sorting, which is off" : ""}</small>
              </button>
              <label className="switch-only"><input type="checkbox" role="switch" aria-label={a.name || inWords(a, tags)} checked={a.on} onChange={(e) => { const on = e.target.checked; const flip = () => saveRule({ ...a, on }); if (on && a.ai) withSorting(flip); else flip(); }} /><i className="switch" aria-hidden="true" /></label>
              <Tool icon="trash" label="Delete" onClick={() => deleteRule(a.id)} />
            </article>
          ))}
        </div>
      )}
      {aiShown() && (
        <form className="say" onSubmit={(e) => { e.preventDefault(); if (words.trim()) void build(words.trim()); }}>
          <div className="say-line">
            <Icon name="assist" />
            <input value={words} onChange={(e) => { setWords(e.target.value); setNote(""); }} disabled={busy} aria-label="Say what should happen" placeholder="Say it: when a receipt arrives, tag it Receipts" />
            <Button size="s" kind="solid" type="submit" busy={busy} disabled={!words.trim()}>Build it</Button>
          </div>
          {note && <p className="note error" role="alert">{note}</p>}
          {!list.length && !busy && <div className="ideas">{IDEAS.map((x) => <button key={x} type="button" className="chip" onClick={() => void build(x)}>{x}</button>)}</div>}
        </form>
      )}
      <Button icon="plus" onClick={() => building.set({ now: blankRule() })}>{aiShown() ? "Build one by hand" : "New automation"}</Button>
      {demo && <p className="note">In your own Koel you can also say in words what should happen.</p>}
    </section>
  );
}

/* The builder */

const START: Record<Test["field"], Test> = { from: { field: "from", value: "" }, to: { field: "to", value: "" }, subject: { field: "subject", value: "" }, words: { field: "words", value: "" }, tab: { field: "tab", value: "news" }, file: { field: "file", value: "" }, list: { field: "list", value: "" }, stranger: { field: "stranger", value: "" } };
const firstAct = (kind: Act["do"]): Act => {
  switch (kind) {
    case "tag": return { do: "tag", tag: vault().tags[0]?.id ?? newTag("") };
    case "tab": return { do: "tab", tab: "other" };
    case "remind": return { do: "remind", hours: 24 };
    case "draft": return { do: "draft", say: "" };
    default: return { do: kind };
  }
};

function Select<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, string][]; label: string }) {
  return <span className="select"><select value={value} aria-label={label} onChange={(e) => onChange(e.target.value as T)}>{options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select><Icon name="down" size={10} /></span>;
}

function Builder({ start }: { start: Automation }) {
  const { accounts } = useStore(session, (s) => s.vault);
  const [a, setA] = useState<Automation>(start);
  const [error, setError] = useState("");
  const [tried, setTried] = useState<{ looked: number; hits: Match[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [also, setAlso] = useState(false);
  const known = vault().automations.some((x) => x.id === a.id);
  const change = (next: Partial<Automation>) => { setA({ ...a, ...next }); setError(""); setTried(null); setAlso(false); };
  const test = (i: number, next: Test | null) => change({ tests: next ? a.tests.map((t, n) => (n === i ? next : t)) : a.tests.filter((_, n) => n !== i) });
  const act = (i: number, next: Act | null) => change({ acts: next ? a.acts.map((t, n) => (n === i ? next : t)) : a.acts.filter((_, n) => n !== i) });
  const ready = !lacking({ ...a, acts: a.acts.length ? a.acts : [{ do: "read" }] });
  const live = useMemo(() => (ready && !a.ai ? wouldPass(a, 300) : null), [a, ready]);
  const unused = (Object.keys(ACTS) as Act["do"][]).filter((k) => !a.acts.some((x) => x.do === k) && (k !== "draft" || aiShown()));
  const close = () => building.set({ now: null });

  const attempt = () => {
    const miss = lacking({ ...a, acts: a.acts.length ? a.acts : [{ do: "read" }] });
    if (miss) return setError(miss);
    withAi(async () => {
      setBusy(true);
      setError("");
      try { setTried(await tryOut(a)); } catch (err) { setError(said(err)); } finally { setBusy(false); }
    });
  };
  const save = (on: boolean) => {
    const miss = lacking(a) ?? (a.acts.some((x) => x.do === "tag" && newTagName(x.tag) === "") ? "Give the new tag a name." : null);
    if (miss) return setError(miss);
    const go = () => {
      const saved = saveRule({ ...a, on });
      const hits = tried?.hits ?? live?.map((x) => ({ ...x, why: "" })) ?? [];
      if (also && hits.length) runOn(saved, hits);
      close();
      toast(on ? `It is on${also && hits.length ? `, and ran on ${hits.length} ${hits.length === 1 ? "conversation" : "conversations"}` : ""}` : "Saved. It is off.");
    };
    if (on && a.ai?.trim()) withSorting(go);
    else go();
  };
  const hits = tried?.hits ?? live?.map((x) => ({ ...x, why: "" })) ?? [];
  return (
    <form className="group builder" noValidate onSubmit={(e) => { e.preventDefault(); save(true); }}>
      <button type="button" className="link" onClick={close}>Back to all</button>
      <h2>{known ? "Change this automation" : "New automation"}</h2>
      <p className="lead sentence">{inWords(a, tagsFor(a))}</p>

      <fieldset>
        <legend>When mail arrives that</legend>
        {a.tests.map((t, i) => (
          <div key={i} className="cond">
            <Select label="What to look at" value={t.field} options={(Object.keys(FIELDS) as Test["field"][]).map((f) => [f, FIELDS[f].name])} onChange={(f) => test(i, START[f])} />
            <Select label="Is or is not" value={t.not ? "not" : "is"} options={FIELDS[t.field].text && t.field !== "tab" ? [["is", "contains"], ["not", "does not contain"]] : t.field === "tab" ? [["is", "is"], ["not", "is not"]] : [["is", "yes"], ["not", "no"]]} onChange={(x) => { const { not: _, ...rest } = t; test(i, x === "not" ? { ...rest, not: true } : rest); }} />
            {t.field === "tab" ? <Select label="Tab" value={t.value as Category} options={builtIn(vault()).map((b) => [b.id as Category, b.name])} onChange={(value) => test(i, { ...t, value })} />
              : FIELDS[t.field].text ? <input className="plain-in" value={t.value} onChange={(e) => test(i, { ...t, value: e.target.value })} placeholder={FIELDS[t.field].hint} aria-label={FIELDS[t.field].name} spellCheck={false} autoCapitalize="off" /> : <span className="gap" />}
            <Tool icon="close" label="Remove" onClick={() => test(i, null)} />
          </div>
        ))}
        {a.tests.length > 1 && <Choice label="How many have to fit" value={a.any ? "any" : "all"} options={[{ id: "all", name: "All of these" }, { id: "any", name: "Any of these" }]} onChange={(x) => { const { any: _, ...rest } = a; setA(x === "any" ? { ...rest, any: true } : rest); setTried(null); }} />}
        <div className="ideas"><button type="button" className="chip" onClick={() => change({ tests: [...a.tests, START.from] })}><Icon name="plus" size={12} />Condition</button></div>
        {aiShown() && (
          <div className="field">
            <label htmlFor="rule-ai">{a.tests.length ? "And AI finds that it is" : "Or let AI decide: the mail is"}</label>
            <textarea id="rule-ai" rows={2} value={a.ai ?? ""} maxLength={300} onChange={(e) => change({ ai: e.target.value })} placeholder="a stranger who wants to sell me something" />
          </div>
        )}
        {accounts.length > 1 && (
          <div className="field"><label>In</label>
            <div className="ideas">
              <button type="button" className={cx("chip", !a.accounts.length && "on")} aria-pressed={!a.accounts.length} onClick={() => change({ accounts: [] })}>All accounts</button>
              {accounts.map((x) => { const on = a.accounts.includes(x.id); return <button key={x.id} type="button" className={cx("chip", on && "on")} aria-pressed={on} onClick={() => change({ accounts: on ? a.accounts.filter((y) => y !== x.id) : [...a.accounts, x.id] })}>{x.email}</button>; })}
            </div>
          </div>
        )}
      </fieldset>

      <fieldset>
        <legend>Do this</legend>
        {a.acts.map((x, i) => (
          <div key={i} className="cond">
            <Select label="What to do" value={x.do} options={(Object.keys(ACTS) as Act["do"][]).filter((k) => k === x.do || unused.includes(k)).map((k) => [k, ACTS[k]])} onChange={(k) => act(i, firstAct(k))} />
            {x.do === "tag" && <><Select label="Which tag" value={newTagName(x.tag) === null ? x.tag : "new"} options={[...vault().tags.map((t): [string, string] => [t.id, t.name]), ["new", "New tag"]]} onChange={(id) => act(i, { do: "tag", tag: id === "new" ? newTag("") : id })} />{newTagName(x.tag) !== null && <input className="plain-in" value={newTagName(x.tag)!} maxLength={30} onChange={(e) => act(i, { do: "tag", tag: newTag(e.target.value) })} placeholder="Receipts" aria-label="Name of the new tag" />}</>}
            {x.do === "tab" && <Select label="Which tab" value={x.tab} options={builtIn(vault()).map((b) => [b.id as Category, b.name])} onChange={(tab) => act(i, { do: "tab", tab })} />}
            {x.do === "remind" && <Select label="When" value={String(x.hours)} options={[...new Map([...WAITS, [x.hours, WAITS.find(([h]) => h === x.hours)?.[1] ?? `in ${x.hours} hours`] as [number, string]])].map(([h, name]) => [String(h), name])} onChange={(h) => act(i, { do: "remind", hours: Number(h) })} />}
            {x.do === "draft" && <input className="plain-in" value={x.say} maxLength={400} onChange={(e) => act(i, { do: "draft", say: e.target.value })} placeholder="Thank them and say I will look this week" aria-label="What the draft should say" />}
            <Tool icon="close" label="Remove" onClick={() => act(i, null)} />
          </div>
        ))}
        {a.acts.some((x) => x.do === "draft") && <p className="note">The draft waits in the conversation. You send it, or not.</p>}
        {unused.length > 0 && <div className="ideas">{unused.map((k) => <button key={k} type="button" className="chip" onClick={() => change({ acts: [...a.acts, firstAct(k)] })}><Icon name="plus" size={12} />{ACTS[k]}</button>)}</div>}
      </fieldset>

      <fieldset>
        <legend>What it would catch</legend>
        {a.ai?.trim() ? (
          tried ? <p className="note">{tried.hits.length ? `${tried.hits.length} of the newest ${tried.looked} conversations it read.` : `None of the newest ${tried.looked} conversations it read.`}</p>
            : <div className="sheet-foot start"><Button size="s" onClick={attempt} busy={busy}>Try it on my inbox</Button><small>Reads up to 40 conversations. Nothing is changed.</small></div>
        ) : <p className="note">{live ? (live.length ? `${live.length} of the conversations now in your inbox.` : "Nothing that is in your inbox now.") : "Add a condition to see."}</p>}
        {hits.length > 0 && (
          <div className="mail-lines">
            {hits.slice(0, 8).map(({ t, m, why }) => <div key={t.id} className="mail-line"><button type="button" onClick={() => openThread(t.id)}><span><span className="top"><b>{m.from.name || m.from.email}</b></span><span className="line">{m.subject}</span>{why && <small>{why}</small>}</span></button></div>)}
            {hits.length > 8 && <p className="note">And {hits.length - 8} more.</p>}
          </div>
        )}
        {hits.length > 0 && <Toggle on={also} onChange={setAlso} label={`Also do it to ${hits.length === 1 ? "this one" : `these ${hits.length}`} now`} note={a.ai ? "Look them over first. Otherwise it starts with new mail." : "Otherwise it starts with new mail."} />}
      </fieldset>

      <Field label="Name, if you want one" value={a.name} onChange={(name) => setA({ ...a, name })} maxLength={60} placeholder="Receipts" />
      {error && <p className="note error" role="alert">{error}</p>}
      <div className="sheet-foot start"><Button kind="solid" type="submit">{known && a.on ? "Save" : "Turn on"}</Button><Button onClick={() => save(false)}>Save it turned off</Button><Button kind="quiet" onClick={close}>Cancel</Button></div>
    </form>
  );
}

/* Tags */

function Tags() {
  const tags = useStore(session, (s) => s.vault.tags);
  const rules = useStore(session, (s) => s.vault.automations);
  const notes = useStore(session, (s) => s.vault.noted);
  const [edit, setEdit] = useState<Tag | null>(null);
  const counts = useMemo(() => tagCounts(), [notes, tags]);
  const byRule = new Set(rules.flatMap((r) => r.acts.flatMap((a) => (a.do === "tag" ? [a.tag] : []))));
  const left = TAG_IDEAS.filter((i) => !tags.some((t) => t.name.toLowerCase() === i.name.toLowerCase()));
  const add = (i: (typeof TAG_IDEAS)[number]) => {
    const make = () => tagNamed(i.name, { what: i.what, color: i.color, ...(i.reply ? { reply: true } : {}), auto: aiSorts() });
    if (aiShown()) withSorting(make);
    else make();
  };
  return (
    <section className="group">
      <h2>Tags</h2>
      <p className="lead">Press T on a conversation to tag it. Tags stay in Koel, so your email provider never sees them.</p>
      {tags.map((t) => (edit?.id === t.id ? <TagForm key={t.id} start={edit} onDone={() => setEdit(null)} /> : (
        <div key={t.id} className="row-setting tag-row">
          <span><b><Dot tag={t} />{t.name}</b><small>{t.what ? `${t.auto && aiShown() ? "AI adds it to: " : ""}${t.what}` : byRule.has(t.id) ? "An automation adds it." : "You add it yourself."}</small></span>
          <span className="tools">
            {counts.all[t.id] ? <button type="button" className="link" onClick={() => go({ kind: "tag", id: t.id })}>{counts.all[t.id]}</button> : null}
            <Tool icon="draft" label="Edit" onClick={() => setEdit(t)} /><Tool icon="trash" label="Delete" onClick={() => deleteTag(t.id)} />
          </span>
        </div>
      )))}
      {edit && !tags.some((t) => t.id === edit.id) ? <TagForm start={edit} onDone={() => setEdit(null)} /> : <Button icon="plus" onClick={() => setEdit({ id: newId("g"), name: "", color: (Object.keys(LOOK_COLORS) as LookColor[]).find((c) => !tags.some((t) => t.color === c)) ?? "blue", order: tags.length, t: 0 })}>New tag</Button>}
      {left.length > 0 && !edit && <div className="ideas">{left.map((i) => <button key={i.name} type="button" className="chip" title={i.what} onClick={() => add(i)}><Dot tag={i} />{i.name}</button>)}</div>}
    </section>
  );
}

function TagForm({ start, onDone }: { start: Tag; onDone: () => void }) {
  const [t, setT] = useState(start);
  const [error, setError] = useState("");
  const save = () => {
    const name = t.name.trim();
    if (!name) return setError("Give it a name.");
    if (vault().tags.some((x) => x.id !== t.id && x.name.toLowerCase() === name.toLowerCase())) return setError("There is a tag with this name already.");
    if (t.auto && !t.what?.trim()) return setError("Say which mail belongs here, so that AI can tell.");
    const keep = () => {
      update((v) => {
        const next: Tag = { ...t, name, what: t.what?.trim() || undefined, t: Date.now() };
        const i = v.tags.findIndex((x) => x.id === t.id);
        // Another description makes the old lessons misleading.
        if (i >= 0) v.tags[i] = next.what === v.tags[i].what ? next : { ...next, yes: undefined, no: undefined };
        else v.tags.push(next);
      });
      onDone();
    };
    if (t.auto) withSorting(keep);
    else keep();
  };
  return (
    <form noValidate className="help stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <Field label="Name" value={t.name} maxLength={30} autoFocus onChange={(name) => { setT({ ...t, name }); setError(""); }} placeholder="Clients" />
      <div className="field"><label>Color</label><div className="swatches" role="radiogroup" aria-label="Color">{(Object.keys(LOOK_COLORS) as LookColor[]).map((c) => <button key={c} type="button" role="radio" aria-checked={t.color === c} aria-label={c} className={cx("swatch", t.color === c && "on")} style={{ background: LOOK_COLORS[c] }} onClick={() => setT({ ...t, color: c })} />)}</div></div>
      <Toggle on={!!t.reply} onChange={(reply) => setT({ ...t, reply: reply || undefined })} label="Take it off once I answer" note="For things that wait for you." />
      {aiShown() && (
        <>
          <Toggle on={!!t.auto} onChange={(auto) => { setT({ ...t, auto }); setError(""); }} label="Let AI add it to new mail" note="It learns when you add or remove the tag yourself." />
          {t.auto && <div className="field"><label htmlFor="tag-what">Which mail belongs here</label><textarea id="tag-what" rows={3} maxLength={300} value={t.what ?? ""} onChange={(e) => { setT({ ...t, what: e.target.value }); setError(""); }} placeholder="Mail from or about the people I do projects for." /></div>}
        </>
      )}
      {error && <p className="note error" role="alert">{error}</p>}
      <div className="sheet-foot start"><Button kind="solid" type="submit">Save</Button><Button kind="quiet" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}

/* AI, by itself */

function Sorting() {
  const s = useStore(session, (x) => x.vault.settings);
  const some = useStore(session, (x) => x.vault.tags.some((t) => t.auto && t.what));
  const { busy, note } = useStore(sortState, (x) => x);
  const [step, setStep] = useState<string | null>(null);
  if (!aiShown()) return null;
  const on = aiReady() && !!s.aiSort;
  const set = (change: object) => update((v) => Object.assign(v.settings, change, { t: Date.now() }));
  const old = async () => {
    setStep("Reading");
    try {
      const n = await tagOld(100, (done, all) => setStep(`Read ${done} of ${all}`));
      toast(n ? `${n} ${n === 1 ? "conversation" : "conversations"} tagged` : "Nothing fitted your tags");
    } catch (err) {
      toast(said(err), { tone: "error" });
    } finally {
      setStep(null);
    }
  };
  return (
    <section className="group">
      <h2>AI sorting</h2>
      <p className="lead">For tags and automations that need somebody to read the mail first.</p>
      <Toggle on={on} onChange={(x) => (x ? withSorting(() => {}) : set({ aiSort: false }))} label="Let AI look at new mail" note={on ? note || (busy ? "Looking at new mail" : "The sender, subject and first lines of every new message are sent to the AI company you use.") : "Off. Your other automations still run."} />
      {on && <Toggle on={!!s.aiTabs} onChange={(aiTabs) => set({ aiTabs })} label="Let it pick the tab too" note={`${builtIn(vault()).map((b) => TAB[b.id as Category]).join(", ")}. What you chose for a sender still wins.`} />}
      {on && some && <div className="row-setting"><span><b>Tag the mail that is here already</b><small>The newest 100 conversations in your inbox.</small></span><Button size="s" disabled={step !== null} onClick={() => void old()}>{step ?? "Tag them"}{step && <Dots />}</Button></div>}
    </section>
  );
}
