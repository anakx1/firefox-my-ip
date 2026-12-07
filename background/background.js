"use strict";

import { createMessageHandler } from "./message-handler.js";
import { createRequestManager } from "./request-manager.js";
import { lookupAddresses } from "../modules/ip/lookup.js";
import { createStorage } from "../modules/storage/storage.js";
import { createNetwork } from "../modules/utils/network.js";

const api = globalThis.browser ?? globalThis.chrome;

if (!api?.runtime?.onMessage?.addListener || !api?.storage?.local) {
  throw new Error("My IP: required WebExtension APIs are unavailable.");
}

const network = createNetwork();
const storage = createStorage({
  area: api.storage.local,
  onError: (error) => console.warn("My IP: storage error", error)
});
const manager = createRequestManager({
  storage,
  lookup: ({ now } = {}) => lookupAddresses({ network, now })
});

api.runtime.onMessage.addListener(
  createMessageHandler({
    getResult: manager.getResult,
    runtimeId: api.runtime.id,
    logger: (error) => console.error("My IP: message handling failed", error)
  })
);
