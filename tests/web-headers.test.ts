import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const html = createRequire(require.resolve("expo-router"))("@expo/router-server/build/utils/html");

test("the web CSP in public/_headers and vercel.json matches Expo Router's hydration script hash", () => {
  const hash = createHash("sha256").update(html.getHydrationFlagScriptContents()).digest("base64");
  const expectedScriptSrc = `script-src 'self' 'sha256-${hash}' https://challenges.cloudflare.com`;

  const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  const vercelCsp: string = vercel.headers[0].headers.find(
    (header: { key: string }) => header.key === "Content-Security-Policy",
  ).value;
  assert.equal(
    vercelCsp
      .split(";")
      .find((directive) => directive.trim().startsWith("script-src"))
      ?.trim(),
    expectedScriptSrc,
  );

  const cfHeaders = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
  const cfCspLine = cfHeaders
    .split("\n")
    .find((line) => line.trim().startsWith("Content-Security-Policy:"));
  assert.ok(cfCspLine, "public/_headers must define Content-Security-Policy");
  const cfCsp = cfCspLine.replace(/^\s*Content-Security-Policy:\s*/, "");
  assert.equal(
    cfCsp
      .split(";")
      .find((directive) => directive.trim().startsWith("script-src"))
      ?.trim(),
    expectedScriptSrc,
  );
  assert.equal(cfCsp.trim(), vercelCsp.trim());
});
