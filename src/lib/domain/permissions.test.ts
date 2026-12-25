import { describe, expect, it } from "vitest";
import type { Capability, Role } from "@/lib/domain/types";
import { DEFAULT_ROLE_CAPABILITIES } from "@/lib/server/authority-defaults";
import {
  ASSIGNABLE_ROLES,
  CAPABILITIES,
  ROLES,
  canAccessBudget,
  canAccessSettings,
  canAttestAllocation,
  fallsToAdmins,
  canAuditReview,
  canBookkeep,
  canChangeLockedBudget,
  canCommentBudget,
  canEnterStock,
  canLockBudget,
  canMoveBetween,
  canMoveStock,
  canReachStock,
  canUnexport,
  canViewBookkeeping,
  hasAttestRole,
  isAdmin,
} from "./permissions";
import { Capability as CapabilityEnum } from "@/lib/generated/prisma/enums";

// Each case is a policy decision written down. Which roles hold which capability is a table (Inställningar → Roller),
// so `caps("ORDFORANDE")` is what the chair can do on the day the database is created. The attest rule is the part that stayed code.
const defaults = (role: Role): Capability[] =>
  DEFAULT_ROLE_CAPABILITIES.filter((r) => r.role === role).map((r) => r.capability);

describe("the defaults the section starts from", () => {
  it("makes the treasurer and the chair admins, and nobody else", () => {
    expect(isAdmin(defaults("SKATTMASTARE"))).toBe(true);
    expect(isAdmin(defaults("ORDFORANDE"))).toBe(true);
    expect(isAdmin(defaults("VICE_SKATTMASTARE"))).toBe(false);
    expect(isAdmin(defaults("RESULTATANSVARIG"))).toBe(false);
    expect(isAdmin(defaults("ORDINARIE"))).toBe(false);
  });

  it("gives bookkeeping access to the treasury and the chair", () => {
    for (const role of [
      "SKATTMASTARE",
      "ORDFORANDE",
      "VICE_SKATTMASTARE",
      "SKATTFORMAN",
    ] as Role[]) {
      expect(canBookkeep(defaults(role))).toBe(true);
      expect(canViewBookkeeping(defaults(role))).toBe(true);
    }
    expect(canBookkeep(defaults("RESULTATANSVARIG"))).toBe(false);
    expect(canBookkeep(defaults("ORDINARIE"))).toBe(false);
    expect(canViewBookkeeping(defaults("ORDINARIE"))).toBe(false);
  });

  it("lets a revisor read everything and change nothing", () => {
    const revisor = defaults("REVISOR");
    expect(canViewBookkeeping(revisor)).toBe(true);
    expect(canAccessBudget(revisor)).toBe(true);
    // Written out, so a new capability has to be placed on one side of this line.
    const reading: Capability[] = [
      "BOOKKEEPING_VIEW",
      "ATTEST_VIEW",
      "BUDGET_VIEW",
      "ALCOHOL_STOCK_VIEW",
      "CAFE_STOCK_VIEW",
      "AUDIT_REVIEW",
      "MEMBER_SCORE_VIEW",
    ];
    const acting: Capability[] = [
      "ADMIN",
      "SETTINGS",
      "GRANT_ACCESS",
      "BOOKKEEPING",
      "FORTNOX_LOGIN",
      "EXPORT_UNDO",
      "REVIEW_OWN_BOOKING",
      "EXPENSE_DEADLINE_WAIVE",
      "SEND_REMINDERS",
      "ALCOHOL_STOCK_MANAGE",
      "CAFE_STOCK_MANAGE",
      "BOARD_TAB",
      "BUDGET_COMMENT",
      "BUDGET_LOCK",
      "BUDGET_CHANGE_LOCKED",
      "INVOICE_TRIAGE",
    ];
    expect([...reading, ...acting].sort()).toEqual([...CAPABILITIES].sort());
    for (const cap of acting) expect(revisor).not.toContain(cap);
    expect(canBookkeep(revisor)).toBe(false);
    expect(canAuditReview(revisor)).toBe(true);
  });

  it("keeps the treasury out of the revisorer's pass", () => {
    for (const role of [
      "SKATTMASTARE",
      "ORDFORANDE",
      "VICE_SKATTMASTARE",
      "SKATTFORMAN",
    ] as Role[]) {
      expect(canAuditReview(defaults(role))).toBe(false);
    }
  });

  it("keeps the chair out of settings, despite counting as an admin elsewhere", () => {
    expect(isAdmin(defaults("ORDFORANDE"))).toBe(true);
    expect(canAccessSettings(defaults("ORDFORANDE"))).toBe(false);
    expect(canAccessSettings(defaults("SKATTMASTARE"))).toBe(true);
  });

  it("keeps the chair out of unexporting, that is treasury cleanup work", () => {
    expect(canUnexport(defaults("ORDFORANDE"))).toBe(false);
    expect(canUnexport(defaults("SKATTFORMAN"))).toBe(true);
  });

  it("leaves locking a budget, and departing from a locked one, to the treasurer alone", () => {
    expect(canLockBudget(defaults("SKATTMASTARE"))).toBe(true);
    expect(canLockBudget(defaults("ORDFORANDE"))).toBe(false);
    expect(canChangeLockedBudget(defaults("SKATTMASTARE"))).toBe(true);
    expect(canChangeLockedBudget(defaults("ORDFORANDE"))).toBe(false);
  });

  it("lets resultUnit heads comment on a budget without being able to edit it", () => {
    expect(canCommentBudget(defaults("RESULTATANSVARIG"))).toBe(true);
    expect(isAdmin(defaults("RESULTATANSVARIG"))).toBe(false);
    expect(canCommentBudget(defaults("ORDINARIE"))).toBe(false);
  });

  it("shows the attest queue to everyone who could ever attest something", () => {
    for (const role of ["SKATTMASTARE", "ORDFORANDE", "RESULTATANSVARIG"] as Role[]) {
      expect(hasAttestRole(defaults(role))).toBe(true);
    }
    // The skattförman books rather than attests, and the vice attests nothing (Policy för ekonomi), so neither has a queue.
    expect(hasAttestRole(defaults("SKATTFORMAN"))).toBe(false);
    expect(hasAttestRole(defaults("VICE_SKATTMASTARE"))).toBe(false);
    expect(hasAttestRole(defaults("ORDINARIE"))).toBe(false);
  });

  it("leaves the budget open to the whole section", () => {
    // Making `canAccessBudget` a row must not have narrowed it.
    for (const role of ROLES) expect(canAccessBudget(defaults(role))).toBe(true);
  });

  it("leaves somebody able to reach Inställningar", () => {
    // The invariant the feature rests on, enforced on every write in lib/server/capabilities.ts.
    expect(ROLES.some((role) => canAccessSettings(defaults(role)))).toBe(true);
  });

  it("grants nothing the app does not ask about", () => {
    // CAPABILITIES is the list the settings grid draws, so it is the list a default may name.
    for (const { capability } of DEFAULT_ROLE_CAPABILITIES) {
      expect(CAPABILITIES).toContain(capability);
    }
  });
});

