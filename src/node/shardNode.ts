import http from "node:http";
import { AddressInfo } from "node:net";

export interface Entry {
  key: string;
  value: string;
}

/**
 * A single shard: an in-memory key/value store behind a tiny HTTP server.
 * It knows nothing about other nodes or the ring — it just serves get/set/
 * delete for the keys it has been given. All cross-node awareness lives in
 * the coordinator. Storage is in-memory and resets on restart, which is
 * enough for this project.
 *
 * The class doubles as its own API: the store methods are used directly in
 * tests, and the HTTP server exposes the same operations to the coordinator.
 */
export class ShardNode {
  private store = new Map<string, string>();
  private server: http.Server | null = null;

  constructor(
    public readonly id: string,
    private port = 0,
  ) {}

  set(key: string, value: string): void {
    this.store.set(key, value);
  }

  get(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  entries(): Entry[] {
    return [...this.store].map(([key, value]) => ({ key, value }));
  }

  get size(): number {
    return this.store.size;
  }

  /** Port the server is actually listening on (resolved after start). */
  get boundPort(): number {
    return this.port;
  }

  async start(): Promise<void> {
    if (this.server) {
      return;
    }
    const server = http.createServer((req, res) => this.handle(req, res));
    await new Promise<void>((resolve) => {
      server.listen(this.port, () => {
        this.port = (server.address() as AddressInfo).port;
        resolve();
      });
    });
    this.server = server;
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) {
      return;
    }
    this.server = null;
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = new URL(req.url ?? "/", "http://localhost");
    const method = req.method ?? "GET";

    if (method === "GET" && url.pathname === "/health") {
      return this.send(res, 200, "ok");
    }
    if (method === "GET" && url.pathname === "/entries") {
      return this.sendJson(res, 200, this.entries());
    }

    const keyMatch = url.pathname.match(/^\/kv\/(.+)$/);
    if (keyMatch) {
      const key = decodeURIComponent(keyMatch[1]);
      if (method === "GET") {
        const value = this.get(key);
        return value === null
          ? this.send(res, 404, "not found")
          : this.send(res, 200, value);
      }
      if (method === "PUT") {
        return this.readBody(req, (body) => {
          this.set(key, body);
          this.send(res, 204, "");
        });
      }
      if (method === "DELETE") {
        this.delete(key);
        return this.send(res, 204, "");
      }
    }

    this.send(res, 404, "not found");
  }

  private readBody(
    req: http.IncomingMessage,
    done: (body: string) => void,
  ): void {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => done(body));
  }

  private send(res: http.ServerResponse, status: number, body: string): void {
    res.writeHead(status, { "content-type": "text/plain" });
    res.end(body);
  }

  private sendJson(
    res: http.ServerResponse,
    status: number,
    body: unknown,
  ): void {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  }
}
