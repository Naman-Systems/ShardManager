import type { Coordinator } from "../coordinator/coordinator.js";
import type { NodeClient } from "../node/nodeClient.js";

/**
 * The write side of the store: PUT and DELETE. Every command hits the
 * owning node directly and returns only after the write is confirmed. This
 * handler never reads on behalf of a caller — that is the query side's job.
 * Keeping the two apart is what makes this CQRS rather than a KV store with
 * two methods bolted together.
 */
export class CommandHandler {
  constructor(
    private readonly coordinator: Coordinator,
    private readonly client: NodeClient,
  ) {}

  async put(key: string, value: string): Promise<void> {
    const node = this.coordinator.nodeFor(key);
    await this.client.put(node, key, value);
  }

  async delete(key: string): Promise<void> {
    const node = this.coordinator.nodeFor(key);
    await this.client.del(node, key);
  }
}
