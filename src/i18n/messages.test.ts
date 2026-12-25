// The two message files, held to each other and to the app: a key in one language only shows as the key
// itself on screen, and a key whose call site is gone stays for a translator to maintain for nobody.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { MESSAGE_NAMESPACES } from "./request";

type Tree = { [k: string]: string | Tree };

/** The namespace files for one locale, merged the same way request.ts does. */
function loadLocale(locale: string): Tree {
  return Object.fromEntries(
    MESSAGE_NAMESPACES.map((ns) => [
      ns,
      JSON.parse(readFileSync(join(process.cwd(), "messages", locale, `${ns}.json`), "utf8")),
    ]),
  );
}

const en = loadLocale("en");
const sv = loadLocale("sv");

/** Every leaf, as its full dotted path. */
function flatten(node: Tree, prefix = ""): string[] {
  return Object.entries(node).flatMap(([k, v]) => {
    const path = prefix ? `${prefix}.${k}` : k;
    return typeof v === "string" ? [path] : flatten(v, path);
  });
}

const SRC = join(process.cwd(), "src");

/** Every hand-written source file but the tests, read once. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    // Prisma's output is generated and mentions no message key.
    if (e.isDirectory()) return e.name === "generated" ? [] : sources(p);
    return /\.tsx?$/.test(e.name) && !e.name.includes(".test.") ? [readFileSync(p, "utf8")] : [];
  });
}

const CODE = sources(SRC).join("\n");

/** Keys built at the call site, which no textual search can find. Each is a prefix: everything under it is exempt. Keep short. */
const DYNAMIC = [
  // `tCap(`${capability}_hint`)` in admin/roles/roles-client.tsx.
  "common.capability.",
  // `t(`step${n}Title`)` over [1,2,3,4] in dashboard/dashboard-client.tsx.
  "dashboard.firstRun.step",
  // `resultUnit.prefix_${c.kind}` in lib/server/result-units.ts.
  "errors.resultUnit.prefix_",
  // Status and enum names resolved from the value (`common.status.${status}`, `income.status.${status}`,
  // `tEvent(r.action)`, the export-step codes `errors.<domain>.exportStep.<step>`). The enum is their safety net.
  "common.status.",
  "income.status.",
  "expenses.event.",
  // `tEvent(e.type)` over SupplierInvoiceEventType in invoices/invoice-shared.tsx.
  "invoices.event.",
  "errors.expense.exportStep.",
  "errors.income.exportStep.",
];

const dynamic = (key: string) => DYNAMIC.some((p) => key.startsWith(p));

describe("messages", () => {
  const enKeys = flatten(en as Tree);
  const svKeys = flatten(sv as Tree);

  it("has the same keys in both languages", () => {
    expect([...enKeys].sort()).toEqual([...svKeys].sort());
  });

  it("has no key the app never asks for", () => {
    // The leaf is what a call site writes, since `useTranslations("a.b")` splits namespace and leaf. Matched as a
    // quoted string or a template/property fragment. The words so written are collected in one pass, since a search
    // of the whole source for each key takes seconds. A leaf that is not one word is searched for on its own.
    const written = new Set(Array.from(CODE.matchAll(/["'`.](\w+)/g), (m) => m[1]));
    const unused = svKeys.filter((key) => {
      if (dynamic(key)) return false;
      const leaf = key.split(".").pop()!;
      return /^\w+$/.test(leaf) ? !written.has(leaf) : !new RegExp(`["'\`.]${leaf}\\b`).test(CODE);
    });
    expect(unused).toEqual([]);
  });

  it("has a sentence for every refusal a route names", () => {
    // `fail(409, "budget.locked")` and `gate(isAdmin, "auth.adminOnly")`: the code is a key under `errors`.
    const named = Array.from(
      CODE.matchAll(/\b(?:fail\(\s*\d{3}|gate\(\s*\w+),\s*"([\w.]+)"\s*[,)]/g),
      (m) => `errors.${m[1]}`,
    );
    expect(named.length).toBeGreaterThan(200);
    const have = new Set(svKeys);
    expect([...new Set(named)].filter((key) => !have.has(key))).toEqual([]);
  });
});
