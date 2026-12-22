import { describe, it, expect } from "vitest";
import {
  sanitizeSpreadsheetCell,
  validateFileSignature,
} from "../upload";

describe("sanitizeSpreadsheetCell", () => {
  it("prefixes formula injection characters with a single quote", () => {
    expect(sanitizeSpreadsheetCell("=CMD('calc')")).toBe("'=CMD('calc')");
    expect(sanitizeSpreadsheetCell("+1+1")).toBe("'+1+1");
    expect(sanitizeSpreadsheetCell("-1+1")).toBe("'-1+1");
    expect(sanitizeSpreadsheetCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
  });

  it("leaves safe strings untouched", () => {
    expect(sanitizeSpreadsheetCell("Acme Corp")).toBe("Acme Corp");
    expect(sanitizeSpreadsheetCell("")).toBe("");
  });
});

describe("validateFileSignature", () => {
  it("accepts valid XLSX ZIP magic bytes", () => {
    const xlsxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    expect(
      validateFileSignature(
        xlsxBytes,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      )
    ).toBe(true);
  });

  it("rejects spoofed XLSX with text bytes", () => {
    const fakeBytes = new TextEncoder().encode("not a zip file");
    expect(
      validateFileSignature(
        fakeBytes,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      )
    ).toBe(false);
  });

  it("rejects CSV containing null bytes", () => {
    const binaryBytes = new Uint8Array([0x41, 0x00, 0x42]);
    expect(validateFileSignature(binaryBytes, "text/csv")).toBe(false);
  });

  it("accepts valid UTF-8 CSV", () => {
    const csvBytes = new TextEncoder().encode("name,domain\nAcme,acme.com\n");
    expect(validateFileSignature(csvBytes, "text/csv")).toBe(true);
  });
});
