export function okResponse({ status = 200, body = "{}", headers = {} } = {}) {
  const bytes =
    typeof body === "string"
      ? new TextEncoder().encode(body)
      : body instanceof Uint8Array
        ? body
        : new Uint8Array(0);

  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        return headers[String(name).toLowerCase()] ?? null;
      }
    },
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  };
}

export function errorResponse(status) {
  return {
    ok: false,
    status,
    headers: { get: () => null },
    arrayBuffer: async () => new ArrayBuffer(0)
  };
}

export function streamResponse({ chunks, contentLength = null, onRead } = {}) {
  const parts = chunks ?? [];
  let index = 0;

  return {
    ok: true,
    status: 200,
    headers: {
      get(name) {
        if (String(name).toLowerCase() === "content-length" && contentLength !== null) {
          return String(contentLength);
        }
        return null;
      }
    },
    body: {
      getReader() {
        return {
          async read() {
            await onRead?.(index);
            if (index >= parts.length) return { done: true, value: undefined };
            const value = parts[index];
            index += 1;
            return { done: false, value };
          }
        };
      }
    }
  };
}

export function fakeXhrFactory(options = {}) {
  const calls = [];

  function factory() {
    const xhr = {
      status: options.status ?? 200,
      upload: options.noUpload ? null : {},
      method: null,
      url: null,
      payload: null,
      aborted: false,
      open(method, url) {
        this.method = method;
        this.url = url;
      },
      setRequestHeader(name, value) {
        this.headers = { ...(this.headers ?? {}), [name]: value };
      },
      send(payload) {
        this.payload = payload;
        this.sentBytes = payload?.byteLength ?? 0;
        if (options.auto === false) {
          for (const loaded of options.progress ?? []) {
            this.upload?.onprogress?.({ loaded });
          }
          return;
        }

        queueMicrotask(() => {
          const progress = options.progress ?? [this.sentBytes];
          for (const loaded of progress) {
            this.upload?.onprogress?.({ loaded });
          }

          if (options.timeout) {
            this.ontimeout?.();
            return;
          }
          if (options.fail) {
            this.onerror?.();
            return;
          }
          this.status = options.status ?? 200;
          this.onload?.();
        });
      },
      abort() {
        this.aborted = true;
        this.onabort?.();
      }
    };

    calls.push(xhr);
    return xhr;
  }

  factory.calls = calls;
  return factory;
}
