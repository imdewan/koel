import { argon2id } from "hash-wasm";

/** The slow, memory-hard step between a password and its keys. Kept on its own so a browser can run it off the main thread. */
export type ArgonInput = { password: string; salt: Uint8Array<ArrayBuffer>; m: number; t: number; p: number };

export const argon = async ({ password, salt, m, t, p }: ArgonInput): Promise<Uint8Array<ArrayBuffer>> =>
  (await argon2id({ password, salt, memorySize: m, iterations: t, parallelism: p, hashLength: 32, outputType: "binary" })) as Uint8Array<ArrayBuffer>;
