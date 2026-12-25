// The steps of reading a receipt, as the utlägg form shows them while it waits (components/receipt/reading-status.tsx). Some
// are taken in this browser (fetching the file, sending it), the rest on our server (api/receipt-rows, which streams
// them) and in our OCR service (docker/ocr/server.py, /read?progress=1, whose steps are passed on as they come).

export type ReadStep =
  // In the browser.
  | { step: "fetch" }
  | { step: "upload"; sent: number; total: number }
  // On our server.
  | { step: "received"; bytes: number; kind: "pdf" | "image" }
  | { step: "textLayer" }
  | { step: "textLayerFound"; lines: number; words: number; hidden: boolean }
  | { step: "textLayerNone"; lines: number }
  | { step: "prepare" }
  | { step: "prepared"; bytes: number }
  | { step: "ocrSend"; bytes: number }
  // In the OCR service.
  | { step: "ocrDecoded"; width: number; height: number }
  | { step: "ocrPages"; count: number; read: number }
  | { step: "ocrRender"; page: number; of: number }
  | { step: "ocrQueued"; page: number; of: number }
  | { step: "ocrRead"; page: number; of: number }
  | {
      step: "ocrFound";
      page: number;
      of: number;
      boxes: number;
      words: number;
      sure: number | null;
    }
  // The text lies on its side: read again, turned each way.
  | { step: "ocrTurn"; page: number; of: number }
  | { step: "ocrPaper"; page: number; of: number; dropped: number }
  | { step: "ocrLines"; page: number; of: number; lines: number }
  | { step: "ocrDone"; lines: number; words: number }
  | { step: "ocrFailed"; reason: "off" | "notImage" | "down" }
  // Back on our server.
  | { step: "lines"; lines: number; pages: number }
  | { step: "rows" }
  | { step: "rowsFound"; rows: number; sum: number }
  // An invoice's rows getting their moms (lib/domain/invoice-vat.ts), and how much it came to in all, öre.
  | { step: "vat" }
  | { step: "vatAdded"; vat: number }
  | { step: "values" }
  | {
      step: "valuesFound";
      dates: number;
      amounts: number;
      date: string | null;
      amount: number | null;
    }
  // A Systembolaget receipt on a delivery sheet (api/stock/receipt): its lines matched to the stock's products.
  | { step: "products" }
  | { step: "productsMatched"; lines: number; matched: number }
  // A levfaktura (lib/server/invoice-prefill.ts readInvoiceDocument).
  | { step: "secondReading" }
  | { step: "fieldsFound"; fields: number; source: "text" | "ocr" | "none" }
  | { step: "supplierFound"; name: string | null; known: boolean }
  | { step: "done" };

/** A step as it happened: when it began, by the browser's performance.now(). */
export type TimedStep = ReadStep & { at: number };
