import { describe, it, expect } from "vitest";
import { parseSafeCsv } from "../csv";

describe("parseSafeCsv", () => {
  it("parses valid CSV and sanitizes formula-injection cells", () => {
    const csv = 'name,domain\n"Acme, Inc.",acme.com\n=CMD(),evil.com\n';
    const result = parseSafeCsv(csv);
    expect(result.headers).toEqual(["name", "domain"]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]?.name).toBe("Acme, Inc.");
    expect(result.rows[1]?.name).toBe("'=CMD()");
  });

  it("rejects malformed CSV with unclosed quotes", () => {
    expect(() => parseSafeCsv('name,domain\n"unclosed,acme.com')).toThrow(
      "Malformed CSV"
    );
  });

  it("rejects empty CSV", () => {
    expect(() => parseSafeCsv("   \n  ")).toThrow("CSV file is empty");
  });
});
