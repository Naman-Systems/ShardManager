import type { Entry } from "./shardNode.js";

export interface NodeInfo {
  id: string;
  host: string;
  port: number;
}

/**
 * How the coordinator reaches a shard node. Kept as an interface so the
 * coordinator can be exercised against real HTTP nodes or an in-memory
 * fake, without changing any of its logic.
 */
export interface NodeClient {
  get(node: NodeInfo, key: string): Promise<string | null>;
  put(node: NodeInfo, key: string, value: string): Promise<void>;
  del(node: NodeInfo, key: string): Promise<void>;
  entries(node: NodeInfo): Promise<Entry[]>;
}

function baseUrl(node: NodeInfo): string {
  return `http://${node.host}:${node.port}`;
}

function keyUrl(node: NodeInfo, key: string): string {
  return `${baseUrl(node)}/kv/${encodeURIComponent(key)}`;
}

/** Talks to a real ShardNode HTTP server. */
export class HttpNodeClient implements NodeClient {
  async get(node: NodeInfo, key: string): Promise<string | null> {
    const res = await fetch(keyUrl(node, key));
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new Error(`get ${key} on ${node.id} failed: ${res.status}`);
    }
    return res.text();
  }

  async put(node: NodeInfo, key: string, value: string): Promise<void> {
    const res = await fetch(keyUrl(node, key), { method: "PUT", body: value });
    if (!res.ok) {
      throw new Error(`put ${key} on ${node.id} failed: ${res.status}`);
    }
  }

  async del(node: NodeInfo, key: string): Promise<void> {
    const res = await fetch(keyUrl(node, key), { method: "DELETE" });
    if (!res.ok) {
      throw new Error(`delete ${key} on ${node.id} failed: ${res.status}`);
    }
  }

  async entries(node: NodeInfo): Promise<Entry[]> {
    const res = await fetch(`${baseUrl(node)}/entries`);
    if (!res.ok) {
      throw new Error(`entries on ${node.id} failed: ${res.status}`);
    }
    return (await res.json()) as Entry[];
  }
}
