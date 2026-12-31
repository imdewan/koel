import { MARK_32, MARK_48 } from "../brand/bird.ts";

/** One stroke weight, one 16 pixel grid. */
const P = {
  inbox: "M2.5 9.5 4.3 3.6a1 1 0 0 1 1-.7h5.4a1 1 0 0 1 1 .7l1.8 5.9M2.5 9.5v2.6a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V9.5M2.5 9.5h3l.9 1.6h3.2l.9-1.6h3",
  star: "m8 2.4 1.7 3.5 3.9.5-2.8 2.7.7 3.8L8 11l-3.5 1.9.7-3.8-2.8-2.7 3.9-.5z",
  clock: "M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM8 5v3.2l2 1.3",
  later: "M13.5 2.5 7.2 8.8M13.5 2.5 9.6 13.4 7.2 8.8 2.6 6.4zM3 11.5h2.5M2 13.5h2.5",
  draft: "M9.8 3.4 3 10.2V13h2.8l6.8-6.8M9.8 3.4l1-1a1 1 0 0 1 1.4 0l1.4 1.4a1 1 0 0 1 0 1.4l-1 1M9.8 3.4l2.8 2.8",
  send: "M13.5 2.5 7.2 8.8M13.5 2.5 9.6 13.4 7.2 8.8 2.6 6.4z",
  done: "m3 8.6 3.2 3.2L13 4.6",
  spam: "M5.7 2.5h4.6l3.2 3.2v4.6l-3.2 3.2H5.7l-3.2-3.2V5.7zM8 5.2v3.3M8 10.8v.01",
  trash: "M3 4.5h10M6.3 4.5v-1a1 1 0 0 1 1-1h1.4a1 1 0 0 1 1 1v1M4.3 4.5l.5 7.6a1 1 0 0 0 1 .9h4.4a1 1 0 0 0 1-.9l.5-7.6",
  folder: "M2.5 12V4a1 1 0 0 1 1-1h2.6l1.5 1.7h4.9a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1Z",
  search: "M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.3 10.3l3.2 3.2",
  settings: "M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6M10 6a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM6 13a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
  agent: "M8 2.2v2.3M4.5 4.5h7a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 11V6a1.5 1.5 0 0 1 1.5-1.5ZM6 7.6v1.2M10 7.6v1.2M1.5 7.5v2M14.5 7.5v2",
  plus: "M8 3v10M3 8h10",
  close: "m4 4 8 8M12 4l-8 8",
  back: "M9.5 3.5 5 8l4.5 4.5",
  next: "M6.5 3.5 11 8l-4.5 4.5",
  down: "M3.5 6 8 10.5 12.5 6",
  reply: "M6.5 3.5 2.5 7.5l4 4M2.5 7.5h6.7a4.3 4.3 0 0 1 4.3 4.3v.7",
  replyAll: "M8.5 3.5 4.8 7.5l3.7 4M4.8 7.5h5a3.8 3.8 0 0 1 3.7 3.8v1.2M5 3.5 1.5 7.5l3.5 4",
  forward: "M9.5 3.5l4 4-4 4M13.5 7.5H6.8a4.3 4.3 0 0 0-4.3 4.3v.7",
  attach: "m13 7.4-5.2 5.2a3.2 3.2 0 0 1-4.5-4.5l5.4-5.4a2.1 2.1 0 0 1 3 3L6.4 11a1 1 0 0 1-1.5-1.5l4.8-4.7",
  eye: "M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8ZM8 9.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6Z",
  lock: "M4 7.3h8a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1ZM5.3 7.3V5.2a2.7 2.7 0 0 1 5.4 0v2.1",
  copy: "M6 5.5h6.5a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1ZM3.5 10.5H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v.5",
  download: "M8 2.5v7.2M4.8 6.8 8 10l3.2-3.2M3 13h10",
  sidebar: "M3 3h10a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM6 3v10",
  user: "M8 7.8a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2ZM3 13.4a5 5 0 0 1 10 0",
  mail: "M3 3.5h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1ZM2.3 4.6 8 8.8l5.7-4.2",
  snippet: "M4 3 1.8 8 4 13M12 3l2.2 5-2.2 5M6 6h4M6 8h4M6 10h2.5",
  more: "M3.5 8v.01M8 8v.01M12.5 8v.01",
  bold: "M5 3h3.6a2.4 2.4 0 0 1 0 4.8H5zM5 7.8h4.3a2.6 2.6 0 0 1 0 5.2H5z",
  link: "M7 9a2.6 2.6 0 0 0 3.8 0l2-2A2.7 2.7 0 0 0 9 3.2l-.8.8M9 7a2.6 2.6 0 0 0-3.8 0l-2 2A2.7 2.7 0 0 0 7 12.8l.8-.8",
  list: "M6 4h7.5M6 8h7.5M6 12h7.5M2.8 4v.01M2.8 8v.01M2.8 12v.01",
  shield: "M8 2 3 4v3.6c0 3 2 5.3 5 6.4 3-1.1 5-3.4 5-6.4V4z",
  offline: "M2 2l12 12M4.6 7.2A6.4 6.4 0 0 1 6.5 6M1.8 5.2A9.6 9.6 0 0 1 4 3.7M14.2 5.2A9.4 9.4 0 0 0 7.3 2.6M11.4 7.2a6 6 0 0 0-1.5-1M8 12.5v.01M6.2 9.8a2.8 2.8 0 0 1 2.3-.7",
  unread: "M9.5 3.5H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V8M2.3 4.6 8 8.8l2.2-1.6M13 5.6a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6Z",
  filter: "M2.5 4.5h11M4.5 8h7M6.5 11.5h3",
  key: "M6 12.5a3.5 3.5 0 1 0-2.9-5.5A3.5 3.5 0 0 0 6 12.5ZM8.5 6.5l5-4M11 4.5l1.7 1.9",
  sun: "M8 10.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6ZM8 1.8v1M8 13.2v1M1.8 8h1M13.2 8h1M3.6 3.6l.7.7M11.7 11.7l.7.7M12.4 3.6l-.7.7M4.3 11.7l-.7.7",
  moon: "M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8Z",
  auto: "M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM8 2.5v11M8 5h3.8M8 8h5.4M8 11h4",
} as const;
export type IconName = keyof typeof P;

export function Icon({ name, size = 16, fill = false }: { name: IconName; size?: number; fill?: boolean }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth={name === "more" || name === "list" ? 1.5 : 1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name]} />
    </svg>
  );
}

export function Mark({ size = 32 }: { size?: number }) {
  const n = size >= 48 ? 48 : 32;
  return (
    <svg className="mark" width={size} height={size} viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" fill="currentColor" aria-hidden="true">
      <path d={n === 48 ? MARK_48 : MARK_32} />
    </svg>
  );
}
