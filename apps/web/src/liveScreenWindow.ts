import type { MouseEvent } from "react";

/**
 * Opens the live screen in its own window (not a tab), so it can be dragged straight onto the
 * extended display. One window per event: clicking again brings the same window back.
 * Ctrl/Cmd/Shift-click and middle-click keep the browser's own behaviour, and if a popup
 * blocker stops the window, the link opens in a new tab as before.
 */
export function openLiveScreenWindow(e: MouseEvent<HTMLAnchorElement>, eventId: string) {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const width = Math.min(1280, window.screen.availWidth);
  const height = Math.min(800, window.screen.availHeight);
  const left = Math.max(0, Math.round((window.screen.availWidth - width) / 2));
  const top = Math.max(0, Math.round((window.screen.availHeight - height) / 2));
  const opened = window.open(
    e.currentTarget.href,
    `qrono-live-${eventId}`,
    `popup,width=${width},height=${height},left=${left},top=${top}`,
  );
  if (!opened) return; // Blocked: let the link open a tab instead.
  e.preventDefault();
  opened.opener = null;
  opened.focus();
}
