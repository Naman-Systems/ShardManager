<div align="center">

# 🧩 ShardManager

**A sharded key-value store that re-shards without ever losing a key.**

Consistent hashing · virtual nodes · copy-then-switch re-sharding · CQRS

![Node.js](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Storage](https://img.shields.io/badge/storage-in--memory-orange)
![Type](https://img.shields.io/badge/type-educational%20project-blue)

[Why](#why-this-exists) · [Demo](#see-it-work) · [How it works](#how-it-works) · [Design decisions](#design-decisions) · [Quickstart](#quickstart) · [Layout](#project-layout)

</div>

---

## Why this exists

Every system that outgrows one machine has to answer two questions:

1. **Which node owns this key?**
2. **What happens to my data when I add or remove a node?**

ShardManager answers both in a small, readable codebase. Data is spread across nodes with a **consistent hash ring**. When membership changes, **only the keys that change owner move**, and they move in an order that guarantees no key is ever unreachable. Reads and writes go through separate handlers (**CQRS**), so the two paths never share code.

> **Scope:** a portfolio project to show the mechanics of sharding and re-sharding, not a production datastore. Storage is in-memory and resets when a node restarts.

## Highlights

| | |
|---|---|
| 🎯 **Consistent hashing** | Each node sits at 100 virtual points on the ring for an even key spread. |
| 🚚 **Minimal movement** | Adding a node moves keys *only onto the new node*, never between existing ones. |
| 🛡️ **Zero-gap re-sharding** | Copy, then switch routing, then delete. A key always exists somewhere reachable. |
| ✂️ **CQRS** | `CommandHandler` (put/delete) and `QueryHandler` (get) are fully separate. |
| 🧪 **Pure core** | The ring has no networking and is unit-testable alone. Shards never know about each other. |

## See it work

One command starts three nodes, writes 20 keys, prints where they live, adds a fourth node, and shows exactly what moved:

```bash
npm run demo
```

The shape of the result (illustrative):

```
before: add node-d            after
┌───┬───┬───┐                 ┌───┬───┬───┬───┐
│ a │ b │ c │       ──▶       │ a │ b │ c │ d │
└───┴───┴───┘                 └───┴───┴───┴───┘
  6   5   9                     5   5   6   4     ← key counts

4 keys moved onto node-d.
The other 16 never moved.
```

## How it works

### Architecture

```mermaid
flowchart TD
    W["put / delete"] --> CH[CommandHandler]
    R["get"] --> QH[QueryHandler]
    CH -->|who owns this key?| C
    QH -->|who owns this key?| C
    C["<b>Coordinator</b><br/>full ring + node addresses<br/>routes each key to its owner"]
    C --> A["<b>node-a</b><br/>get / set / del<br/>(own keys only)"]
    C --> B["<b>node-b</b><br/>get / set / del<br/>(own keys only)"]
    C --> N["<b>node-c</b><br/>get / set / del<br/>(own keys only)"]
```

The **Coordinator** is the only component that knows the whole ring and every node's address. A shard node stores its own slice of the keyspace and knows nothing about its peers.

### How a key finds its node

Every node is placed at many points around a hash ring (100 virtual points each). To find a key's owner:

1. Hash the key to a point on the ring.
2. Walk **clockwise** to the first node point you hit.
3. That node owns the key.

```mermaid
flowchart LR
    K1(["key-1"]) -->|hash, then first point clockwise| NC["node-c"]
    K2(["key-2"]) -->|hash, then first point clockwise| NB["node-b"]
```

```
   the ring is the hash space: 0 ──── clockwise ────▶ wraps back to 0

   ·a·  ·c·  ·b·  ·a·  ·c·  ·b·  ·a·  ·c·     ← each node appears at many points
         ▲                   ▲
       key-1               key-2
   first point clockwise   first point clockwise
        = node-c                = node-b
```

**Why virtual points?** With one point per node, segment sizes are random and some nodes get far more keys than others. Spreading each node over 100 points averages that out.

### Why not `hash(key) % N`?

| | `hash(key) % N` | Consistent hash ring |
|---|---|---|
| Add a 4th node to 3 | ~3 of every 4 keys change owner | only keys in the new node's segments move (about 1 in 4 on average) |
| Keys shuffled between *existing* nodes | Yes, lots | **Never** |
| Cost of a membership change | Near-total data reshuffle | Proportional to the data the new node takes over |

### Re-sharding without a gap

When membership changes, the Coordinator moves data in a fixed order:

```mermaid
sequenceDiagram
    participant Co as Coordinator
    participant Old as Old owner
    participant New as New owner
    Co->>Co: diff old ring vs new ring, list moving keys
    Co->>New: 1. copy every moving key
    Note over Co,Old: reads still routed to Old, which still holds the data
    Co->>Co: 2. switch routing to the new ring
    Note over Co,New: reads now routed to New, which already has the data
    Co->>Old: 3. delete old copies
```

| Moment | Ring points reads at | Key lives on | Reachable? |
|---|---|---|---|
| Before step 1 | old owner | old owner | ✅ |
| During step 1 (copying) | old owner | old **and** new | ✅ |
| After step 2 (switched) | new owner | old **and** new | ✅ |
| After step 3 (cleaned up) | new owner | new owner | ✅ |

The order is the whole trick: **never remove the old copy until routing no longer depends on it.**

The same flow handles node removal: the leaving node's keys are copied to their new owners, routing switches, and the old copies are deleted.

### CQRS split

| Handler | Operations | Behaviour |
|---|---|---|
| `CommandHandler` | `put`, `delete` | Writes to the owning node and returns after the write is confirmed. Never reads for a caller. |
| `QueryHandler` | `get` | Resolves the owner and reads. Never mutates anything. |

If per-shard read replicas were added later, only the query side would learn to prefer a replica. The write side would not change.

## Design decisions

| Decision | Why | Trade-off |
|---|---|---|
| Consistent hash ring | Membership changes move a small fraction of keys | Needs virtual points to balance load |
| 100 virtual points per node | Even spread without a huge ring | More points means more memory and slower ring rebuilds |
| Copy → switch → delete | A key is never unreachable during a move | Keys briefly exist on two nodes |
| Central Coordinator | Shards stay simple and ignorant of each other | Single point of failure (see [Limitations](#limitations)) |
| CQRS split | Read and write paths can evolve independently | More files and indirection for a simple store |
| Pure ring module | Testable without sockets | Routing needs a thin layer on top to touch the network |

## Quickstart

**Requirements:** Node.js 20+

```bash
git clone <your-repo-url>
cd ShardManager
npm install

npm run demo   # 3 nodes, 20 keys, add a 4th node, show what moved
npm test       # run the test suite
```

## Project layout

```
src/
├── ring/consistentHash.ts        the hash ring: pure logic, no networking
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

Two rules hold the design together:

1. **The ring is pure.** It is testable on its own with no sockets involved.
2. **A shard never knows about another shard.** All cross-node awareness lives in the Coordinator.

## What this demonstrates

- Consistent hashing with virtual nodes, and why it beats modulo hashing
- Safe data migration ordering (copy, switch, delete) for live membership changes
- CQRS applied to a storage system
- Separating pure logic from I/O so the core is easy to test
- Clean boundaries: one component owns cluster knowledge, the rest stay simple

## Limitations

- **In-memory only:** data is lost when a node restarts.
- **No replication:** losing a node loses its keys.
- **Single Coordinator:** it holds the ring and is a single point of failure.
- **No consistency protocol:** the no-gap guarantee covers reachability of existing keys, not ordering of concurrent writes during a move.

## Roadmap

- [ ] Per-shard read replicas (query side only, thanks to CQRS)
- [ ] Persistent storage per node
- [ ] Failure detection and automatic re-sharding
- [ ] Replicated or highly available Coordinator
- [ ] Weighted nodes (more virtual points for bigger machines)

## FAQ

**Why do only some keys move when I add a node?**
Ownership depends on where a key lands on the ring. A new node only claims the segments it occupies, so everything else keeps its owner.

**Can a key move between two existing nodes?**
No. When a node is added, keys move only onto the new node.

**Why does the Coordinator copy before switching?**
So the old owner can keep serving reads until the new owner is guaranteed to have the data.

## License

MIT. Add a `LICENSE` file to the repo root.