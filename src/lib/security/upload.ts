/**
 * Security utilities for file uploads and spreadsheet data.
 */

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_ROWS = 10_000;
export const MAX_COLS = 50;

export const ALLOWED_MIME_TYPES = new Set([
  "text/csv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

const FORMULA_PREFIXES = new Set(["=", "+", "-", "@", "\t", "\r"]);

/**
 * Neutralizes spreadsheet formula injection (CSV/Excel) by prefixing
 * dangerous leading characters with a single quote.
 */
export function sanitizeSpreadsheetCell(value: string): string {
  if (value.length === 0) return value;
  const firstChar = value.charAt(0);
  if (FORMULA_PREFIXES.has(firstChar)) {
    return `'${value}`;
  }
  return value;
}

/**
 * Validates file magic bytes against the declared MIME type.
 * Rejects spoofed extensions and binary executables masquerading as CSV.
 */
export function validateFileSignature(
  bytes: Uint8Array,
  mimeType: string
): boolean {
  if (bytes.length === 0 || bytes.length > MAX_UPLOAD_BYTES) {
    return false;
  }

  if (
    mimeType ===
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    // XLSX files are ZIP archives starting with PK\x03\x04
    return (
      bytes.length >= 4 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      bytes[2] === 0x03 &&
      bytes[3] === 0x04
    );
  }

  if (mimeType === "text/csv") {
    // Reject null bytes in the first 4KB (prevents binary/executable disguise)
    const sampleLen = Math.min(bytes.length, 4096);
    for (let i = 0; i < sampleLen; i++) {
      if (bytes[i] === 0x00) return false;
    }
    return true;
  }

  return false;
}
