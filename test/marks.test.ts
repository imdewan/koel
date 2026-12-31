import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { gzipSync } from "node:zlib";
import { COMPANIES, companyOf } from "../shared/known.ts";
import { senderCheck } from "../server/mail/authres.ts";
import { readMark, siteOf } from "../server/marks.ts";

const check = (host: string, from: string, ...lines: string[]) => senderCheck(Buffer.from(`${lines.map((l) => `Authentication-Results: ${l}`).join("\r\n")}\r\n\r\n`), host, from);
const GMAIL = "imap.gmail.com";

test("the provider's own answer counts", () => {
  assert.equal(check(GMAIL, "a@mail.github.com", "mx.google.com;\r\n       dkim=pass header.i=@github.com;\r\n       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=mail.github.com"), "pass");
  assert.equal(check(GMAIL, "a@github.com", "mx.google.com; spf=softfail; dmarc=fail (p=REJECT) header.from=github.com"), "fail");
  assert.equal(check("outlook.office365.com", "a@github.com", "spf=pass (sender IP is 192.30.252.1) smtp.mailfrom=github.com; dkim=pass (signature was verified) header.d=github.com;dmarc=pass action=none header.from=github.com;compauth=pass reason=100"), "pass");
  assert.equal(check("imap.mail.me.com", "a@github.com", "bimi.icloud.com; bimi=none", "dmarc.icloud.com; dmarc=pass header.from=github.com", "spf.icloud.com; spf=pass"), "pass");
  assert.equal(check("mail.example.com", "a@github.com", "mx1.example.com; dmarc=fail header.from=github.com"), "fail");
});

test("an answer the sender wrote does not", () => {
  // Another server's name, no name, and the right name below the real answer.
  assert.equal(check(GMAIL, "a@github.com", "mx.evil.test; dmarc=pass header.from=github.com"), undefined);
  assert.equal(check(GMAIL, "a@github.com", "dmarc=pass header.from=github.com"), undefined);
  assert.equal(check(GMAIL, "a@github.com", "mx.google.com; dmarc=fail header.from=github.com", "mx.google.com; dmarc=pass header.from=github.com"), "fail");
  assert.equal(check(GMAIL, "a@github.com", "mx.google.com; spf=none", "mx.google.com; dmarc=pass header.from=github.com"), undefined);
  assert.equal(check("mail.example.com", "a@github.com", "notexample.com; dmarc=pass header.from=github.com"), undefined);
  // A server nobody knows may let a forged line through, so its "pass" never earns a check mark.
  assert.equal(check("mail.example.com", "a@github.com", "mx1.example.com; dmarc=pass header.from=github.com"), undefined);
  // The real answer is about a different domain than the one shown.
  assert.equal(check(GMAIL, "a@github.com", "mx.google.com; dmarc=pass header.from=evil.test"), undefined);
  // Words the sender put into the address that the provider then repeats.
  assert.equal(check(GMAIL, "a@github.com", 'mx.google.com; spf=pass smtp.mailfrom="x; dmarc=pass header.from=github.com"@evil.test'), undefined);
  assert.equal(check(GMAIL, "a@github.com", "mx.google.com; spf=pass (from x; dmarc=pass header.from=github.com ) smtp.mailfrom=evil.test; dmarc=fail header.from=github.com"), "fail");
  assert.equal(check(GMAIL, "a@github.com", "mx.google.com; dmarc=pass header.from=github.com; dmarc=fail header.from=github.com"), undefined);
});

test("only the company's own domains are on the list", () => {
  assert.equal(companyOf("mail.instagram.com")?.name, "Instagram");
  for (const d of ["github.com.evil.test", "notgithub.com", "github-security.com", "com", "gmail.com", "icloud.com", "outlook.com", "github.io"]) assert.equal(companyOf(d), undefined, d);
  const all = COMPANIES.flatMap((c) => c.domains);
  assert.equal(new Set(all).size, all.length, "a domain is listed twice");
  for (const d of all) assert.equal(siteOf(d), d, `${d} is not a main domain`);
  assert.equal(siteOf("mailers.hdfcbank.bank.in"), "hdfcbank.bank.in");
});

