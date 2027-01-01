import assert from "node:assert/strict";
import { test } from "node:test";
import { addressFor, isPublicAddress, resolveTarget } from "../server/mail/guard.ts";

test("public addresses are reachable and private ones are not", () => {
  for (const ip of ["8.8.8.8", "142.250.4.108", "52.98.1.2", "17.57.155.25", "172.15.0.1", "172.32.0.1", "100.63.0.1", "2607:f8b0:400e:c00::6c", "2a00:1450:4001:80b::200e"]) assert.equal(isPublicAddress(ip), true, ip);
  for (const ip of [
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
    "::1", "::", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "fd00::1", "fe80::1", "64:ff9b::7f00:1", "2002:7f00:1::", "not an address", "",
  ]) assert.equal(isPublicAddress(ip), false, ip);
});

test("only encrypted mail ports on a public server", async () => {
  await assert.rejects(resolveTarget({ host: "127.0.0.1", port: 993, security: "tls" }), /not a public mail server/);
  await assert.rejects(resolveTarget({ host: "8.8.8.8", port: 22, security: "tls" }), /not a mail port/);
  await assert.rejects(resolveTarget({ host: "8.8.8.8", port: 143, security: "none" }), /only makes encrypted/);
  assert.deepEqual(await resolveTarget({ host: "8.8.8.8", port: 993, security: "tls" }), { host: "8.8.8.8", port: 993, servername: "", local: false });
});

test("every try goes to an address of the kind that was offered first", () => {
  const all = ["40.99.1.1", "40.99.1.2", "2603:1046::2", "2603:1046::3"];
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((n) => addressFor(all, n)), ["40.99.1.1", "40.99.1.2", "40.99.1.1", "40.99.1.2", "40.99.1.1", "40.99.1.2"]);
  assert.deepEqual([0, 1].map((n) => addressFor(["2603:1046::2"], n)), ["2603:1046::2", "2603:1046::2"]);
});
