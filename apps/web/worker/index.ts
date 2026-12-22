interface Env {
  ASSETS: Fetcher;
  API: Fetcher;
}

/**
 * Sends http to https, serves the React app from static assets and forwards /api/* (including the
 * live-event WebSocket) to the qrono-api Worker through a service binding.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Always use https. On plain http the browser drops the secure login cookie, so logging in
    // seems to do nothing. (Local development on localhost stays on http.)
    if (url.protocol === "http:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname.startsWith("/api/")) {
      return env.API.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
