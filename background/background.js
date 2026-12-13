"use strict";

import { createHistoryService } from "./history-service.js";
import { createMessageHandler } from "./message-handler.js";
import { createQuickActions } from "./quick-actions.js";
import { createRequestManager } from "./request-manager.js";
import { createWatchdogService } from "./watchdog-service.js";
import { createWebhookService } from "./webhook-service.js";
import { createIntelligenceEngine } from "../modules/intelligence/engine.js";
import { createDefaultProviders } from "../modules/intelligence/providers/index.js";
import { lookupAddresses } from "../modules/ip/lookup.js";
import { intelligenceProviderIds } from "../modules/settings/preferences.js";
import { readPreferences } from "../modules/settings/store.js";
import { createIntelligenceStorage } from "../modules/storage/intelligence.js";
import { createStorage } from "../modules/storage/storage.js";
import { createNetwork } from "../modules/utils/network.js";

const api = globalThis.browser ?? globalThis.chrome;

if (!api?.runtime?.onMessage?.addListener || !api?.storage?.local) {
  throw new Error("My IP: required WebExtension APIs are unavailable.");
}

const network = createNetwork();
const onStorageError = (error) => console.warn("My IP: storage error", error);
const storage = createStorage({
  area: api.storage.local,
  onError: onStorageError
});
const intelligenceStorage = createIntelligenceStorage({
  area: api.storage.local,
  onError: onStorageError
});
const intelligence = createIntelligenceEngine({
  storage: intelligenceStorage,
  providers: createDefaultProviders({ network }),
  providerFilter: async () => {
    const preferences = await readPreferences({
      area: api.storage.local,
      onError: onStorageError
    });
    return intelligenceProviderIds(preferences.intelligenceProvider);
  }
});
const manager = createRequestManager({
  storage,
  intelligence,
  lookup: ({ now } = {}) => lookupAddresses({ network, now })
});
const watchdog = createWatchdogService({
  area: api.storage.local,
  api,
  onError: (error) => console.warn("My IP: watchdog error", error)
});
const webhook = createWebhookService({
  area: api.storage.local,
  api,
  onError: () => console.warn("My IP: webhook delivery failed")
});

const historyService = createHistoryService({
  area: api.storage.local,
  getResult: async (options) => {
    const output = await manager.getResult(options);
    return watchdog.observe(output, options);
  },
  api,
  onError: onStorageError,
  onIpChange: (event) => webhook.onIpChange(event)
});
historyService.install();

const quickActions = createQuickActions({
  api,
  area: api.storage.local,
  getResult: historyService.getResult,
  onError: (error) => console.warn("My IP: quick action failed", error)
});
quickActions.install();
void historyService.init().catch((error) => {
  console.warn("My IP: history initialization failed", error);
});

api.runtime.onMessage.addListener(
  createMessageHandler({
    getResult: historyService.getResult,
    history: historyService,
    webhook,
    runtimeId: api.runtime.id,
    logger: (error) => console.error("My IP: message handling failed", error)
  })
);
