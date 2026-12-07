import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  createDefaultProviders,
  createIpqueryProvider,
  createIpwhoisProvider,
  ipqueryUrl,
  ipwhoisUrl
} from "../modules/intelligence/providers/index.js";
import { AppError, ErrorCode } from "../modules/utils/errors.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (name) =>
  JSON.parse(readFileSync(join(root, "tests/fixtures", name), "utf8"));

test("IPWhois provider requests only display fields and normalizes the response", async () => {
  const calls = [];
  const network = {
    async getJson(url, options) {
      calls.push({ url, options });
      return fixture("ipwhois-ipv4.json");
    }
  };

  const provider = createIpwhoisProvider({ network });
  const data = await provider.lookup("1.1.1.1", { timeoutMs: 1_234 });

  assert.equal(provider.id, "ipwhois");
  assert.equal(provider.name, "IPWhois");
  assert.equal(provider.homepage, "https://ipwho.is");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, ipwhoisUrl("1.1.1.1"));
  assert.match(calls[0].url, /fields=/);
  assert.match(calls[0].url, /postal/);
  assert.deepEqual(calls[0].options, { timeout: 1_234 });
  assert.equal(data.city, "Brisbane");
  assert.equal(data.asn, "AS13335");
});

test("IPWhois provider handles IPv6 responses", async () => {
  const network = {
    async getJson(url) {
      assert.equal(url, ipwhoisUrl("2001:4860:4860::8888"));
      return fixture("ipwhois-ipv6.json");
    }
  };

  const provider = createIpwhoisProvider({ network });
  const data = await provider.lookup("2001:4860:4860::8888");

  assert.equal(data.countryCode, "US");
  assert.equal(data.city, "San Francisco");
});

test("IPQuery provider normalizes its real response shape", async () => {
  const network = {
    async getJson(url, options) {
      assert.equal(url, ipqueryUrl("1.1.1.1"));
      assert.deepEqual(options, { timeout: 6_000 });
      return fixture("ipquery-ipv4.json");
    }
  };

  const provider = createIpqueryProvider({ network });
  const data = await provider.lookup("1.1.1.1");

  assert.equal(provider.id, "ipquery");
  assert.equal(provider.name, "IPQuery");
  assert.equal(data.regionCode, null);
  assert.equal(data.postalCode, null);
  assert.equal(data.asn, "AS13335");
});

test("provider errors propagate to the engine unchanged", async () => {
  const expected = new AppError(ErrorCode.TIMEOUT);
  const network = {
    async getJson() {
      throw expected;
    }
  };

  const provider = createIpwhoisProvider({ network });
  await assert.rejects(provider.lookup("1.1.1.1"), (error) => error === expected);
});

test("providers reject invalid addresses before making a request", async () => {
  let calls = 0;
  const network = {
    async getJson() {
      calls += 1;
      return {};
    }
  };

  await assert.rejects(
    createIpwhoisProvider({ network }).lookup("999.1.1.1"),
    (error) => error.code === ErrorCode.INVALID_IP
  );
  await assert.rejects(
    createIpqueryProvider({ network }).lookup("not an ip"),
    (error) => error.code === ErrorCode.INVALID_IP
  );
  assert.equal(calls, 0);
});

test("default provider order prefers IPWhois then IPQuery", () => {
  const network = { async getJson() {} };
  const providers = createDefaultProviders({ network });

  assert.deepEqual(
    providers.map((provider) => provider.id),
    ["ipwhois", "ipquery"]
  );
});

test("provider factories validate their network dependency", () => {
  assert.throws(() => createIpwhoisProvider({}), TypeError);
  assert.throws(() => createIpqueryProvider({ network: {} }), TypeError);
});
