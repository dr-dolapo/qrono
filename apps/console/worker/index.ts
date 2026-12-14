interface Env {
  ASSETS: Fetcher;
  API: Fetcher;
}

/**
 * Sends http to https, serves the Console from static assets and forwards /api/console/* to the
 * qrono-api Worker through a service binding. Nothing else of the API is reachable from here.
 * Cloudflare Access sits in front of this Worker; the API checks its token itself too.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol === "http:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname.startsWith("/api/console/")) return env.API.fetch(request);
    if (url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    const res = await env.ASSETS.fetch(request);
    // Staff pages are never cached by the browser or shown inside another site.
    const headers = new Headers(res.headers);
    headers.set("X-Frame-Options", "DENY");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("X-Robots-Tag", "noindex, nofollow");
    if ((headers.get("Content-Type") ?? "").includes("text/html")) headers.set("Cache-Control", "no-store");
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  },
} satisfies ExportedHandler<Env>;
