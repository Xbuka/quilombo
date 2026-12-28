import { describe, expect, test } from "bun:test";
import { REDACTED, StreamRedactor, redactError, redactOutput } from "./redact";

describe("secrets redaction", () => {
  test("redacts multiple secrets longest-first without partial leftovers", () => {
    const shortVal = "sent-tok-42";
    const longVal = "sent-tok-42-extended";
    const out = redactOutput(`short=${shortVal} long=${longVal}`, [shortVal, longVal, ""]);
    expect(out).toBe(`short=${REDACTED} long=${REDACTED}`);
    expect(out).not.toContain(shortVal);
    expect(out).not.toContain(longVal);
  });

  test("StreamRedactor catches sentinel split across 1-byte and multi-byte chunks", () => {
    const sentinel = "BOIUNA-SENTINEL-9X7Q2M";
    const message = `prefix ${sentinel} middle ${sentinel} suffix`;
    for (const step of [1, 2, 3, 5, 7]) {
      const redactor = new StreamRedactor([sentinel]);
      let collected = "";
      for (let i = 0; i < message.length; i += step) {
        collected += redactor.push(message.slice(i, i + step));
      }
      collected += redactor.flush();
      expect(collected).toBe(`prefix ${REDACTED} middle ${REDACTED} suffix`);
      expect(collected).not.toContain(sentinel);
    }
  });

  test("redactError strips secret values from thrown errors", () => {
    const sentinel = "BOIUNA-ERR-SENTINEL-55";
    const msg = redactError(new Error(`failed with ${sentinel}`), [sentinel]);
    expect(msg).toBe(`failed with ${REDACTED}`);
    expect(msg).not.toContain(sentinel);
  });
});
