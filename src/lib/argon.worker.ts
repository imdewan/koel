import { argon, type ArgonInput } from "../../shared/argon.ts";

const scope = self as unknown as { onmessage: (e: MessageEvent<ArgonInput>) => void; postMessage(v: unknown): void };
scope.onmessage = (e) => {
  argon(e.data).then((out) => scope.postMessage({ out }), (err: Error) => scope.postMessage({ error: err.message }));
};
