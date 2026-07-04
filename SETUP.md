# Setup & Deployment

This covers installing, running, and building ShardManager. For how it works
and a walkthrough of the demo, see [README.md](README.md).

## Requirements

- Node.js 20 or newer (`node --version`).
- npm (ships with Node).

No database, no external services. Each node keeps its data in memory, so
state resets when a node restarts.

## Install

```bash
git clone git@github.com:NamanBharsakale/ShardManager.git
cd ShardManager
npm install
```

## Run the demo

The demo is the entry point. It starts three shard nodes on free ports, wires
up the coordinator, writes 20 keys, prints where each one lives, then adds a
fourth node and shows exactly which keys migrated.

```bash
npm run demo
```

It runs straight from the TypeScript sources via `tsx` — no build step needed
for local runs. Expected tail of the output:

```
Keys that moved: 4 of 20
  key-1, key-16, key-19, key-20

Checks:
  every moved key now lives on the new node: yes
  every key still readable (nothing lost):   yes
  migration plan matches observed moves:      yes

PASS — only the keys the ring reassigned moved, and no key was lost.
```

The exact keys and counts vary with the hash, but the checks always pass.

## Tests

```bash
npm test          # run once
npm run test:watch
```

Covers the ring (stable routing and minimal remapping on add/remove), the
migration planner, a shard node over real HTTP, and the coordinator end to end
(routing, the command/query split, and re-sharding without losing a key).

## Build

Compile the TypeScript to plain JavaScript in `dist/`:

```bash
npm run build
```

The compiled demo entry point is then `dist/src/cli.js`:

```bash
node dist/src/cli.js
```

## Using the pieces in your own process

There's no long-running server binary — ShardManager is a set of parts you
wire together, exactly as `src/cli.ts` does:

```ts
import { ShardNode } from "./node/shardNode.js";
import { HttpNodeClient } from "./node/nodeClient.js";
import { Coordinator } from "./coordinator/coordinator.js";
import { CommandHandler } from "./cqrs/commandHandler.js";
import { QueryHandler } from "./cqrs/queryHandler.js";

const node = new ShardNode("node-a");
await node.start();

const client = new HttpNodeClient();
const coordinator = new Coordinator(client);
await coordinator.addNode({ id: node.id, host: "127.0.0.1", port: node.boundPort });

const write = new CommandHandler(coordinator, client);
const read = new QueryHandler(coordinator, client);

await write.put("colour", "green");
await read.get("colour"); // "green"
```

A `ShardNode` can run in its own process; only the coordinator needs to know
every node's `host:port`. Pass a real `HttpNodeClient` and the shards can live
anywhere reachable over HTTP.

## Ports

- Shard nodes bind to `0` by default (an OS-assigned free port); read the
  actual port from `node.boundPort` after `start()`. Pass a fixed port to the
  `ShardNode` constructor if you need a stable address.
- A node's HTTP API is unauthenticated and is meant to be reached only by the
  coordinator — keep it on an internal interface or behind firewall rules.

## Troubleshooting

- **`no nodes in the ring`** — a key was routed before any node was added.
  Call `coordinator.addNode(...)` for at least one node first.
- **`cannot remove the last node while it still holds keys`** — removing the
  final node would drop its data with nowhere to move it. Add a replacement
  before removing it, or clear its keys first.
- **`ECONNREFUSED` from a node** — the shard process isn't running or the
  coordinator has the wrong `host:port`. Confirm the node started and check
  its `/health` endpoint directly.
- **Port already in use** — another process holds the fixed port you passed;
  free it, or use the default `0` and read `boundPort`.
