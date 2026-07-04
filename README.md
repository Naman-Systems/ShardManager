# ShardManager

A key-value store that spreads its data across several nodes using a
consistent hash ring. Each node owns a slice of the keyspace. When a node is
added or removed the store re-shards, and only the keys that actually change
owner move — the rest stay put. Reads and writes go through separate handlers
(a CQRS split), so the write path and read path never share the same code.

This is a portfolio project to show the mechanics of data sharding and
re-sharding, not a production datastore. Storage is in-memory and resets when
a node restarts.

```
                        ┌────────────────────────────┐
   put / delete  ─────▶ │        CommandHandler       │ ─┐
                        └────────────────────────────┘  │
                        ┌────────────────────────────┐  │   ask "who owns
   get          ─────▶ │        QueryHandler         │ ─┤   this key?"
                        └────────────────────────────┘  │
                                                        ▼
                                          ┌──────────────────────────┐
                                          │        Coordinator        │
                                          │   holds the full ring +    │
                                          │   node addresses, routes    │
                                          │   each key to its owner      │
                                          └───────────┬────────────────┘
                        ┌───────────────────┬─────────┴──────────┐
                        ▼                   ▼                    ▼
                 ┌────────────┐      ┌────────────┐      ┌────────────┐
                 │  node-a    │      │  node-b    │      │  node-c    │
                 │ get/set/del│      │ get/set/del│      │ get/set/del│
                 │ (own keys) │      │ (own keys) │      │ (own keys) │
                 └────────────┘      └────────────┘      └────────────┘
```

## How a key finds its node

Every node is placed at many points around a hash ring (100 virtual points
each, for an even spread). To find a key's owner, you hash the key to a point
on the ring and walk clockwise to the first node point you hit.

```
   the ring is the hash space, 0 ──── clockwise ────▶ wraps back to 0

              key-1                     key-2
                │                         │
      ┌─────────▼─────────────────────────▼──────────────────┐
      │  ·a·   ·c·    ·b·    ·a·    ·c·    ·b·    ·a·    ·c·   │  ← each node
      └──────────┬─────────────────────────┬──────────────────┘    sits at many
                 │ first point              │ first point           points
                 │ clockwise → node-c       │ clockwise → node-b
                 ▼                          ▼
            key-1 lives on node-c      key-2 lives on node-b
```

Because ownership is decided by where you land on the ring, adding a node only
steals the keys that fall into its new segments. Everything else keeps its
existing owner. Add `node-d` and only the keys in its slices move — onto
`node-d`, never shuffled between the nodes that were already there:

```
   before: add node-d          after
   ┌───┬───┬───┐               ┌───┬───┬───┬───┐
   │ a │ b │ c │      ──▶      │ a │ b │ c │ d │
   └───┴───┴───┘               └───┴───┴───┴───┘
     6   5   9                   5   5   6   4      ← key counts
                                 └───┴───┘ └─┘
                              4 keys moved onto d;
                              the other 16 never moved
```

## Re-sharding without a gap

When membership changes the coordinator does the move in a careful order so
no key is ever unreachable:

1. Copy every moving key to its new owner first.
2. Only once all copies are in place, switch routing to the new ring.
3. Delete the old copies last.

Until step 2 the ring still points reads at the old owner, which still holds
the key. After step 2 the new owner already has it. There's no moment where a
key exists nowhere.

## CQRS split

Writes and reads are deliberately separate handlers:

- **`CommandHandler`** — `put` / `delete`. Always writes to the owning node
  and returns after the write is confirmed. It never reads for a caller.
- **`QueryHandler`** — `get` only. It resolves the owner and reads. It never
  mutates anything.

Keeping them apart is the point of the split. If per-shard read replicas were
added later, only the query side would learn to prefer a replica; the write
side wouldn't change.

## Quickstart

You need Node.js 20+.

```bash
npm install
```

Run the demo — it starts three nodes, writes 20 keys, prints where they live,
adds a fourth node, and shows exactly which keys moved:

```bash
npm run demo
```

Run the tests:

```bash
npm test
```

## Layout

```
src/
├── ring/consistentHash.ts        the hash ring — pure logic, no networking
├── node/
│   ├── shardNode.ts              one shard: in-memory store + HTTP server
│   └── nodeClient.ts             how the coordinator reaches a node
├── coordinator/
│   ├── coordinator.ts            full ring, routing, add/remove node
│   └── resharder.ts              which keys move, and the safe move order
├── cqrs/
│   ├── commandHandler.ts         write path (put / delete)
│   └── queryHandler.ts           read path (get)
└── cli.ts                        the demo
tests/
```

Two rules hold the design together: the ring is pure and testable on its own
with no sockets involved, and a shard node never knows about any other node —
all cross-node awareness lives in the coordinator.
