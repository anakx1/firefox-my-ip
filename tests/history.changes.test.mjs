import test from "node:test";
import assert from "node:assert/strict";

import {
  compareObservations,
  deriveChangeStatus,
  normalizeChanges
} from "../modules/history/changes.js";
import { CHANGE_STATUS } from "../modules/history/constants.js";

const base = {
  ipv4: "203.0.113.7",
  ipv6: "2001:db8::1",
  isp: "Example ISP",
  asn: "AS64500"
};

test("the first observation is initial and records every available field", () => {
  const result = compareObservations(null, base);

  assert.equal(result.initial, true);
  assert.equal(result.changed, true);
  assert.equal(result.changeStatus, CHANGE_STATUS.INITIAL);
  assert.deepEqual(result.changes, {
    ipv4: "added",
    ipv6: "added",
    isp: "added",
    asn: "added"
  });
});

test("identical observations are unchanged and produce no record-worthy diff", () => {
  const result = compareObservations(base, { ...base });

  assert.equal(result.initial, false);
  assert.equal(result.changed, false);
  assert.equal(result.changeStatus, CHANGE_STATUS.UNCHANGED);
  assert.deepEqual(result.summary, []);
});

test("IPv4, IPv6 and simultaneous changes are distinguished", () => {
  const ipv4 = compareObservations(base, { ...base, ipv4: "203.0.113.8" });
  assert.equal(ipv4.changeStatus, CHANGE_STATUS.IPV4_CHANGED);
  assert.match(ipv4.summary.join(" "), /203\.0\.113\.7 → 203\.0\.113\.8/);

  const ipv6 = compareObservations(base, { ...base, ipv6: "2001:db8::2" });
  assert.equal(ipv6.changeStatus, CHANGE_STATUS.IPV6_CHANGED);

  const both = compareObservations(base, {
    ...base,
    ipv4: "203.0.113.8",
    ipv6: "2001:db8::2"
  });
  assert.equal(both.changeStatus, CHANGE_STATUS.IP_BOTH_CHANGED);
});

test("equivalent IPv6 spellings do not create a false change", () => {
  const result = compareObservations(
    { ...base, ipv6: "2001:0DB8:0:0:0:0:0:1" },
    { ...base, ipv6: "2001:db8::1" }
  );

  assert.equal(result.changes.ipv6, "unchanged");
  assert.equal(result.changed, false);
});

test("ISP and ASN changes are detected independently", () => {
  const isp = compareObservations(base, { ...base, isp: "New ISP" });
  assert.equal(isp.changeStatus, CHANGE_STATUS.ISP_CHANGED);
  assert.equal(isp.changes.asn, "unchanged");

  const asn = compareObservations(base, { ...base, asn: "AS64501" });
  assert.equal(asn.changeStatus, CHANGE_STATUS.ASN_CHANGED);

  const multiple = compareObservations(base, {
    ...base,
    ipv4: "203.0.113.8",
    isp: "New ISP"
  });
  assert.equal(multiple.changeStatus, CHANGE_STATUS.MULTIPLE_CHANGES);
});

test("a missing provider value is not treated as a removal", () => {
  const result = compareObservations(base, { ...base, isp: null, asn: null });
  assert.equal(result.changes.isp, "unchanged");
  assert.equal(result.changes.asn, "unchanged");
  assert.equal(result.changed, false);
});

test("a provider value becoming known is recorded but is not a change notification", () => {
  const result = compareObservations(
    { ...base, isp: null, asn: null },
    { ...base, isp: "Example ISP", asn: "AS64500" }
  );

  assert.equal(result.changes.isp, "added");
  assert.equal(result.changes.asn, "added");
  assert.equal(result.changeStatus, CHANGE_STATUS.MULTIPLE_CHANGES);
  assert.equal(result.changed, true);
});

test("IPv4 disappearing and IPv6 appearing have explicit availability statuses", () => {
  const ipv4Gone = compareObservations(base, { ...base, ipv4: null });
  assert.equal(ipv4Gone.changeStatus, CHANGE_STATUS.IPV4_UNAVAILABLE);

  const ipv6Added = compareObservations(
    { ...base, ipv6: null },
    { ...base, ipv6: "2001:db8::1" }
  );
  assert.equal(ipv6Added.changeStatus, CHANGE_STATUS.IPV6_AVAILABLE);

  const ipv6Gone = compareObservations(base, { ...base, ipv6: null });
  assert.equal(ipv6Gone.changeStatus, CHANGE_STATUS.IPV6_UNAVAILABLE);
});

test("normalizeChanges rejects unknown values and defaults to unchanged", () => {
  assert.deepEqual(normalizeChanges({ ipv4: "bogus", ipv6: "added", isp: "removed" }), {
    ipv4: "unchanged",
    ipv6: "added",
    isp: "unchanged",
    asn: "unchanged"
  });
});

test("deriveChangeStatus can label initial and unchanged rows", () => {
  assert.equal(
    deriveChangeStatus({ ipv4: "unchanged", ipv6: "unchanged", isp: "unchanged", asn: "unchanged" }, { initial: true }),
    CHANGE_STATUS.INITIAL
  );
  assert.equal(
    deriveChangeStatus({ ipv4: "unchanged", ipv6: "unchanged", isp: "unchanged", asn: "unchanged" }),
    CHANGE_STATUS.UNCHANGED
  );
});
