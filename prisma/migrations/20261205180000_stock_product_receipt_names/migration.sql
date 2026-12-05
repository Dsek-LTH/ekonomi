-- Names Systembolaget's receipts print for a product, learnt when a person matches a
-- receipt line to it. A web order's receipt has no article numbers to match on.
ALTER TABLE "StockProduct" ADD COLUMN "receiptNames" TEXT[] DEFAULT ARRAY[]::TEXT[];
