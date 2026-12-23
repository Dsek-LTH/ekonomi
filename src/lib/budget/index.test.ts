import { describe, expect, it } from "vitest";

import { budgetInForce, effectiveKind, isResultAccount } from ".";

describe("isResultAccount", () => {
  it("takes the resultaträkning, 3xxx through 8xxx", () => {
    for (const code of ["3010", "4010", "5800", "6071", "7010", "8410"]) {
      expect(isResultAccount(code)).toBe(true);
    }
  });

  it("refuses the balansräkning", () => {
    // 1930 is a bank account: balance accounts are not budgeted.
    expect(isResultAccount("1930")).toBe(false);
    expect(isResultAccount("1510")).toBe(false);
    expect(isResultAccount("2440")).toBe(false);
    expect(isResultAccount("2010")).toBe(false);
  });

  it("refuses what is not an account at all", () => {
    expect(isResultAccount("")).toBe(false);
    expect(isResultAccount("konto")).toBe(false);
    expect(isResultAccount("9999")).toBe(false);
  });

  it("ignores space around the code", () => {
    expect(isResultAccount("  3010 ")).toBe(true);
    expect(isResultAccount(" 1930")).toBe(false);
  });
});

describe("effectiveKind", () => {
  it("puts 3xxx on the income side", () => {
    expect(effectiveKind("3010")).toBe("INCOME");
    expect(effectiveKind("3999")).toBe("INCOME");
  });

  it("puts everything the sheet can hold besides on the cost side", () => {
    expect(effectiveKind("4010")).toBe("COST");
    expect(effectiveKind("5800")).toBe("COST");
    expect(effectiveKind("8410")).toBe("COST");
  });

  it("still answers for a balance account already on a sheet", () => {
    // Total: a sheet saved before the rule must keep rendering.
    expect(effectiveKind("1930")).toBe("COST");
  });

  it("is the code's answer and nothing else's", () => {
    expect(effectiveKind.length).toBe(1);
  });
});

describe("budgetInForce", () => {
  const b = (id: string, adoptedAt: string | null = null) => ({ id, adoptedAt });

  it("takes the one adopted last, wherever it is in the list", () => {
    expect(budgetInForce([b("vtm", "2026-11-27"), b("delta", "2026-10-10")])?.id).toBe("vtm");
    expect(budgetInForce([b("delta", "2026-10-10"), b("vtm", "2026-11-27")])?.id).toBe("vtm");
  });

  it("never takes a draft, however late it was made", () => {
    expect(budgetInForce([b("delta", "2026-10-10"), b("draft")])?.id).toBe("delta");
  });

  it("has nothing for a year with nothing adopted", () => {
    expect(budgetInForce([b("draft")])).toBeUndefined();
    expect(budgetInForce([])).toBeUndefined();
  });

  it("takes the later of two adopted the same day", () => {
    expect(budgetInForce([b("a", "2026-05-01"), b("b", "2026-05-01")])?.id).toBe("b");
  });
});
