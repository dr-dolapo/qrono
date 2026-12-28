import { Tooltip } from "@base-ui/react/tooltip";
import type { ReactElement, ReactNode } from "react";

/**
 * A short label shown on hover or focus. The first one waits a moment; while one is open (or
 * just closed), moving to the next shows it straight away (the TipProvider in main.tsx groups them).
 * children: the element it describes, e.g. an icon button. Keep its aria-label.
 */
export function Tip({ label, side = "top", children }: { label: ReactNode; side?: "top" | "bottom" | "left" | "right"; children: ReactElement }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner side={side} sideOffset={8} className="tip-positioner">
          <Tooltip.Popup className="tip">{label}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** Wait once (500ms), then show the rest instantly while moving between them (within 400ms). */
export function TipProvider({ children }: { children: ReactNode }) {
  return (
    <Tooltip.Provider delay={500} timeout={400}>
      {children}
    </Tooltip.Provider>
  );
}
