import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const sourceUrl = new URL("../src/worker.js", import.meta.url);
const source = readFileSync(sourceUrl, "utf8");

assert.match(
  source,
  /const SAFE = \/\^\[a-z0-9_-\]\{1,40\}\$\/;/,
  "worker SAFE regex must allow underscore and keep the 40-character limit",
);

const dir = mkdtempSync(join(tmpdir(), "utm-sanitizer-"));
const compiled = join(dir, "worker.mjs");
writeFileSync(compiled, source);

let worker;
try {
  worker = (await import(pathToFileURL(compiled).href)).default;
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const CHECKOUT =
  "https://myfreedomtracker.lemonsqueezy.com/checkout/buy/b5c94c88-7001-4b82-ab40-a8d8d448f067";

async function buy(campaign) {
  let recorded = null;
  const env = {
    FT_EVENTS: {
      writeDataPoint(point) {
        recorded = point;
      },
    },
  };
  const requestUrl =
    "https://myfreedomtracker.com/buy?utm_campaign=" +
    encodeURIComponent(campaign);
  const response = await worker.fetch(new Request(requestUrl), env);
  const location = response.headers.get("Location");
  const params = new URL(location).searchParams;
  return {
    status: response.status,
    location,
    campaign: params.get("checkout[custom][utm_campaign]"),
    recorded: recorded && recorded.blobs ? recorded.blobs[3] : null,
  };
}

const kept = ["yt_channel", "x_profile", "a-b_c", "a".repeat(39) + "_"];
for (const value of kept) {
  const got = await buy(value);
  assert.equal(got.status, 302, value);
  assert.equal(got.campaign, value, value);
  assert.equal(got.recorded, value, value);
  assert.ok(got.location.startsWith(CHECKOUT), value);
}

const lowered = await buy("YT_CHANNEL");
assert.equal(lowered.campaign, "yt_channel");
assert.equal(lowered.recorded, "yt_channel");

const dropped = ["a".repeat(41), "has<tag", "has space", "has.dot"];
for (const value of dropped) {
  const got = await buy(value);
  assert.equal(got.status, 302, value);
  assert.equal(got.campaign, null, value);
  assert.equal(got.recorded, "", value);
  assert.equal(got.location, CHECKOUT, value);
}

const trimmed = [
  ["dot-check.", "dot-check"],
  ["x_profile),", "x_profile"],
  ["go_live_check?!", "go_live_check"],
  ["a".repeat(40) + ".", "a".repeat(40)],
];
for (const [raw, want] of trimmed) {
  const got = await buy(raw);
  assert.equal(got.status, 302, raw);
  assert.equal(got.campaign, want, raw);
  assert.equal(got.recorded, want, raw);
  assert.ok(got.location.startsWith(CHECKOUT), raw);
}

const stillDropped = ["...", "a.b", "a".repeat(41) + "."];
for (const value of stillDropped) {
  const got = await buy(value);
  assert.equal(got.status, 302, value);
  assert.equal(got.campaign, null, value);
  assert.equal(got.recorded, "", value);
  assert.equal(got.location, CHECKOUT, value);
}

console.log("utm sanitizer tests passed");
