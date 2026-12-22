import type { ReactNode } from "react";
import { Icon } from "./Icon";

/** A soft tinted notice: icon, a bold first line, detail, and an optional action on the right. */
export function Notice({
  kind = "info",
  title,
  children,
  action,
  onClose,
}: {
  kind?: "info" | "warn";
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  /** Shows a close button in the corner. */
  onClose?: () => void;
}) {
  return (
    <div className={`notice notice-${kind}`} role="status">
      <Icon name={kind === "warn" ? "warn" : "info"} className="notice-icon" />
      <div className="notice-text">
        <strong>{title}</strong>
        {children && <div>{children}</div>}
      </div>
      {action && <div className="notice-action">{action}</div>}
      {onClose && (
        <button type="button" className="icon-button notice-close" onClick={onClose} aria-label="Close">
          <Icon name="x" size={16} />
        </button>
      )}
    </div>
  );
}
