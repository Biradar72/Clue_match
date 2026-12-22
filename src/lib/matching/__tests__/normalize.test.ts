import { describe, it, expect } from "vitest";
import { normalizeBusinessName, normalizeDomain } from "../normalize";

describe("normalizeBusinessName", () => {
  it("strips legal suffixes and punctuation", () => {
    expect(normalizeBusinessName("Acme, Inc.")).toBe("acme");
    expect(normalizeBusinessName("Global Tech LLC")).toBe("global tech");
  });
});

describe("normalizeDomain", () => {
  it("normalizes URLs and www prefixes to bare domain", () => {
    expect(normalizeDomain("https://www.Example.com/about?ref=1")).toBe(
      "example.com"
    );
    expect(normalizeDomain("invalid")).toBeNull();
    expect(normalizeDomain(null)).toBeNull();
  });
});
