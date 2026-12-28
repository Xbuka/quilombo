import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Api, Refused, contentRules, publish, request } from "./pr_artifacts";

const tempDirs: string[] = [];
const SHA_HEAD = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SHA_OLD = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function makeFixture(name: string, content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "boiuna-art-"));
  tempDirs.push(dir);
  const file = join(dir, name);
  writeFileSync(file, content, "utf8");
  return file;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("pr_artifacts fail-closed rules", () => {
  test("refuses script tags, external src/href, home paths, and leaks before any API call", async () => {
    const cases: Array<[string, string, () => string[]]> = [
      ["script.md", "ok\n<script>alert(1)</script>", () => []],
      ["ext.md", '<img src="https://example.org/x.png">', () => []],
      ["home.md", `path ${"/home"}/dev/file.txt`, () => []],
      ["leak.md", "clean text", () => ["gitleaks: rule hit"]],
    ];

    for (const [name, content, scanLeaks] of cases) {
      let called = false;
      const api: Api = async () => {
        called = true;
        return { status: 200, headers: {}, json: {} };
      };
      const file = makeFixture(name, content);
      await expect(
        publish(api, async () => {}, {
          repo: "Xbuka/quilombo",
          pr: 1,
          sha: SHA_HEAD,
          name: "Verification",
          file,
          scanLeaks,
        }),
      ).rejects.toBeInstanceOf(Refused);
      expect(called).toBe(false);
    }
  });

  test("rejects unknown SHA with no PUT call and marks historical SHA", async () => {
    const file = makeFixture("verify.md", "# Verification\nAll green.\n");
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const api: Api = async (method, path, body) => {
      calls.push({ method, path, body });
      if (path.endsWith("/pulls/7")) return { status: 200, headers: {}, json: { head: { sha: SHA_HEAD } } };
      if (path.includes("/commits")) return { status: 200, headers: {}, json: [{ sha: SHA_HEAD }, { sha: SHA_OLD }] };
      return { status: 201, headers: {}, json: { id: 42, commit_oid: SHA_OLD } };
    };

    await expect(
      publish(api, async () => {}, {
        repo: "Xbuka/quilombo",
        pr: 7,
        sha: "cccccccccccccccccccccccccccccccccccccccc",
        name: "Verification",
        file,
        scanLeaks: () => [],
      }),
    ).rejects.toBeInstanceOf(Refused);
    expect(calls.some((c) => c.method === "PUT")).toBe(false);

    const out = await publish(api, async () => {}, {
      repo: "Xbuka/quilombo",
      pr: 7,
      sha: SHA_OLD,
      name: "Verification",
      file,
      scanLeaks: () => [],
    });
    expect(out.id).toBe(42);
    const put = calls.find((c) => c.method === "PUT")!;
    expect(String((put.body as { body: string }).body)).toStartWith(`History: reviewed ${SHA_OLD}, head is ${SHA_HEAD}`);
  });

  test("formats Intent without commit_oid and Bench A-B as embedded_html", () => {
    const intent = request("Intent", "intent.md", "hi", SHA_HEAD);
    expect(intent).toEqual({ body: "hi", type: "generic" });
    const bench = request("Bench A-B", "bench.html", "<div>ok</div>", SHA_HEAD);
    expect(bench).toEqual({ body: "<div>ok</div>", type: "embedded_html", commit_oid: SHA_HEAD });
  });

  test("real gitleaks scan passes clean file and flags synthetic private IP", () => {
    const repoRoot = join(import.meta.dir, "..");
    const sampleIp = ["192", "168", "42", "19"].join(".");
    const sampleText = `Server at ${sampleIp}:8080\n`;
    const clean = makeFixture("clean.md", "# Clean\nLoopback 127.0.0.1:8081 is fine.\n");
    const dirty = makeFixture("dirty.md", sampleText);
    expect(contentRules("ok", clean, repoRoot)).toEqual([]);
    expect(contentRules(sampleText, dirty, repoRoot).some((e) => e.startsWith("gitleaks:"))).toBe(true);
  });
});
