export function createClock(start = 1_000_000) {
  let current = start;

  const now = () => current;
  now.set = (value) => {
    current = value;
  };
  now.advance = (ms) => {
    current += ms;
  };
  now.value = () => current;

  return now;
}

export function makeAttempt({
  ipv4 = null,
  ipv6 = null,
  errors = { ipv4: null, ipv6: null },
  startedAt = 1_000_000,
  completedAt = 1_000_000
} = {}) {
  const errorCount = (errors.ipv4 ? 1 : 0) + (errors.ipv6 ? 1 : 0);
  const status =
    !ipv4 && !ipv6 ? "error" : errorCount === 0 ? "ok" : errorCount === 1 ? "partial" : "error";

  return { ipv4, ipv6, status, errors, startedAt, completedAt };
}
