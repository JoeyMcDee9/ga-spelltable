// Archived Historia signaling relay on Cloudflare Workers (the room rules are in hub.mjs).
//
//   GET /health → "ok"      WebSocket at /ws
//
// Every connection goes to one Durable Object, so everyone shares one lobby and room table,
// as with the Node server. Deploy with `npx wrangler deploy` in server/ (see wrangler.toml).
import { DurableObject } from 'cloudflare:workers';
import { createHub, TICK_MS } from './hub.mjs';

export default {
  /** @param {Request} req */
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname === '/health') return new Response('ok', { headers: { 'content-type': 'text/plain' } });
    if (pathname !== '/ws') return new Response('Not found', { status: 404 });
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    return env.HUB.get(env.HUB.idFromName('global')).fetch(req);
  },
};

/** Holds the hub. It stays in memory while anyone is connected; when nobody is, it can go. */
export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.hub = createHub();
    this.timer = null;
  }

  /** @param {Request} req */
  async fetch(req) {
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const conn = this.hub.connect(
      {
        send: (text) => server.send(text),
        close: (code, reason) => server.close(code, reason),
      },
      req.headers.get('CF-Connecting-IP') ?? '',
    );
    if (!conn) {
      server.close(1013, 'busy');
      return new Response(null, { status: 101, webSocket: client });
    }
    server.addEventListener('message', (e) => conn.message(typeof e.data === 'string' ? e.data : null));
    const closed = () => {
      conn.close();
      try {
        server.close(1000, 'bye');
      } catch {
        /* already closed */
      }
    };
    server.addEventListener('close', closed);
    server.addEventListener('error', closed);
    this.timer ??= setInterval(() => this.hub.tick(), TICK_MS);
    return new Response(null, { status: 101, webSocket: client });
  }
}
