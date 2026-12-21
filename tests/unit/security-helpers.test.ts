// Unit tests for the security helpers. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { passwordProblem } from "../../src/lib/passwordPolicy.ts";
import { authErrorMessage } from "../../src/lib/authErrors.ts";
import { safeExternalUrl, safeLinkList } from "../../src/lib/safeUrl.ts";
import { checkUpload, sniffType } from "../../src/lib/uploadCheck.ts";
import { routeName, scrubText } from "../../src/lib/scrub.ts";
import { imageMagicMatches, schemas } from "../../server/validation.ts";

test("password rule: 8-72 characters with lower case, upper case and a digit", () => {
  assert.equal(passwordProblem("Abcdefg1"), null);
  assert.notEqual(passwordProblem("Abc1"), null);
  assert.notEqual(passwordProblem("abcdefgh1"), null);
  assert.notEqual(passwordProblem("ABCDEFGH1"), null);
  assert.notEqual(passwordProblem("Abcdefghi"), null);
  assert.notEqual(passwordProblem("Aa1" + "x".repeat(70)), null);
});

test("sign-in errors never reveal whether an account exists", () => {
  const wrongPassword = authErrorMessage({ code: "invalid_credentials", message: "Invalid login credentials" }, "signin");
  const noUser = authErrorMessage({ code: "user_not_found", message: "User not found" }, "signin");
  assert.equal(wrongPassword, noUser);
  const exists = authErrorMessage({ code: "user_already_exists", message: "User already registered" }, "signup");
  assert.doesNotMatch(exists, /already registered|existe déjà/i);
  assert.match(authErrorMessage({ status: 429 }, "signin"), /Trop de tentatives/);
});

test("user links: only http(s) URLs", () => {
  assert.equal(safeExternalUrl("javascript:alert(1)"), undefined);
  assert.equal(safeExternalUrl("data:text/html,<script>"), undefined);
  assert.equal(safeExternalUrl("JaVaScRiPt:alert(1)"), undefined);
  assert.equal(safeExternalUrl("example.com"), "https://example.com/");
  assert.equal(safeExternalUrl("https://example.com/a"), "https://example.com/a");
  assert.deepEqual(safeLinkList([{ url: "javascript:x", label: "x" }, { url: "a.cm", label: " ok " }]), [{ url: "https://a.cm/", label: "ok" }]);
});

test("uploads: the first bytes decide the type, not the name", async () => {
  const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])], { type: "text/plain" });
  assert.equal(await sniffType(jpeg), "image/jpeg");
  const html = new Blob(["<html><script>alert(1)</script>"], { type: "image/png" });
  await assert.rejects(checkUpload(html, "image"));
  const pdf = new Blob(["%PDF-1.7 ..."]);
  await assert.rejects(checkUpload(pdf, "image"));
  assert.equal((await checkUpload(pdf, "image-or-pdf")).ext, "pdf");
  await assert.rejects(checkUpload(new Blob([]), "image"));
});

test("API validation: oversized or malformed bodies are refused", () => {
  assert.equal(schemas.aiSearch.safeParse({ query: "x".repeat(501) }).success, false);
  assert.equal(schemas.aiSearch.safeParse({ query: "plombier" }).success, true);
  assert.equal(schemas.pushEvent.safeParse({ type: "booking_created", id: "not-a-uuid" }).success, false);
  assert.equal(schemas.clientError.safeParse({ kind: "other", name: "", message: "", stack: "", route: "app" }).success, false);
  assert.equal(imageMagicMatches(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]).toString("base64")), true);
  assert.equal(imageMagicMatches(Buffer.from("<svg onload=alert(1)>").toString("base64")), false);
});

test("error reports: personal data and secrets are scrubbed", () => {
  // Fake credentials, assembled at runtime so secret scanners don't flag this file.
  const fakeJwt = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NSJ9", "c2lnbmF0dXJlc2lnbmF0dXJl"].join(".");
  const fakeKey = ["sb", "secret", "abcdefghijklmnop"].join("_");
  const raw = "Failed for jane.doe@example.com +237 6 99 88 77 66 id 0c2b7a1e-1111-4abc-8def-123456789abc " +
    "token=abcDEF123 at https://www.onevillage.site/console/s3cr3t-path?code=999 " +
    `${fakeJwt} ${fakeKey}`;
  const out = scrubText(raw);
  for (const leak of ["jane.doe", "99 88", "0c2b7a1e", "abcDEF123", "s3cr3t", "999", "eyJhbGci", "sb_secret_abc"]) {
    assert.ok(!out.includes(leak), `leaked ${leak}: ${out}`);
  }
  assert.ok(scrubText("x".repeat(900)).length <= 500);
  assert.equal(routeName("/console/some-secret"), "other");
  assert.equal(routeName("/pro/abc"), "pro");
  assert.equal(routeName("/"), "app");
});
