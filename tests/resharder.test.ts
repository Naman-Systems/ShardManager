import { describe, it, expect } from "vitest";
import { planMigration, type OwnedEntry } from "../src/coordinator/resharder.js";

const entries: OwnedEntry[] = [
  { nodeId: "a", key: "k1", value: "v1" },
  { nodeId: "a", key: "k2", value: "v2" },
  { nodeId: "b", key: "k3", value: "v3" },
  { nodeId: "c", key: "k4", value: "v4" },
];

describe("planMigration", () => {
  it("produces no moves when every key keeps its owner", () => {
    const owners: Record<string, string> = { k1: "a", k2: "a", k3: "b", k4: "c" };
    const moves = planMigration(entries, (key) => owners[key]);
    expect(moves).toEqual([]);
  });

  it("only lists keys whose owner actually changed", () => {
    const owners: Record<string, string> = { k1: "a", k2: "d", k3: "b", k4: "d" };
    const moves = planMigration(entries, (key) => owners[key]);

    expect(moves).toHaveLength(2);
    expect(moves).toContainEqual({ key: "k2", value: "v2", from: "a", to: "d" });
    expect(moves).toContainEqual({ key: "k4", value: "v4", from: "c", to: "d" });
  });

  it("carries the value along so the new owner can be written", () => {
    const owners: Record<string, string> = { k1: "b", k2: "a", k3: "b", k4: "c" };
    const moves = planMigration(entries, (key) => owners[key]);
    expect(moves).toEqual([{ key: "k1", value: "v1", from: "a", to: "b" }]);
  });
});
