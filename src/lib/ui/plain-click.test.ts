import { describe, expect, it } from "vitest";
import { isPlainClick } from "./plain-click";

const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

describe("isPlainClick", () => {
  it("is the left button with nothing held", () => {
    expect(isPlainClick(click)).toBe(true);
  });

  it("is not the middle or the right button", () => {
    expect(isPlainClick({ ...click, button: 1 })).toBe(false);
    expect(isPlainClick({ ...click, button: 2 })).toBe(false);
  });

  it.each(["metaKey", "ctrlKey", "shiftKey", "altKey"] as const)(
    "is not a click with %s",
    (key) => {
      expect(isPlainClick({ ...click, [key]: true })).toBe(false);
    },
  );
});
