import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const serverPath = fileURLToPath(new URL("../../server.ts", import.meta.url));
const source = readFileSync(serverPath, "utf8");
const handlerStart = source.indexOf("const momentumStocksHandler = async");
const handlerEnd = source.indexOf("\nregisterMarketDataRoutes", handlerStart);

assert.notEqual(handlerStart, -1, "momentumStocksHandler must exist");
assert.notEqual(handlerEnd, -1, "momentumStocksHandler boundary must be detectable");

const handlerSource = source.slice(handlerStart, handlerEnd);

assert.doesNotMatch(
  handlerSource,
  /req\.query\.force|forceRefresh/,
  "public scanner requests must not control a cache-bypass flag"
);
assert.match(
  handlerSource,
  /const cachedScannerResult = readCache\(scannerResultCache, scannerCacheKey, SCANNER_RESULT_CACHE_TTL_MS\);/,
  "normal scanner requests must continue using the result cache"
);
assert.match(
  handlerSource,
  /let discoveryPackage = readCache\(discoveryCache, discoveryCacheKey, DISCOVERY_CACHE_TTL_MS\);/,
  "normal scanner requests must continue using the discovery cache"
);

console.log("momentum scanner public cache-bypass regression checks passed");
