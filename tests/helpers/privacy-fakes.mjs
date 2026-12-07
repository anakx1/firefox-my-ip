export function fakeResponse(body = "", { status = 200 } = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const bytes = new TextEncoder().encode(text);

  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => text,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  };
}

export function emptyResponse({ status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => "",
    arrayBuffer: async () => new ArrayBuffer(0)
  };
}

export function fakeStorageArea(initial = {}) {
  const store = new Map(Object.entries(initial));

  return {
    async get(key) {
      if (key === null || key === undefined) return Object.fromEntries(store);
      return store.has(key) ? { [key]: store.get(key) } : {};
    },
    async set(values) {
      for (const [key, value] of Object.entries(values)) store.set(key, value);
    },
    async remove(key) {
      store.delete(key);
    },
    snapshot() {
      return Object.fromEntries(store);
    }
  };
}

export function fakeRtcFactory({
  candidates = [],
  complete = true,
  neverComplete = false,
  hangSetLocalDescription = false,
  fail = null
} = {}) {
  const calls = [];

  function factory(config) {
    const pc = {
      config,
      iceGatheringState: "new",
      signalingState: "stable",
      closed: false,
      createDataChannel() {
        this.dataChannelCreated = true;
      },
      async createOffer() {
        return { type: "offer", sdp: "v=0\r\n" };
      },
      async setLocalDescription() {
        if (fail) throw fail;
        if (hangSetLocalDescription) return new Promise(() => {});
        if (neverComplete) return;
        this.iceGatheringState = "gathering";
        queueMicrotask(() => {
          for (const candidate of candidates) {
            this.onicecandidate?.({ candidate });
          }
          if (complete) this.onicecandidate?.({ candidate: null });
          this.iceGatheringState = "complete";
          this.onicegatheringstatechange?.();
        });
      },
      close() {
        this.closed = true;
        this.closeCalls = (this.closeCalls ?? 0) + 1;
      }
    };
    calls.push(pc);
    return pc;
  }

  factory.calls = calls;
  return factory;
}
