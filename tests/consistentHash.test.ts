import { describe, it, expect } from "vitest";
import { HashRing } from "../src/ring/consistentHash.js";

const keys = Array.from({ length: 2000 }, (_, i) => `key-${i}`);

function ownership(ring: HashRing): Map<string, string> {
  const map = new Map<string, string>();
  for (const key of keys) {
    map.set(key, ring.get(key)!);
  }
  return map;
}

describe("HashRing", () => {
  it("returns null for a key when the ring is empty", () => {
    expect(new HashRing().get("anything")).toBeNull();
  });

  it("routes the same key to the same node while membership is stable", () => {
    const ring = HashRing.from(["a", "b", "c"]);
    for (const key of keys) {
      expect(ring.get(key)).toBe(ring.get(key));
    }
  });

  it("moves only keys reassigned to the new node when a node is added", () => {
    const before = ownership(HashRing.from(["a", "b", "c"]));
    const after = ownership(HashRing.from(["a", "b", "c", "d"]));

    let moved = 0;
    for (const key of keys) {
      if (before.get(key) !== after.get(key)) {
        moved++;
        // A key may only move onto the new node, never between existing ones.
        expect(after.get(key)).toBe("d");
      }
    }

    // Adding a 4th node should reassign roughly a quarter of the keys.
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThan(keys.length * 0.4);
  });

  it("moves only the removed node's keys when a node is removed", () => {
    const before = ownership(HashRing.from(["a", "b", "c", "d"]));
    const after = ownership(HashRing.from(["a", "b", "c"]));

    for (const key of keys) {
      if (before.get(key) === after.get(key)) {
        continue;
      }
      // Only keys that used to live on the removed node may have moved.
      expect(before.get(key)).toBe("d");
    }
  });
});
