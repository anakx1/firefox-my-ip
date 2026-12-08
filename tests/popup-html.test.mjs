import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "popup/popup.html"), "utf8");
const js = readFileSync(join(root, "popup/popup.js"), "utf8");
const css = readFileSync(join(root, "popup/popup.css"), "utf8");

test("the dashboard exposes the required sections", () => {
  for (const title of ["Network Identity", "Location", "Network Provider", "Information"]) {
    assert.match(html, new RegExp(`<h2[^>]*>${title}</h2>`));
  }
});

test("the IPv6 row is always present and not hidden by default", () => {
  assert.match(html, /<span class="label">IPv6<\/span>/);
  assert.match(html, /id="ipv6"/);
  assert.doesNotMatch(html, /id="ipv6-row"/);
  assert.doesNotMatch(
    html,
    /<div[^>]*class="row"[^>]*hidden[^>]*>[\s\S]*?<span class="label">IPv6<\/span>/
  );
});

test("every element id referenced by popup.js exists", () => {
  const ids = [...js.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
  assert.ok(ids.length > 20);

  for (const id of ids) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
});

test("copy actions exist for IPv4, IPv6, ISP, ASN and the report", () => {
  for (const id of ["copy-ipv4", "copy-ipv6", "copy-isp", "copy-asn", "copy-report"]) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
});

test("the popup links to the dedicated diagnostics, privacy, history and tools pages", () => {
  assert.match(html, /id="diagnostics"/);
  assert.match(html, /href="\.\.\/diagnostics\/diagnostics\.html"/);
  assert.match(html, /id="privacy"/);
  assert.match(html, /href="\.\.\/privacy\/privacy\.html"/);
  assert.match(html, /id="history"/);
  assert.match(html, /href="\.\.\/history\/history\.html"/);
  assert.match(html, /id="tools"/);
  assert.match(html, /href="\.\.\/network-tools\/network-tools\.html"/);
  assert.match(html, /class="diagnostics"/);
  assert.match(html, /target="_blank"/);
  assert.match(js, /api\.tabs\.create/);
  assert.match(js, /network-tools\/network-tools\.html/);
});

test("the popup stays scrollable at the intended width", () => {
  assert.match(css, /width:\s*380px/);
  assert.match(css, /overflow-y:\s*auto/);
  assert.match(html, /<script type="module" src="popup\.js"><\/script>/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/);
});
