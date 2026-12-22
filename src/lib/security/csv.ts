import {
  MAX_COLS,
  MAX_ROWS,
  sanitizeSpreadsheetCell,
} from "./upload";

export interface ParsedCsv {
  headers: string[];
  rows: Record<string, string>[];
}

/**
 * Parses CSV text with strict row/column limits and formula-injection sanitization.
 * Avoids external dependencies to minimize supply-chain surface area.
 */
export function parseSafeCsv(text: string): ParsedCsv {
  const lines = text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0);

  if (lines.length === 0) {
    throw new Error("CSV file is empty");
  }

  if (lines.length - 1 > MAX_ROWS) {
    throw new Error(`CSV exceeds maximum allowed rows (${MAX_ROWS})`);
  }

  const parseLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = "";
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        cells.push(sanitizeSpreadsheetCell(current.trim()));
        current = "";
        if (cells.length >= MAX_COLS) {
          throw new Error(`CSV exceeds maximum allowed columns (${MAX_COLS})`);
        }
      } else {
        current += ch;
      }
    }

    if (inQuotes) {
      throw new Error("Malformed CSV: unclosed quote");
    }

    cells.push(sanitizeSpreadsheetCell(current.trim()));
    if (cells.length > MAX_COLS) {
      throw new Error(`CSV exceeds maximum allowed columns (${MAX_COLS})`);
    }
    return cells;
  };

  const rawHeaders = parseLine(lines[0] ?? "");
  const headers = rawHeaders.map((h) => h.toLowerCase());

  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const values = parseLine(lines[i] ?? "");
    const row: Record<string, string> = {};
    for (let col = 0; col < headers.length; col++) {
      const key = headers[col];
      if (key) {
        row[key] = values[col] ?? "";
      }
    }
    rows.push(row);
  }

  return { headers, rows };
}
