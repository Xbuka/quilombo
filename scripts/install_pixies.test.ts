import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "install_pixies.sh");

describe("install_pixies", () => {
  test("refuses a download whose checksum does not match the pin", () => {
    const bin = mkdtempSync(join(tmpdir(), "pixies-bin-"));
    const dest = mkdtempSync(join(tmpdir(), "pixies-dest-"));
    // A stand-in curl that writes something other than the released archive to -o.
    writeFileSync(join(bin, "curl"), '#!/bin/sh\nwhile [ "$1" != "-o" ]; do shift; done\necho tampered > "$2"\n');
    chmodSync(join(bin, "curl"), 0o755);
    const run = Bun.spawnSync(["bash", SCRIPT, dest], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    expect(run.exitCode).toBe(1);
    expect(run.stderr.toString()).toMatch(/checksum mismatch|no released binary/);
    expect(existsSync(join(dest, "pixies"))).toBe(false);
  });
});
