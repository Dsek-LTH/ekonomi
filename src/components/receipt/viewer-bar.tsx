"use client";

// On a phone the document viewer's tools are one ⋯ menu (receipt-viewer-impl.tsx). A host with a bar of its own (the
// receipt panel) gives it a spot there and the menu items it adds (add a file). Without one the menu floats at the
// viewer's top right. On a wider screen the host's own tools join the viewer's column of tools instead (`tools`).
import { createContext } from "react";

export const ViewerBar = createContext<{
  slot: HTMLElement | null;
  /** MenuItems from the host, after the viewer's own. */
  items?: React.ReactNode;
  /** Buttons from the host for the column of tools, after the viewer's own (add a file). */
  tools?: readonly ViewerTool[];
} | null>(null);

export interface ViewerTool {
  key: string;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}
