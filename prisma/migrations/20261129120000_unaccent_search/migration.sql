-- Free-text search ignores accents ("vina" finds "Viña"). See src/lib/server/search.ts.
-- unaccent ships with Postgres and is a trusted extension, so the database owner can create it.
CREATE EXTENSION IF NOT EXISTS unaccent;
