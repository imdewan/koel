import { getDocument, GlobalWorkerOptions, TextLayer } from "pdfjs-dist/legacy/build/pdf.min.mjs";
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

/** Mozilla's reader, loaded with the first PDF somebody opens. It only draws: no scripts, no forms, no links. */
GlobalWorkerOptions.workerSrc = worker;

export type Pdf = Awaited<ReturnType<typeof getDocument>["promise"]>;
export type PdfPage = Awaited<ReturnType<Pdf["getPage"]>>;
export { TextLayer };

/** `ask` is called for a locked file, again after every wrong password. */
export function openPdf(data: ArrayBuffer, ask: (wrong: boolean) => Promise<string>): { pdf: Promise<Pdf>; close(): void } {
  const at = (folder: string) => new URL(`/pdf/${folder}/`, location.href).href;
  const task = getDocument({ data: new Uint8Array(data), cMapUrl: at("cmaps"), standardFontDataUrl: at("standard_fonts"), wasmUrl: at("wasm"), iccUrl: at("iccs"), enableXfa: false });
  task.onPassword = (answer: (password: string) => void, reason: number) => void ask(reason === 2).then(answer);
  return { pdf: task.promise, close: () => void task.destroy() };
}
