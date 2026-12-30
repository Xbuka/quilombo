import { describe, expect, test } from "bun:test";
import preset from "./default.json";

type Rule = (typeof preset.packageRules)[number] & { matchUpdateTypes?: string[]; matchCurrentVersion?: string };

const rules = preset.packageRules as Rule[];
const small = rules.filter((r) => r.labels && !r.labels?.includes("needs-owner"));
const isSmall = (type: string, version: string) =>
  small.some((r) => r.matchUpdateTypes!.includes(type) && new RegExp(r.matchCurrentVersion!.slice(1, -1)).test(version));

describe("shared Renovate preset", () => {
  test("waits for the owner by default and merges only small updates by itself", () => {
    expect(preset.labels).toContain("needs-owner");
    expect(preset.automerge).toBe(false);
    const merging = rules.filter((r) => (r as { automerge?: boolean }).automerge === true);
    expect(merging).toEqual(small);
    // A later rule that asks for the owner must also undo an earlier automatic merge.
    for (const rule of rules.filter((r) => r.labels?.includes("needs-owner") || "dependencyDashboardApproval" in r)) {
      expect(rule).toMatchObject({ automerge: false });
    }
  });

  test("classifies updates as LAG-ADR-016 says", () => {
    expect(isSmall("patch", "1.2.3")).toBe(true);
    expect(isSmall("patch", "0.7.1")).toBe(true);
    expect(isSmall("minor", "1.2.3")).toBe(true);
    expect(isSmall("minor", "0.7.1")).toBe(false);
    expect(isSmall("major", "1.2.3")).toBe(false);
    expect(isSmall("digest", "1.2.3")).toBe(false);
    expect(isSmall("patch", "stable")).toBe(false);
    expect(isSmall("minor", "2026.4.22")).toBe(false);
  });

  test("sends calendar versions and runtime minors to the owner", () => {
    const calver = rules.find((r) => r.matchCurrentVersion?.startsWith("/^v?2[0-9]"))!;
    expect(new RegExp(calver.matchCurrentVersion!.slice(1, -1)).test("25.1.0")).toBe(true);
    expect(calver.labels).toContain("needs-owner");
    expect(rules.find((r) => "matchDepNames" in r)!.labels).toContain("needs-owner");
  });

  test("keeps the 7 day wait, skipped only by security fixes", () => {
    expect(preset.minimumReleaseAge).toBe("7 days");
    expect(preset.vulnerabilityAlerts.minimumReleaseAge).toBeNull();
  });

  test("opens a changed digest only on request and leaves runtime constraints alone", () => {
    const digest = rules.find((r) => r.matchUpdateTypes?.includes("digest"));
    expect(digest).toMatchObject({ dependencyDashboardApproval: true });
    expect(rules.find((r) => "matchDepTypes" in r)).toMatchObject({ enabled: false });
  });

  test("later rules send workflows and engines back to the owner", () => {
    const lastSmall = rules.lastIndexOf(small.at(-1)!);
    const actions = rules.findIndex((r) => "matchManagers" in r);
    expect(actions).toBeGreaterThan(lastSmall);
  });
});
