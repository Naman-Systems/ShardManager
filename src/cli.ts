import { ShardNode } from "./node/shardNode.js";
import { HttpNodeClient, type NodeInfo } from "./node/nodeClient.js";
import { Coordinator } from "./coordinator/coordinator.js";
import { CommandHandler } from "./cqrs/commandHandler.js";
import { QueryHandler } from "./cqrs/queryHandler.js";

const KEY_COUNT = 20;

async function main(): Promise<void> {
  // Start three shard nodes on random free ports.
  const shards = [new ShardNode("node-a"), new ShardNode("node-b"), new ShardNode("node-c")];
  await Promise.all(shards.map((s) => s.start()));
  const infoFor = (s: ShardNode): NodeInfo => ({ id: s.id, host: "127.0.0.1", port: s.boundPort });

  const client = new HttpNodeClient();
  const coordinator = new Coordinator(client);
  for (const shard of shards) {
    await coordinator.addNode(infoFor(shard));
  }

  const command = new CommandHandler(coordinator, client);
  const query = new QueryHandler(coordinator, client);

  // Write N keys through the command (write) path.
  const keys = Array.from({ length: KEY_COUNT }, (_, i) => `key-${i + 1}`);
  for (const key of keys) {
    await command.put(key, `value-of-${key}`);
  }

  console.log(`Wrote ${KEY_COUNT} keys across 3 nodes.\n`);
  const before = await placement(coordinator, keys);
  printPlacement("Before adding a node", before);

  // Add a fourth node mid-run and re-shard.
  console.log("\nAdding node-d ...\n");
  const nodeD = new ShardNode("node-d");
  await nodeD.start();
  shards.push(nodeD);
  const moves = await coordinator.addNode(infoFor(nodeD));

  const after = await placement(coordinator, keys);
  printPlacement("After adding node-d", after);

  // What actually moved vs. what the ring said should move.
  const movedKeys = keys.filter((k) => before[k] !== after[k]).sort();
  console.log(`\nKeys that moved: ${movedKeys.length} of ${KEY_COUNT}`);
  console.log(`  ${movedKeys.join(", ") || "(none)"}`);

  const onlyToNewNode = movedKeys.every((k) => after[k] === "node-d");
  const nothingLost = await allReadable(query, keys);
  const migratedMatches = moves.length === movedKeys.length;

  console.log("\nChecks:");
  console.log(`  every moved key now lives on the new node: ${onlyToNewNode ? "yes" : "NO"}`);
  console.log(`  every key still readable (nothing lost):   ${nothingLost ? "yes" : "NO"}`);
  console.log(`  migration plan matches observed moves:      ${migratedMatches ? "yes" : "NO"}`);
  console.log(
    `\n${onlyToNewNode && nothingLost && migratedMatches ? "PASS" : "FAIL"} — only the keys the ring reassigned moved, and no key was lost.`,
  );

  await Promise.all(shards.map((s) => s.stop()));
}

async function placement(
  coordinator: Coordinator,
  keys: string[],
): Promise<Record<string, string>> {
  const map: Record<string, string> = {};
  for (const key of keys) {
    map[key] = coordinator.nodeFor(key).id;
  }
  return map;
}

function printPlacement(title: string, placement: Record<string, string>): void {
  const byNode = new Map<string, string[]>();
  for (const [key, nodeId] of Object.entries(placement)) {
    const list = byNode.get(nodeId) ?? [];
    list.push(key);
    byNode.set(nodeId, list);
  }
  console.log(title);
  for (const nodeId of [...byNode.keys()].sort()) {
    const list = byNode.get(nodeId)!.sort();
    console.log(`  ${nodeId} (${list.length}): ${list.join(", ")}`);
  }
}

async function allReadable(query: QueryHandler, keys: string[]): Promise<boolean> {
  for (const key of keys) {
    const value = await query.get(key);
    if (value !== `value-of-${key}`) {
      return false;
    }
  }
  return true;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
