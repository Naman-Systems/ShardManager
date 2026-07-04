import type { NodeClient, NodeInfo } from "../node/nodeClient.js";

export interface OwnedEntry {
  nodeId: string;
  key: string;
  value: string;
}

export interface Move {
  key: string;
  value: string;
  from: string;
  to: string;
}

/**
 * Given every key currently held and the ring that will apply after a
 * membership change, work out which keys actually change owner. This is the
 * heart of consistent hashing: most keys keep the same owner and produce no
 * move. Pure and side-effect free, so the "only affected keys move" claim
 * can be proven in a unit test with no networking.
 */
export function planMigration(
  entries: OwnedEntry[],
  ownerAfter: (key: string) => string,
): Move[] {
  const moves: Move[] = [];
  for (const entry of entries) {
    const dest = ownerAfter(entry.key);
    if (dest !== entry.nodeId) {
      moves.push({ key: entry.key, value: entry.value, from: entry.nodeId, to: dest });
    }
  }
  return moves;
}

/**
 * Carries out a re-sharding safely. The ordering is the important part:
 * copy every moving key to its new owner first, commit the new ring only
 * once all copies are in place, and delete the old copies last. Until the
 * ring is committed, reads still route to the old owner — which still holds
 * the key — so there is never a window where a key is unreachable.
 */
export class Resharder {
  constructor(private readonly client: NodeClient) {}

  async migrate(
    entries: OwnedEntry[],
    registry: Map<string, NodeInfo>,
    ownerAfter: (key: string) => string,
    commitRing: () => void,
  ): Promise<Move[]> {
    const moves = planMigration(entries, ownerAfter);

    for (const move of moves) {
      await this.client.put(this.node(registry, move.to), move.key, move.value);
    }

    commitRing();

    for (const move of moves) {
      await this.client.del(this.node(registry, move.from), move.key);
    }

    return moves;
  }

  private node(registry: Map<string, NodeInfo>, id: string): NodeInfo {
    const node = registry.get(id);
    if (!node) {
      throw new Error(`migration references unknown node ${id}`);
    }
    return node;
  }
}