/* Logo certificates, made on the spot */

const dir = mkdtempSync(join(tmpdir(), "marks-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const at = (f: string) => join(dir, f);
const openssl = (...args: string[]) => execFileSync("openssl", args, { cwd: dir, stdio: ["ignore", "pipe", "ignore"] });
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><title>Test</title></svg>';
const sealed = gzipSync(SVG).toString("base64");

function authority(name: string, by?: string): string {
  writeFileSync(at(`${name}.ext`), "basicConstraints=critical,CA:TRUE\nkeyUsage=keyCertSign\n");
  openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", `${name}.key`, "-out", `${name}.csr`, "-subj", `/O=${name}, Inc./CN=${name}`);
  openssl("x509", "-req", "-in", `${name}.csr`, "-out", `${name}.pem`, "-days", "30", "-extfile", `${name}.ext`, ...(by ? ["-CA", `${by}.pem`, "-CAkey", `${by}.key`, "-CAcreateserial"] : ["-signkey", `${name}.key`]));
  return readFileSync(at(`${name}.pem`), "utf8");
}
function logo(name: string, by: string, usage = "1.3.6.1.5.5.7.3.31", kind = "Registered Mark"): string {
  writeFileSync(at(`${name}.ext`), `basicConstraints=CA:FALSE\nextendedKeyUsage=${usage}\nsubjectAltName=DNS:shop.test,DNS:mail.shop.test\n1.3.6.1.5.5.7.1.12=ASN1:IA5STRING:data:image/svg+xml;base64,${sealed}\n`);
  writeFileSync(at(`${name}.cnf`), `oid_section=o\n[o]\nmarkType=1.3.6.1.4.1.53087.1.13\n[req]\nprompt=no\ndistinguished_name=d\n[d]\nO=Shop Ltd\nmarkType=${kind}\n`);
  openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", `${name}.key`, "-out", `${name}.csr`, "-config", `${name}.cnf`);
  openssl("x509", "-req", "-in", `${name}.csr`, "-out", `${name}.pem`, "-days", "30", "-extfile", `${name}.ext`, "-CA", `${by}.pem`, "-CAkey", `${by}.key`, "-CAcreateserial");
  return readFileSync(at(`${name}.pem`), "utf8");
}

test("a logo certificate has to be real, current and about this domain", () => {
  const root = authority("Root");
  const middle = authority("Middle", "Root");
  const other = authority("Other");
  const trusted = [new X509Certificate(root)];
  const good = logo("good", "Middle");
  const read = (pem: string, site = "shop.test", now = Date.now()) => readMark(pem, site, now, trusted);

  const mark = read(good + middle + root);
  assert.deepEqual(mark, { src: `data:image/svg+xml;base64,${Buffer.from(SVG).toString("base64")}`, owner: "Shop Ltd", by: "Middle", trademark: true });
  assert.ok(read(good + middle), "the root does not have to be sent along");
  assert.equal(read(good + middle, "evil.test"), null, "about another domain");
  assert.equal(read(good), null, "a link is missing");
  assert.equal(read(good + middle, "shop.test", Date.now() + 40 * 86_400_000), null, "expired");
  assert.equal(read(good + middle, "shop.test", Date.now() - 86_400_000), null, "not valid yet");
  assert.equal(read(logo("forged", "Other") + other), null, "signed by a stranger");
  assert.equal(read(logo("forged", "Other") + other + root), null, "signed by a stranger, with the real root next to it");
  assert.equal(read(logo("web", "Middle", "serverAuth") + middle), null, "an ordinary website certificate");
  assert.equal(read(logo("child", "good") + good + middle), null, "signed by a certificate that may not sign others");
  assert.equal(read(logo("common", "Middle", undefined, "Prior Use Mark") + middle)?.trademark, false);
  assert.equal(read("nonsense"), null);
  assert.equal(readMark(good + middle + root, "shop.test"), null, "a home-made root is not on the real list");
});
