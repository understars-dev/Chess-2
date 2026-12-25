export { ChessRoom } from "./room.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return Response.json({ ok: true, service: "chess-worker" });
    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("WebSocket upgrade required", { status: 426 });
      const id = env.ROOMS.idFromName("room-registry");
      try { return await env.ROOMS.get(id).fetch(request); }
      catch(error) { console.error("WebSocket room upgrade failed", error?.stack || error); return new Response("Room connection failed",{status:500}); }
    }
    return env.ASSETS.fetch(request);
  }
};