describe("the helpers themselves", () => {
  it("read the whole capability set, not the first entry", () => {
    expect(isAdmin(["SETTINGS", "ADMIN"])).toBe(true);
  });

  it("grant nothing to somebody with no capabilities at all", () => {
    // A role the grid says nothing about: it exists but does nothing yet.
    const none: Capability[] = [];
    expect(isAdmin(none)).toBe(false);
    expect(canAccessSettings(none)).toBe(false);
    expect(canBookkeep(none)).toBe(false);
    expect(canViewBookkeeping(none)).toBe(false);
    expect(canAccessBudget(none)).toBe(false);
  });
});

// Moves in a stock with places (docs/stock.md, section 11). Storage is `null`, held by nobody.
describe("moving stock between places", () => {
  const sexmastare = {
    capabilities: [] as Capability[],
    stockPlaceIds: ["sexet"],
    placeStocks: ["cafe" as const],
  };
  const keeper = {
    capabilities: ["CAFE_STOCK_MANAGE"] as Capability[],
    stockPlaceIds: [],
    placeStocks: [],
  };
  const member = { capabilities: [] as Capability[], stockPlaceIds: [], placeStocks: [] };

  it("lets a place's group take from storage to it and bring back from it to anywhere", () => {
    expect(canMoveBetween(sexmastare, "cafe", null, "sexet")).toBe(true);
    expect(canMoveBetween(sexmastare, "cafe", "sexet", null)).toBe(true);
    expect(canMoveBetween(sexmastare, "cafe", "sexet", "kyl-2")).toBe(true);
  });

  it("does not let a group log for a place it does not hold", () => {
    expect(canMoveBetween(sexmastare, "cafe", null, "kyl-1")).toBe(false);
    expect(canMoveBetween(sexmastare, "cafe", "kyl-1", "kyl-2")).toBe(false);
  });

  it("lets the keeper log any move, and nobody else into a stock without places", () => {
    expect(canMoveBetween(keeper, "cafe", "kyl-1", "kyl-2")).toBe(true);
    expect(canMoveStock(member, "cafe")).toBe(false);
    expect(canMoveStock({ ...sexmastare, placeStocks: ["alcohol"] }, "alcohol")).toBe(false);
  });

  it("opens the stock to someone who holds a place in it and nothing else", () => {
    expect(canEnterStock(sexmastare, "cafe")).toBe(true);
    expect(canEnterStock(sexmastare, "alcohol")).toBe(false);
    expect(canEnterStock(member, "cafe")).toBe(false);
  });
});

