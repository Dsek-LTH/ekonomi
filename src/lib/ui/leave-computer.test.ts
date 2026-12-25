import { execSync } from "node:child_process";
import { expect, it } from "vitest";
import { isDraftKey } from "./leave-computer";

it.each([
  "draft:u1:expense:e1",
  "utlagg:new-expense:v1",
  "utlagg:new-expense:v1:txn1",
  "stock:stocktake:draft:cafe",
  "stock:delivery:draft:alcohol:receipt",
  "stock:move:draft:cafe",
  "board:withdraw:draft",
])("clears %s", (key) => expect(isDraftKey(key)).toBe(true));

it("leaves what is not a draft", () => {
  expect(isDraftKey("install-hint-dismissed")).toBe(false);
  expect(isDraftKey("theme")).toBe(false);
});

it("knows every key a screen writes a plain draft under", () => {
  const keys = execSync(
    `grep -rhoE '["\`](stock|board|utlagg|expense|invoice)[a-z:-]*:[^"\`]*["\`]' "src/app/(app)" --include=*.ts --include=*.tsx`,
  )
    .toString()
    .split("\n")
    .map((k) => k.slice(1, -1))
    .filter((k) => k.includes("draft") || k.includes("new-expense"));
  expect(keys.length).toBeGreaterThan(4);
  expect(keys.filter((k) => !isDraftKey(k))).toEqual([]);
});
