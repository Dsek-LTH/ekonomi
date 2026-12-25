import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

// The error pages are called as plain functions, so the hooks they use answer without a renderer.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: () => {},
}));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

const { default: GlobalError } = await import("./global-error");
const { default: AppError } = await import("./(app)/error");

type Props = { children?: ReactNode; action?: ReactNode; onClick?: () => void };

/** The first element with an onClick, looking through children and EmptyState's action. */
function button(node: ReactNode): ReactElement<Props> | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const found = button(n);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Props>(node)) return null;
  if (node.props.onClick) return node;
  return button(node.props.children) ?? button(node.props.action);
}

// reset only clears the error and draws the same failed answer again. retry also asks the server again.
describe.each([
  { file: "global-error", ErrorPage: GlobalError },
  { file: "(app)/error", ErrorPage: AppError },
])("$file", ({ ErrorPage }) => {
  it("asks the server again when the button is pressed", () => {
    // Both, as Next passes them.
    const props = { error: new Error("database down"), retry: vi.fn(), reset: vi.fn() };
    button(ErrorPage(props))!.props.onClick!();
    expect(props.retry).toHaveBeenCalledOnce();
    expect(props.reset).not.toHaveBeenCalled();
  });
});