describe("canAttestAllocation", () => {
  // One allocation on a Sexmästeriet cost centre; each test changes only what it is about.
  const base = {
    actorCapabilities: [] as Capability[],
    actorRoles: ["ORDINARIE"] as Role[],
    actorIsSubmitter: false,
    actorOwnedResultUnits: [] as string[],
    allocationResultUnit: "Sexmästeriet" as string | null,
  };
  const admin = { actorCapabilities: ["ADMIN"] as Capability[] };

  it("never lets anyone attest their own expense, whatever they hold", () => {
    expect(canAttestAllocation({ ...base, ...admin, actorIsSubmitter: true })).toBe(false);
    expect(
      canAttestAllocation({
        ...base,
        actorRoles: ["RESULTATANSVARIG"],
        actorIsSubmitter: true,
        actorOwnedResultUnits: ["Sexmästeriet"],
      }),
    ).toBe(false);
  });

  it("lets an admin attest anything", () => {
    expect(canAttestAllocation({ ...base, ...admin })).toBe(true);
    expect(canAttestAllocation({ ...base, ...admin, allocationResultUnit: null })).toBe(true);
  });

  it("reads admin authority off the capability, not off a role name", () => {
    // Admin comes from the capability, not a role name.
    expect(canAttestAllocation({ ...base, actorRoles: [], ...admin })).toBe(true);
    // A treasurer role alone grants nothing if the grid took ADMIN away.
    expect(canAttestAllocation({ ...base, actorRoles: ["SKATTMASTARE"] })).toBe(false);
  });

  it("gives the vice treasurer no attest authority of their own", () => {
    // Policy för ekonomi names firmatecknare and resultatansvarig only.
    expect(canAttestAllocation({ ...base, actorRoles: ["VICE_SKATTMASTARE"] })).toBe(false);
  });

  it("lets a resultUnit head attest only their own resultUnit's allocations", () => {
    const head = {
      ...base,
      actorRoles: ["RESULTATANSVARIG"] as Role[],
      actorOwnedResultUnits: ["Sexmästeriet"],
    };
    expect(canAttestAllocation(head)).toBe(true);
    expect(canAttestAllocation({ ...head, allocationResultUnit: "Källarmästeriet" })).toBe(false);
    // An unassigned cost centre belongs to no result unit, so it falls to an admin.
    expect(canAttestAllocation({ ...head, allocationResultUnit: null })).toBe(false);
  });

  it("gives an ordinary member no attest authority at all", () => {
    expect(canAttestAllocation(base)).toBe(false);
  });

  it("takes authority from the role, not from a stale ownership row", () => {
    // Someone who answers for a unit on their row but lost the role gets nothing: the roles are what the check reads.
    expect(
      canAttestAllocation({
        ...base,
        actorRoles: ["ORDINARIE"],
        actorOwnedResultUnits: ["Sexmästeriet"],
      }),
    ).toBe(false);
  });
});

describe("fallsToAdmins", () => {
  const owners = [
    { id: "u_ra", resultUnits: ["Sexmästeriet"] },
    { id: "u_ra2", resultUnits: ["Sexmästeriet", "CPU"] },
    { id: "u_solo", resultUnits: ["Infoutskottet"] },
  ];

  it("leaves a unit to its resultatansvarig", () => {
    expect(fallsToAdmins("Infoutskottet", "u_member", owners)).toBe(false);
  });

  it("gives the skattmästare and ordförande a unit's utlägg its only resultatansvarig made", () => {
    expect(fallsToAdmins("Infoutskottet", "u_solo", owners)).toBe(true);
  });

  it("leaves it with the unit when another resultatansvarig answers for it too", () => {
    expect(fallsToAdmins("Sexmästeriet", "u_ra", owners)).toBe(false);
  });

  it("gives them a cost centre in no result unit, or a unit nobody answers for", () => {
    expect(fallsToAdmins(null, "u_member", owners)).toBe(true);
    expect(fallsToAdmins("Medaljkommittén", "u_member", owners)).toBe(true);
  });
});

describe("the vocabulary", () => {
  it("leaves the baseline every member already holds out of the assignable set", () => {
    expect(ASSIGNABLE_ROLES).not.toContain("ORDINARIE");
    expect(ASSIGNABLE_ROLES).toContain("SKATTMASTARE");
  });

  it("draws every capability the database knows in the grid", () => {
    // One missing from CAPABILITIES is a permission nobody can grant.
    expect([...CAPABILITIES].sort()).toEqual(Object.values(CapabilityEnum).sort());
  });
});

// What the stock's pages and routes both ask.
describe("reaching a stock", () => {
  const who = (capabilities: Capability[], placeStocks: ("cafe" | "alcohol")[] = []) => ({
    capabilities,
    stockPlaceIds: [],
    placeStocks,
  });
  const levels = (w: ReturnType<typeof who>, stock: "cafe" | "alcohol") =>
    (["enter", "view", "manage", "move"] as const).filter((l) => canReachStock(w, stock, l));

  it("gives the keeper everything in their own stock and nothing in the other", () => {
    expect(levels(who(["CAFE_STOCK_MANAGE"]), "cafe")).toEqual(["enter", "view", "manage", "move"]);
    expect(levels(who(["CAFE_STOCK_MANAGE"]), "alcohol")).toEqual([]);
  });

  it("lets a reader read, a place holder log moves, and bookkeeping in to book", () => {
    expect(levels(who(["CAFE_STOCK_VIEW"]), "cafe")).toEqual(["enter", "view"]);
    expect(levels(who([], ["cafe"]), "cafe")).toEqual(["enter", "move"]);
    expect(levels(who(["BOOKKEEPING_VIEW"]), "alcohol")).toEqual(["enter"]);
  });
});
