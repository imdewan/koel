import DOMPurify from "dompurify";

/**
 * Email HTML is hostile until proven otherwise. Three separate layers stand between it and the app:
 * this cleaning, a sandboxed frame that cannot run scripts, and a policy inside the frame that
 * limits what it can load.
 */

const FORBID_TAGS = ["script", "iframe", "object", "embed", "form", "input", "button", "select", "textarea", "link", "meta", "base", "video", "audio", "source", "svg", "math", "dialog", "template"];

/** Only addresses are checked against the list of allowed kinds. These say how something looks, and much mail is laid out with nothing else. */
const LOOKS = ["width", "height", "align", "valign", "bgcolor", "border", "cellpadding", "cellspacing", "colspan", "rowspan", "color", "face", "size", "dir", "lang", "hspace", "vspace", "nowrap", "span", "start", "type", "media", "scope", "clear", "noshade", "reversed", "hidden"];

const TRACKERS =
  /(^|\.)(list-manage\.com|mailchimp\.com|sendgrid\.net|mandrillapp\.com|mailgun\.(org|net)|hubspotemail\.net|hs-analytics\.net|klclick\d?\.com|klaviyomail\.com|customeriomail\.com|intercom-mail\.com|mixpanel\.com|google-analytics\.com|doubleclick\.net|mailtrack\.io|yesware\.com|superhuman\.com|streak\.com|bananatag\.com|getnotify\.com|pstmrk\.it|exct\.net|rs6\.net|sailthru\.com|braze\.com|iterable\.com)$/i;
const PIXEL_PATH = /\/(open|track(ing)?|pixel|beacon|o|wf\/open|ss\/o|e\/o)([./?_-]|$)/i;

export type Prepared = { html: string; trackers: number; remoteImages: number; styled: boolean; /** It brings a dark look of its own, which is the one shown. */ night: boolean };

const px = (v: string | null | undefined): number => (v && /^\s*\d/.test(v) ? parseFloat(v) : NaN);

function isTracker(img: HTMLImageElement): boolean {
  const src = img.getAttribute("src") ?? "";
  if (!/^https?:/i.test(src)) return false;
  const w = px(img.getAttribute("width")) || px(img.style.width);
  const h = px(img.getAttribute("height")) || px(img.style.height);
  const zero = [img.getAttribute("width"), img.getAttribute("height"), img.style.width, img.style.height].some((v) => /^\s*0(px)?\s*$/.test(v ?? ""));
  const tiny = zero || (w <= 3 && h <= 3) || (w <= 1 && !h) || (h <= 1 && !w);
  if (tiny) return true;
  if (img.style.display === "none" || img.style.visibility === "hidden") return true;
  try {
    const url = new URL(src);
    return TRACKERS.test(url.hostname) && PIXEL_PATH.test(url.pathname) && !w;
  } catch {
    return false;
  }
}

/** Senders who made a dark look say so with one of these. They count on the page behind it being dark too. */
const NIGHT = /prefers-color-scheme\s*:\s*dark|<meta[^>]+(supported-)?color-schemes?[^>]+\bdark\b/i;

