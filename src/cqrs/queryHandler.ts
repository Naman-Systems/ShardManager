import type { Coordinator } from "../coordinator/coordinator.js";
import type { NodeClient } from "../node/nodeClient.js";

/**
 * The read side of the store: GET only. It resolves the owning node through
 * the coordinator and reads from it. There is deliberately no put or delete
 * here — the query path must never mutate anything. If read replicas per
 * shard are added later, this is the one place that would learn to prefer a
 * replica; the write side wouldn't change.
 */
export class QueryHandler {
  constructor(
    private readonly coordinator: Coordinator,
    private readonly client: NodeClient,
  ) {}

  async get(key: string): Promise<string | null> {
    const node = this.coordinator.nodeFor(key);
    return this.client.get(node, key);
  }
}
