import { HashRing } from "../ring/consistentHash.js";
import type { NodeClient, NodeInfo } from "../node/nodeClient.js";
import { Resharder, type Move, type OwnedEntry } from "./resharder.js";

/**
 * The only component that knows the whole cluster: which nodes exist, where
 * they live, and — through the ring — which node owns which key. It routes
 * a key to its owning node and drives re-sharding when membership changes.
 * A shard node never talks to another shard node; everything cross-node
 * goes through here.
 */
export class Coordinator {
  private ring: HashRing;
  private readonly registry = new Map<string, NodeInfo>();
  private readonly resharder: Resharder;

  constructor(
    private readonly client: NodeClient,
    private readonly virtualNodes = 100,
  ) {
    this.ring = new HashRing(virtualNodes);
    this.resharder = new Resharder(client);
  }

  /** The node that currently owns a key. */
  nodeFor(key: string): NodeInfo {
    const id = this.ring.get(key);
    if (id === null) {
      throw new Error("no nodes in the ring");
    }
    const node = this.registry.get(id);
    if (!node) {
      throw new Error(`ring points to unknown node ${id}`);
    }
    return node;
  }

  nodes(): NodeInfo[] {
    return [...this.registry.values()];
  }

  /**
   * Adds a node and rebalances. The new node is registered up front so its
   * data can be written, but routing keeps using the old ring until every
   * moved key has landed on it — then the new ring is committed.
   */
  async addNode(node: NodeInfo): Promise<Move[]> {
    this.registry.set(node.id, node);
    const nextRing = HashRing.from(this.registry.keys(), this.virtualNodes);
    const entries = await this.collectEntries();
    return this.resharder.migrate(
      entries,
      this.registry,
      (key) => this.ownerOn(nextRing, key),
      () => {
        this.ring = nextRing;
      },
    );
  }

  /**
   * Removes a node, moving its keys onto the remaining nodes first so none
   * are lost. The node is dropped from the registry only after its data has
   * been migrated away.
   */
  async removeNode(id: string): Promise<Move[]> {
    const remaining = [...this.registry.keys()].filter((k) => k !== id);
    const entries = await this.collectEntries();
    if (remaining.length === 0 && entries.length > 0) {
      throw new Error("cannot remove the last node while it still holds keys");
    }
    const nextRing = HashRing.from(remaining, this.virtualNodes);
    const moves = await this.resharder.migrate(
      entries,
      this.registry,
      (key) => this.ownerOn(nextRing, key),
      () => {
        this.ring = nextRing;
      },
    );
    this.registry.delete(id);
    return moves;
  }

  private ownerOn(ring: HashRing, key: string): string {
    const id = ring.get(key);
    if (id === null) {
      throw new Error(`no owner for key ${key} on the new ring`);
    }
    return id;
  }

  private async collectEntries(): Promise<OwnedEntry[]> {
    const all: OwnedEntry[] = [];
    for (const [id, node] of this.registry) {
      const entries = await this.client.entries(node);
      for (const entry of entries) {
        all.push({ nodeId: id, key: entry.key, value: entry.value });
      }
    }
    return all;
  }
}
