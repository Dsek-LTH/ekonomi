"use client";

// On a phone the document viewer's tools are one ⋯ menu (receipt-viewer-impl.tsx). A host with a bar of its own (the
// receipt panel) gives it a spot there and the menu items it adds (add a file). Without one the menu floats at the
// viewer's top right. On a wider screen the host's own tools join the viewer's bar of tools instead (`tools`).
import { createContext } from "react";

export const ViewerBar = createContext<{
  slot: HTMLElement | null;
  /** MenuItems from the host, after the viewer's own. */
  items?: React.ReactNode;
  /** Buttons from the host for the bar of tools, after the viewer's own (add a file). */
  tools?: readonly ViewerTool[];
  /** The shown document's name, at the start of the bar of tools, which then stand at its end. */
  title?: string;
  /** The host's own button in that bar (Lägg till fler), left out in full screen, where the panel is out of sight. */
  action?: React.ReactNode;
} | null>(null);

export interface ViewerTool {
  key: string;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}
