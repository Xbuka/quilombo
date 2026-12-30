import { expect, test } from "bun:test";
import { join } from "node:path";

const run = (input: string) => {
  const proc = Bun.spawnSync(["bash", join(import.meta.dir, "tofu_changes.sh")], {
    stdin: Buffer.from(input),
  });
  return { code: proc.exitCode, out: proc.stdout.toString() };
};
const plan = (resource_changes: object[], output_changes?: object) =>
  run(JSON.stringify({ format_version: "1.2", resource_changes, output_changes }));
const change = (address: string, actions: string[], extra: object = {}, more: object = {}) => ({
  address,
  ...more,
  change: { actions, ...extra },
});

test("lists every change, import, move and output, sorted, with a digest", () => {
  const { code, out } = plan(
    [
      change("b.update", ["update"]),
      change("a.create", ["create"]),
      change("c.replace", ["delete", "create"]),
      change("d.import", ["no-op"], { importing: { id: "x" } }),
      change("e.moved", ["no-op"], {}, { previous_address: "e.old" }),
      change("f.forgotten", ["forget"]),
    ],
    { url: { actions: ["update"] }, same: { actions: ["no-op"] } },
  );
  expect(code).toBe(0);
  expect(out).toMatch(
    /^a\.create create\nb\.update update\nc\.replace delete\+create\nd\.import no-op\+import\ne\.moved no-op\+move\nf\.forgotten forget\noutput\.url update\ndigest [0-9a-f]{64}\n$/,
  );
});

test("another value under the same lines gives another digest", () => {
  const one = plan([change("a.x", ["update"], { after: { public: false } })]);
  const two = plan([change("a.x", ["update"], { after: { public: true } })]);
  expect(one.out).not.toBe(two.out);
  expect(one.out).not.toContain("public");
});

test("is empty when nothing changes", () => {
  expect(plan([change("a.same", ["no-op"]), change("data.b", ["read"])])).toEqual({ code: 0, out: "" });
});

test("fails on anything that is not a plan", () => {
  for (const input of ["", "{}", "nonsense", '{"format_version":"1.2","resource_changes":"x"}']) {
    expect(run(input).code).not.toBe(0);
  }
});
