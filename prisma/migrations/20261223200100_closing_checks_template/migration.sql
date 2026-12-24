-- Three steps the app can answer by itself, added to the template and to the
-- checklists already started for a year that is not over. An older year keeps
-- what it was asked to do. In its own migration because the ClosingCheck values
-- were created in the previous one.
INSERT INTO "ChecklistTemplateItem" ("id", "title", "howTo", "ownerRole", "dueOffsetDays", "check", "sortOrder", "active", "updatedAt")
VALUES
  ('tpl_supplier_invoices', 'Alla leverantörsfakturor är skickade till Fortnox',
   'Fakturor med fakturadatum under året ska vara attesterade, konterade och skickade till Fortnox. Töm också Inkorgen, så att ingen faktura för året ligger kvar där.',
   'SKATTFORMAN', 14, 'SUPPLIER_INVOICES_EXPORTED', 35, true, CURRENT_TIMESTAMP),
  ('tpl_board', 'Styrelsens uttag är fakturerade',
   'Skapa årets fakturor under Styrelseborder, Fakturering, när styrelsen har loggat sina sista uttag. Bokför och skicka dem sedan i Fortnox.',
   'SKATTMASTARE', 14, 'BOARD_INVOICED', 45, true, CURRENT_TIMESTAMP),
  ('tpl_stock_posted', 'Lagren är bokförda till årets sista dag',
   'Bokför varje lager till och med årets sista dag under lagrets flik Bokföring. Gör det efter inventeringen, så att den kommer med.',
   'SKATTMASTARE', 14, 'STOCK_POSTED', 55, true, CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;

INSERT INTO "ChecklistItem" ("id", "financialYear", "templateId", "title", "howTo", "ownerRole", "dueDate", "check", "sortOrder")
SELECT 'chk_' || y."id" || '_' || t."id", y."id", t."id", t."title", t."howTo", t."ownerRole",
       y."toDate"::date + t."dueOffsetDays", t."check", t."sortOrder"
FROM "FortnoxFinancialYear" y
CROSS JOIN "ChecklistTemplateItem" t
WHERE t."id" IN ('tpl_supplier_invoices', 'tpl_board', 'tpl_stock_posted')
  AND y."toDate" >= DATE '2026-12-31'
  AND EXISTS (SELECT 1 FROM "ChecklistItem" i WHERE i."financialYear" = y."id")
ON CONFLICT DO NOTHING;
