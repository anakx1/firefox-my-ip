"use strict";

import { createIpqueryProvider } from "./ipquery.js";
import { createIpwhoisProvider } from "./ipwhois.js";

export { IPQUERY_PROVIDER, createIpqueryProvider, ipqueryUrl } from "./ipquery.js";
export { IPWHOIS_PROVIDER, createIpwhoisProvider, ipwhoisUrl } from "./ipwhois.js";

/**
 * Default provider order: IPWhois first, IPQuery as the fallback. Providers are
 * independent; adding another one only requires appending it here.
 */
export function createDefaultProviders({ network } = {}) {
  return [createIpwhoisProvider({ network }), createIpqueryProvider({ network })];
}
