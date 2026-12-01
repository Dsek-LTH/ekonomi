-- A product's size in one column. unitMl (UNIT) and nominalMl (VOLUME) meant the same thing:
-- what one can or sealed bottle holds. Each product keeps the one its kind was read from, so
-- no figure changes; the other was never read.
ALTER TABLE "StockProduct" ADD COLUMN "volumeMl" INTEGER;

UPDATE "StockProduct"
SET "volumeMl" = CASE WHEN "kind" = 'VOLUME' THEN "nominalMl" ELSE "unitMl" END;

ALTER TABLE "StockProduct" DROP COLUMN "unitMl", DROP COLUMN "nominalMl";

-- The change log names fields as the API does, and the API now has the one.
UPDATE "StockProductChange" SET "field" = 'volumeMl' WHERE "field" IN ('unitMl', 'nominalMl');
