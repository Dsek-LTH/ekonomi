import { expect, it } from "vitest";
import { isLocalAddress } from "./local-address";

it("accepts this computer's own addresses", () => {
  expect(isLocalAddress("postgresql://u:p@localhost:5432/ekonomi")).toBe(true);
  expect(isLocalAddress("postgresql://u:p@127.0.0.1/ekonomi?schema=public")).toBe(true);
  expect(isLocalAddress("http://[::1]:9000")).toBe(true);
});

it("refuses everything else, and what it cannot read", () => {
  expect(isLocalAddress("postgresql://u:p@db.example.org:5432/ekonomi")).toBe(false);
  expect(isLocalAddress("postgresql://localhost:p@db.example.org/ekonomi")).toBe(false);
  expect(isLocalAddress("postgresql://u:p@localhost.example.org/ekonomi")).toBe(false);
  expect(isLocalAddress("postgresql://u:p@localhost/ekonomi?host=db.example.org")).toBe(false);
  expect(isLocalAddress("not an address")).toBe(false);
  expect(isLocalAddress(undefined)).toBe(false);
});
