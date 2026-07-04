import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { ShardNode } from "../src/node/shardNode.js";
import { HttpNodeClient, type NodeInfo } from "../src/node/nodeClient.js";

describe("ShardNode over HTTP", () => {
  let node: ShardNode;
  let info: NodeInfo;
  const client = new HttpNodeClient();

  beforeEach(async () => {
    node = new ShardNode("node-1");
    await node.start();
    info = { id: node.id, host: "127.0.0.1", port: node.boundPort };
  });

  afterEach(async () => {
    await node.stop();
  });

  it("stores and returns a value", async () => {
    await client.put(info, "greeting", "hello");
    expect(await client.get(info, "greeting")).toBe("hello");
  });

  it("returns null for a key it does not have", async () => {
    expect(await client.get(info, "missing")).toBeNull();
  });

  it("deletes a key", async () => {
    await client.put(info, "temp", "x");
    await client.del(info, "temp");
    expect(await client.get(info, "temp")).toBeNull();
  });

  it("lists all its entries for migration", async () => {
    await client.put(info, "a", "1");
    await client.put(info, "b", "2");
    const entries = await client.entries(info);
    expect(entries).toHaveLength(2);
    expect(entries).toContainEqual({ key: "a", value: "1" });
    expect(entries).toContainEqual({ key: "b", value: "2" });
  });

  it("preserves keys with characters that need url-encoding", async () => {
    await client.put(info, "user/42:name", "ada");
    expect(await client.get(info, "user/42:name")).toBe("ada");
  });
});
