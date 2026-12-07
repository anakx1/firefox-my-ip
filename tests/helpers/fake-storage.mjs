export function createFakeArea(initial = {}) {
  const data = new Map(
    Object.entries(initial).map(([key, value]) => [key, structuredClone(value)])
  );

  const area = {
    data,
    getCalls: 0,
    setCalls: 0,
    removeCalls: 0,
    failGet: null,
    failSet: null,
    failRemove: null,

    async get(keys) {
      area.getCalls += 1;
      if (area.failGet) throw area.failGet;

      if (keys === null || keys === undefined) {
        return structuredClone(Object.fromEntries(data));
      }

      const output = {};
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        if (data.has(key)) output[key] = structuredClone(data.get(key));
      }
      return output;
    },

    async set(items) {
      area.setCalls += 1;
      if (area.failSet) throw area.failSet;
      for (const [key, value] of Object.entries(items)) {
        data.set(key, structuredClone(value));
      }
    },

    async remove(keys) {
      area.removeCalls += 1;
      if (area.failRemove) throw area.failRemove;
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        data.delete(key);
      }
    }
  };

  return area;
}
