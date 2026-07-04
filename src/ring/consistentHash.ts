import crypto from "node:crypto";

interface RingPoint {
  hash: number;
  nodeId: string;
}

function hashKey(key: string): number {
  // md5 is used purely for even distribution here, not security. We read
  // the first 4 bytes of the digest as an unsigned 32-bit integer.
  const digest = crypto.createHash("md5").update(key).digest();
  return digest.readUInt32BE(0);
}

/**
 * A hash ring with virtual nodes. Each node is placed at `virtualNodes`
 * points around the ring; a key belongs to the first node clockwise from
 * the key's own hash. Adding or removing a node only moves the keys that
 * fall in that node's segments, which is the whole point of consistent
 * hashing over a plain modulo — and here it decides where data lives, not
 * just where a request is routed.
 *
 * This is pure logic: no networking, no storage. It answers one question,
 * "which node owns this key", and is fully testable on its own.
 */
export class HashRing {
  private points: RingPoint[] = [];
  private nodeIds: Set<string> = new Set();

  constructor(private readonly virtualNodes: number = 100) {}

  /** Builds a ring from a set of node ids in one shot. */
  static from(nodeIds: Iterable<string>, virtualNodes = 100): HashRing {
    const ring = new HashRing(virtualNodes);
    for (const id of nodeIds) {
      ring.add(id);
    }
    return ring;
  }

  add(nodeId: string): void {
    if (this.nodeIds.has(nodeId)) {
      return;
    }
    this.nodeIds.add(nodeId);
    for (let i = 0; i < this.virtualNodes; i++) {
      this.points.push({ hash: hashKey(`${nodeId}#${i}`), nodeId });
    }
    this.points.sort((a, b) => a.hash - b.hash);
  }

  remove(nodeId: string): void {
    if (!this.nodeIds.has(nodeId)) {
      return;
    }
    this.nodeIds.delete(nodeId);
    this.points = this.points.filter((p) => p.nodeId !== nodeId);
  }

  get size(): number {
    return this.nodeIds.size;
  }

  /** Returns the id of the node a key belongs to, or null if empty. */
  get(key: string): string | null {
    if (this.points.length === 0) {
      return null;
    }
    const h = hashKey(key);
    const idx = this.firstPointAtOrAfter(h);
    return this.points[idx].nodeId;
  }

  private firstPointAtOrAfter(h: number): number {
    let lo = 0;
    let hi = this.points.length - 1;
    if (h > this.points[hi].hash) {
      return 0; // wrap around the ring
    }
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.points[mid].hash < h) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }
}
