-- The printed "Er referens" is the buyer's, ours: the scan now reads it into ourReference, and the
-- supplier's own "Vår referens" into yourReference, as Fortnox has them. An invoice whose scan put
-- the printed "Er referens" in yourReference, and is not in Fortnox yet, has it moved where it
-- belongs. A value somebody typed (not in prefilled) stays where it was typed.
UPDATE "SupplierInvoice"
SET "ourReference" = "yourReference",
    "yourReference" = NULL,
    "prefilled" = array_append(array_remove("prefilled", 'yourReference'), 'ourReference')
WHERE 'yourReference' = ANY ("prefilled")
  AND "ourReference" IS NULL
  AND "status" <> 'EXPORTED';