/** The whole message, ready for its frame. With `day` it is shown the way it looks on white, in the dark too. */
export function prepareHtml(raw: string, options: { images: boolean; dark: boolean; day?: boolean }): Prepared {
  const night = options.dark && !options.day && NIGHT.test(raw);
  const doc = DOMPurify.sanitize(raw, {
    WHOLE_DOCUMENT: true, RETURN_DOM: true, FORBID_TAGS, FORBID_ATTR: ["srcset", "ping", "action", "formaction", "autofocus"], ADD_TAGS: ["style", "center"], ADD_ATTR: ["bgcolor", "background", "align", "valign"], ADD_URI_SAFE_ATTR: LOOKS,
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:|cid:|data:image\/|blob:|#)/i,
  }) as unknown as HTMLElement;
  let trackers = 0;
  let remoteImages = 0;
  for (const img of doc.querySelectorAll("img")) {
    if (isTracker(img)) {
      trackers++;
      img.remove();
      continue;
    }
    const src = img.getAttribute("src") ?? "";
    if (/^cid:/i.test(src)) {
      img.setAttribute("data-cid", src.slice(4));
      img.removeAttribute("src");
    } else if (/^https?:/i.test(src)) {
      remoteImages++;
      img.setAttribute("loading", "lazy");
      img.setAttribute("referrerpolicy", "no-referrer");
      if (/^http:/i.test(src)) img.setAttribute("src", src.replace(/^http:/i, "https:"));
    }
  }
  for (const a of doc.querySelectorAll("a[href]")) {
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");
  }
  // Koel can be dark on a light computer, and the other way round. The mail goes by Koel.
  const shade = (_: string, which: string) => ((which.toLowerCase() === "dark") === night ? "(min-width:0px)" : "(max-width:0px)");
  for (const style of doc.querySelectorAll("style")) style.textContent = (style.textContent ?? "").replace(/@import[^;]+;?/gi, "").replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi, shade);
  for (const el of doc.querySelectorAll<HTMLElement>('[style*="fixed"],[style*="sticky"]')) if (/fixed|sticky/.test(el.style.position)) el.style.position = "static";
  const html = doc.innerHTML;
  const styled = /bgcolor=|background(-color|-image)?\s*:|<table|(^|[^-])color\s*:/i.test(html);
  const plainDark = night || (options.dark && !styled);
  const images = options.images ? "https: data: blob:" : "data: blob:";
  return {
    trackers, remoteImages, styled, night,
    html: `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${images}; style-src 'unsafe-inline'"><meta name="referrer" content="no-referrer"><style>
:root{color-scheme:${plainDark ? "dark" : "light"}}
html,body{margin:0;padding:0;overflow-x:auto;overflow-y:hidden}
body{font:14px/1.6 Geist,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:${plainDark ? "#ededed" : "#111"};background:${plainDark ? "transparent" : styled && options.dark ? "#fff" : "transparent"};overflow-wrap:break-word;${styled && options.dark ? "padding:16px;" : ""}}
img{max-width:100%;height:auto}table{max-width:100%}
a{color:${plainDark ? "#fff" : "#111"};text-underline-offset:2px}
blockquote{margin:0 0 0 .6em;padding-left:.8em;border-left:2px solid ${plainDark ? "#333" : "#ddd"}}
pre{white-space:pre-wrap}p:first-child{margin-top:0}
[data-more]{all:unset;cursor:pointer;display:inline-block;margin:8px 0;padding:0 8px;height:16px;line-height:10px;letter-spacing:1px;border-radius:4px;background:${plainDark ? "#2a2a2a" : "#ececec"};color:${plainDark ? "#bbb" : "#555"};font:600 14px/10px sans-serif}
[data-more]:focus-visible{outline:2px solid currentColor}
</style></head>${html}</html>`,
  };
}

/** Part of someone else's message placed inside one being written: no styles sheets, no trackers, no scripts. */
export function cleanFragment(raw: string): string {
  const box = DOMPurify.sanitize(raw, { RETURN_DOM: true, FORBID_TAGS: [...FORBID_TAGS, "style"], FORBID_ATTR: ["class", "id", "srcset"], ADD_URI_SAFE_ATTR: LOOKS, ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:|data:image\/)/i }) as unknown as HTMLElement;
  for (const img of box.querySelectorAll("img")) if (isTracker(img) || !img.getAttribute("src")) img.remove();
  return box.innerHTML;
}

/** What the person typed or pasted into the editor. */
export function cleanCompose(raw: string): string {
  return DOMPurify.sanitize(raw, {
    ALLOWED_TAGS: ["p", "div", "br", "b", "strong", "i", "em", "u", "s", "a", "ul", "ol", "li", "blockquote", "code", "pre", "span", "img", "h1", "h2", "h3"],
    ALLOWED_ATTR: ["href", "src", "alt", "class"],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:|data:image\/)/i,
  });
}

/** The same, but nothing is fetched to show it. */
export function withoutRemoteImages(clean: string): string {
  const doc = new DOMParser().parseFromString(clean, "text/html");
  for (const img of doc.querySelectorAll("img")) if (!/^data:/i.test(img.getAttribute("src") ?? "")) img.remove();
  return doc.body.innerHTML;
}
