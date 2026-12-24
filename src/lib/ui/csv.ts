// CSV as Excel in a Swedish locale opens it, and handing the reader a file made in the browser.

// It expects ";" between fields and "," inside numbers, and needs the BOM to read non-ASCII letters as anything but
// mojibake.
const cell = (v: string | number | null | undefined): string => {
  if (v == null) return "";
  const s = typeof v === "number" ? v.toFixed(2).replace(".", ",") : v;
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Numbers are written with two decimals. A count goes in as text. */
export const toCsv = (rows: readonly (string | number | null)[][]): string =>
  `\uFEFF${rows.map((r) => r.map(cell).join(";")).join("\r\n")}\r\n`;

export function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  // Not at once: Safari reads the address after the click has returned.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const downloadCsv = (filename: string, csv: string) =>
  downloadBlob(filename, new Blob([csv], { type: "text/csv;charset=utf-8" }));
