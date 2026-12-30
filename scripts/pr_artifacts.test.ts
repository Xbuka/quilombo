import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Api, Refused, contentRules, deleteArtifact, publish, request } from "./pr_artifacts";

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

describe("pr_artifacts Option A fail-closed rules", () => {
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
          name: "Proof",
          file,
          scanLeaks,
        }),
      ).rejects.toBeInstanceOf(Refused);
      expect(called).toBe(false);
    }
  });

  test("requires full 40-char SHA for Proof, Review, Decisions, and Bench A-B", async () => {
    const file = makeFixture("proof.md", "# Proof\nAll green.\n");
    const api: Api = async () => ({ status: 200, headers: {}, json: {} });
    for (const name of ["Proof", "Review", "Decisions", "Bench A-B"]) {
      await expect(
        publish(api, async () => {}, {
          repo: "Xbuka/quilombo",
          pr: 1,
          sha: null,
          name,
          file,
          scanLeaks: () => [],
        }),
      ).rejects.toBeInstanceOf(Refused);
    }
  });

  test("rejects unknown SHA with no PUT call and marks historical SHA", async () => {
    const file = makeFixture("proof.md", "# Proof\nAll green.\n");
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
        name: "Proof",
        file,
        scanLeaks: () => [],
      }),
    ).rejects.toBeInstanceOf(Refused);
    expect(calls.some((c) => c.method === "PUT")).toBe(false);

    const out = await publish(api, async () => {}, {
      repo: "Xbuka/quilombo",
      pr: 7,
      sha: SHA_OLD,
      name: "Proof",
      file,
      scanLeaks: () => [],
    });
    expect(out.id).toBe(42);
    const put = calls.find((c) => c.method === "PUT")!;
    expect(String((put.body as { body: string }).body)).toStartWith(`History: reviewed ${SHA_OLD}, head is ${SHA_HEAD}`);
  });

  test("formats Contract without commit_oid, Proof with commit_oid, and Bench A-B as embedded_html", () => {
    expect(request("Contract", "contract.md", "hi", SHA_HEAD)).toEqual({ body: "hi", type: "generic" });
    expect(request("Proof", "proof.md", "hi", SHA_HEAD)).toEqual({ body: "hi", type: "generic", commit_oid: SHA_HEAD });
    expect(request("Bench A-B", "bench.html", "<div>ok</div>", SHA_HEAD)).toEqual({
      body: "<div>ok</div>",
      type: "embedded_html",
      commit_oid: SHA_HEAD,
    });
  });

  test("Questions belongs to the pull request: no SHA needed and no commit_oid", async () => {
    const file = makeFixture("questions.md", "# Open questions\n");
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const api: Api = async (method, path, body) => {
      calls.push({ method, path, body });
      return { status: 201, headers: {}, json: { id: 1 } };
    };
    await publish(api, async () => {}, { repo: "Xbuka/lago", pr: 2, sha: null, name: "Questions", file, scanLeaks: () => [] });
    expect(calls).toEqual([
      { method: "PUT", path: "repos/Xbuka/lago/pulls/2/artifacts/Questions", body: { body: "# Open questions\n", type: "generic" } },
    ]);
  });

  test("deleteArtifact calls encoded DELETE endpoint and rejects invalid inputs", async () => {
    const calls: Array<{ method: string; path: string }> = [];
    const api: Api = async (method, path) => {
      calls.push({ method, path });
      return { status: 204, headers: {}, json: null };
    };
    await deleteArtifact(api, async () => {}, "Xbuka/quilombo", 3, "Fixes and decisions");
    expect(calls).toEqual([{ method: "DELETE", path: "repos/Xbuka/quilombo/pulls/3/artifacts/Fixes%20and%20decisions" }]);
    await expect(deleteArtifact(api, async () => {}, "badrepo", 3, "123")).rejects.toBeInstanceOf(Refused);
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
