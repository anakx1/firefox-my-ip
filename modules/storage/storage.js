"use strict";

import {
  CACHE_KEY,
  LEGACY_CACHE_KEY,
  fromLegacyCache,
  normalizeCacheEntry
} from "./cache.js";

/**
 * Safe wrapper around `browser.storage.local`.
 *
 * Storage failures are non-fatal: a read failure behaves like an empty cache,
 * and a write failure never discards a successfully resolved IP. The area is
 * injected so the module can be tested without a browser.
 */
export function createStorage({ area, now = Date.now, onError = () => {} } = {}) {
  if (!area || typeof area.get !== "function" || typeof area.set !== "function") {
    throw new TypeError("createStorage requires a storage area with get/set");
  }

  return {
    async readCache() {
      try {
        const data = await area.get([CACHE_KEY, LEGACY_CACHE_KEY]);
        const nowMs = now();

        const current = normalizeCacheEntry(data?.[CACHE_KEY], nowMs);
        if (current) return current;

        return fromLegacyCache(data?.[LEGACY_CACHE_KEY], nowMs);
      } catch (error) {
        onError(error);
        return null;
      }
    },

    async writeCache(entry) {
      try {
        await area.set({ [CACHE_KEY]: entry });
      } catch (error) {
        onError(error);
        return false;
      }

      // Best-effort cleanup of the v1 key after the v2 entry is safely stored.
      if (typeof area.remove === "function") {
        try {
          await area.remove(LEGACY_CACHE_KEY);
        } catch (error) {
          onError(error);
        }
      }

      return true;
    },

    async clearCache() {
      try {
        if (typeof area.remove === "function") {
          await area.remove([CACHE_KEY, LEGACY_CACHE_KEY]);
        } else {
          await area.set({ [CACHE_KEY]: null, [LEGACY_CACHE_KEY]: null });
        }
        return true;
      } catch (error) {
        onError(error);
        return false;
      }
    }
  };
}
