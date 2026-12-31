import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("the planner's output schema is valid JSON", () => {
  const workflow = readFileSync(join(import.meta.dir, "../.github/workflows/reusable-planner.yml"), "utf8");
  const schema = /SCHEMA='(.*)'\n/.exec(workflow)?.[1];
  expect(JSON.parse(schema ?? "").required).toEqual(["files"]);
});
