-- The pant on a product, kept apart from its price so the form can ask for both. The price
-- column still includes it, so no figure moves. Every existing product starts at zero pant,
-- which reads as "the price you typed was the whole price", as it was.
ALTER TABLE "StockProduct" ADD COLUMN "depositOre" INTEGER NOT NULL DEFAULT 0;
