// Cloudflare Worker for marketalışveriş.
// Only forwards product searches to the fixed Migros catalogue endpoint.
const ALLOWED_ORIGIN = "https://alorak.github.io";
const MIGROS_API =
  "https://www.migros.com.tr/rest/search/screens/products";

export default {
  async fetch(request) {
    const origin = request.headers.get("Origin");
    const cors = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Accept",
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Vary": "Origin",
      "X-Content-Type-Options": "nosniff"
    };

    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: cors });

    if (origin !== ALLOWED_ORIGIN) {
      return json({ error: "Origin not allowed" }, 403);
    }

    const url = new URL(request.url);

    if (url.pathname !== "/migros/search") {
      return json({ error: "Not found" }, 404);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (request.method !== "GET") {
      return json({ error: "Method not allowed" }, 405);
    }

    const query = url.searchParams.get("q")?.trim();

    if (!query || query.length > 180) {
      return json({ error: "Invalid query" }, 400);
    }

    const target = new URL(MIGROS_API);
    target.searchParams.set("q", query);
    target.searchParams.set("page", "1");
    target.searchParams.set("size", "20");

    try {
      const response = await fetch(target, {
        method: "GET",
        headers: { "Accept": "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(10000)
      });

      if (response.status >= 300 && response.status < 400) {
        return json({
          error: "Migros redirect",
          upstreamStatus: response.status
        }, 502);
      }

      if (!response.ok) {
        return json({
          error: "Migros upstream error",
          upstreamStatus: response.status
        }, response.status === 429 ? 429 : 502);
      }

      const contentType = response.headers.get("Content-Type") || "";

      if (!/application\/(?:[\w.+-]+\+)?json\b/i.test(contentType)) {
        return json({
          error: "Migros did not return JSON",
          upstreamStatus: response.status,
          contentType: contentType.slice(0, 120)
        }, 502);
      }

      let data;
      try {
        data = await response.json();
      } catch {
        return json({ error: "Invalid Migros JSON" }, 502);
      }

      if (!Array.isArray(data?.data?.searchInfo?.storeProductInfos)) {
        return json({ error: "Unexpected Migros response" }, 502);
      }

      return json(data);

    } catch (error) {
      return json({
        error: "Migros connection failed",
        message: String(error?.message || error).slice(0, 280)
      }, 502);
    }
  }
};
