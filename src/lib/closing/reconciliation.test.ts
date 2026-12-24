import { describe, expect, it } from "vitest";
import { reconciliationState } from "./reconciliation";

describe("reconciliationState", () => {
  it("holds only at the balance it was marked at", () => {
    expect(reconciliationState(null, 100)).toBe("open");
    expect(reconciliationState({ balance: 100 }, 100)).toBe("done");
    expect(reconciliationState({ balance: 100 }, 100.5)).toBe("changed");
  });

  it("trusts a mark from before the balance was kept", () => {
    expect(reconciliationState({ balance: null }, 100)).toBe("done");
  });
});
