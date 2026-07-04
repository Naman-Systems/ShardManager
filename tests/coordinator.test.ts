import { describe, it, expect } from "vitest";
import { ShardNode, type Entry } from "../src/node/shardNode.js";
import type { NodeClient, NodeInfo } from "../src/node/nodeClient.js";
import { Coordinator } from "../src/coordinator/coordinator.js";
import { CommandHandler } from "../src/cqrs/commandHandler.js";
import { QueryHandler } from "../src/cqrs/queryHandler.js";
import { InMemoryNodeClient } from "./helpers.js";

const keys = Array.from({ length: 200 }, (_, i) => `key-${i}`);

async function seededCluster(client: InMemoryNodeClient, nodeIds: string[]) {
  const coordinator = new Coordinator(client);
  for (const id of nodeIds) {
    await coordinator.addNode(client.register(new ShardNode(id)));
  }
  const command = new CommandHandler(coordinator, client);
  const query = new QueryHandler(coordinator, client);
  for (const key of keys) {
    await command.put(key, `v-${key}`);
  }
  return { coordinator, command, query };
}

async function placement(coordinator: Coordinator): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const key of keys) {
    map.set(key, coordinator.nodeFor(key).id);
  }
  return map;
}

describe("Coordinator", () => {
  it("routes a key to the same node every time while the ring is stable", async () => {
    const client = new InMemoryNodeClient();
    const { coordinator } = await seededCluster(client, ["a", "b", "c"]);
    for (const key of keys) {
      expect(coordinator.nodeFor(key).id).toBe(coordinator.nodeFor(key).id);
    }
  });

  it("writes and reads through the separate command and query paths", async () => {
    const client = new InMemoryNodeClient();
    const { command, query } = await seededCluster(client, ["a", "b", "c"]);

    await command.put("colour", "green");
    expect(await query.get("colour")).toBe("green");

    await command.delete("colour");
    expect(await query.get("colour")).toBeNull();
  });

  it("adds a node moving only the keys the ring reassigns, losing none", async () => {
    const client = new InMemoryNodeClient();
    const { coordinator, query } = await seededCluster(client, ["a", "b", "c"]);
    const before = await placement(coordinator);

    await coordinator.addNode(client.register(new ShardNode("d")));
    const after = await placement(coordinator);

    for (const key of keys) {
      if (before.get(key) !== after.get(key)) {
        expect(after.get(key)).toBe("d");
      }
    }
    for (const key of keys) {
      expect(await query.get(key)).toBe(`v-${key}`);
    }
  });

  it("removes a node, migrating its keys onto the rest without loss", async () => {
    const client = new InMemoryNodeClient();
    const { coordinator, query } = await seededCluster(client, ["a", "b", "c", "d"]);
    const before = await placement(coordinator);

    await coordinator.removeNode("d");
    const after = await placement(coordinator);

    for (const key of keys) {
      expect(after.get(key)).not.toBe("d");
      if (before.get(key) !== after.get(key)) {
        expect(before.get(key)).toBe("d");
      }
      expect(await query.get(key)).toBe(`v-${key}`);
    }
  });

  it("copies a key to its new owner before deleting it from the old one", async () => {
    const inner = new InMemoryNodeClient();
    const log: string[] = [];
    const recording: NodeClient = {
      get: (n, k) => inner.get(n, k),
      entries: (n) => inner.entries(n),
      put: async (n: NodeInfo, k: string, v: string) => {
        log.push(`put ${k} -> ${n.id}`);
        await inner.put(n, k, v);
      },
      del: async (n: NodeInfo, k: string) => {
        log.push(`del ${k} <- ${n.id}`);
        await inner.del(n, k);
      },
    };

    const coordinator = new Coordinator(recording);
    for (const id of ["a", "b", "c"]) {
      await coordinator.addNode(inner.register(new ShardNode(id)));
    }
    const command = new CommandHandler(coordinator, recording);
    for (const key of keys) {
      await command.put(key, `v-${key}`);
    }

    log.length = 0;
    await coordinator.addNode(inner.register(new ShardNode("d")));

    const moved = log
      .filter((line) => line.startsWith("del "))
      .map((line) => line.split(" ")[1]);
    for (const key of moved) {
      const putIndex = log.indexOf(`put ${key} -> d`);
      const delIndex = log.findIndex((line) => line.startsWith(`del ${key} <- `));
      expect(putIndex).toBeGreaterThanOrEqual(0);
      expect(putIndex).toBeLessThan(delIndex);
    }
  });
});
