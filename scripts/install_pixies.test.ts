import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "install_pixies.sh");

describe("install_pixies", () => {
  test("refuses a download whose checksum does not match the pin", () => {
    const bin = mkdtempSync(join(tmpdir(), "pixies-bin-"));
    const dest = mkdtempSync(join(tmpdir(), "pixies-dest-"));
    // A stand-in curl that writes something other than the released archive to -o.
    writeFileSync(join(bin, "curl"), '#!/bin/sh\nwhile [ $# -gt 0 ] && [ "$1" != "-o" ]; do shift; done\necho tampered > "$2"\n');
    chmodSync(join(bin, "curl"), 0o755);
    // A stand-in uname keeps the test on a supported platform wherever it runs.
    writeFileSync(join(bin, "uname"), '#!/bin/sh\n[ "$1" = "-s" ] && echo Linux || echo x86_64\n');
    chmodSync(join(bin, "uname"), 0o755);
    try {
      const run = Bun.spawnSync(["bash", SCRIPT, dest], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
      expect(run.exitCode).toBe(1);
      expect(run.stderr.toString()).toContain("checksum mismatch");
      expect(existsSync(join(dest, "pixies"))).toBe(false);
    } finally {
      rmSync(bin, { recursive: true, force: true });
      rmSync(dest, { recursive: true, force: true });
    }
  });
});
