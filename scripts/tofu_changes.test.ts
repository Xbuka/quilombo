import { expect, test } from "bun:test";
import { join } from "node:path";

const list = (changes: object[]) =>
  Bun.spawnSync(["bash", join(import.meta.dir, "tofu_changes.sh")], {
    stdin: Buffer.from(JSON.stringify({ resource_changes: changes })),
  }).stdout.toString();

const change = (address: string, actions: string[], importing?: object) => ({
  address,
  change: { actions, ...(importing && { importing }) },
});

test("lists every change and import, sorted", () => {
  expect(
    list([
      change("b.update", ["update"]),
      change("a.create", ["create"]),
      change("c.replace", ["delete", "create"]),
      change("d.import", ["no-op"], { id: "x" }),
    ]),
  ).toBe("a.create create\nb.update update\nc.replace delete+create\nd.import no-op+import\n");
});

test("is empty when nothing changes", () => {
  expect(list([change("a.same", ["no-op"]), change("data.b", ["read"])])).toBe("");
});
