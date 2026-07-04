import { ShardNode, type Entry } from "../src/node/shardNode.js";
import type { NodeClient, NodeInfo } from "../src/node/nodeClient.js";

/**
 * A NodeClient backed by in-process ShardNode instances instead of HTTP.
 * The coordinator can't tell the difference, so its routing and re-sharding
 * logic can be tested without opening any sockets.
 */
export class InMemoryNodeClient implements NodeClient {
  private readonly nodes = new Map<string, ShardNode>();

  register(node: ShardNode): NodeInfo {
    this.nodes.set(node.id, node);
    return { id: node.id, host: "memory", port: 0 };
  }

  private node(info: NodeInfo): ShardNode {
    const node = this.nodes.get(info.id);
    if (!node) {
      throw new Error(`no in-memory node registered for ${info.id}`);
    }
    return node;
  }

  async get(info: NodeInfo, key: string): Promise<string | null> {
    return this.node(info).get(key);
  }

  async put(info: NodeInfo, key: string, value: string): Promise<void> {
    this.node(info).set(key, value);
  }

  async del(info: NodeInfo, key: string): Promise<void> {
    this.node(info).delete(key);
  }

  async entries(info: NodeInfo): Promise<Entry[]> {
    return this.node(info).entries();
  }
}
