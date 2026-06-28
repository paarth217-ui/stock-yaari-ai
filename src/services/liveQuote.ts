export type LiveQuote = {
  symbol: string;
  price: number;
  asOf: string;
  provider: "Yahoo Finance";
};

export function normalizeNseSymbol(symbol: string): string {
  const normalized = symbol.trim().toUpperCase();
  if (!/^[A-Z0-9&.-]{1,20}$/.test(normalized)) throw new Error("Invalid stock symbol");
  return normalized.endsWith(".NS") || normalized.endsWith(".BO") ? normalized : `${normalized}.NS`;
}

export async function fetchLiveQuote(symbol: string): Promise<LiveQuote> {
  const ticker = normalizeNseSymbol(symbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1d&interval=1m`;
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": "Mozilla/5.0" }
      });
      if (!response.ok) throw new Error(`Yahoo Finance returned ${response.status}`);
      const payload = await response.json() as any;
      const result = payload?.chart?.result?.[0];
      const closes = result?.indicators?.quote?.[0]?.close || [];
      const lastClose = [...closes].reverse().find(value => Number.isFinite(value));
      const price = Number(result?.meta?.regularMarketPrice ?? lastClose);
      const marketTime = Number(result?.meta?.regularMarketTime);
      if (!Number.isFinite(price) || price <= 0) throw new Error("Live quote unavailable");
      if (!Number.isFinite(marketTime) || marketTime <= 0) throw new Error("Live quote timestamp unavailable");
      return {
        symbol: ticker.replace(/\.(NS|BO)$/i, ""),
        price,
        asOf: new Date(marketTime * 1000).toISOString(),
        provider: "Yahoo Finance"
      };
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 800 * (attempt + 1)));
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error(lastError instanceof Error ? lastError.message : "Live quote unavailable");
}
