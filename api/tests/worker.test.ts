import { describe, expect, it } from "vitest";
import { retryDelayMs } from "../src/worker.js";

describe("notification worker retry policy", () => {
  it("uses capped exponential backoff", () => {
    expect(retryDelayMs(1)).toBe(1000);
    expect(retryDelayMs(2)).toBe(2000);
    expect(retryDelayMs(5)).toBe(16000);
    expect(retryDelayMs(20)).toBe(60 * 60 * 1000);
  });
});
