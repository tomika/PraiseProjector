import { normalizePrintData, PRINT_DATA_KEY, resolvePrintRoute, type PrintData, type PrintRoute } from "./printData";

/** Stores the song for the print window to read. False when storage refuses it. */
export function storePrintData(data: PrintData): boolean {
  try {
    window.localStorage.setItem(PRINT_DATA_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function readStoredPrintData(): PrintData | null {
  try {
    const raw = window.localStorage.getItem(PRINT_DATA_KEY);
    return raw ? normalizePrintData(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** Whether this runtime can print, and through which route. `webPrintRoute`: this page's bundle serves `#/print`. */
export function detectPrintRoute(webPrintRoute: boolean): PrintRoute | null {
  if (typeof window === "undefined") return null;
  return resolvePrintRoute({
    electronPrint: typeof window.electronAPI?.print?.openWindow === "function",
    hostDevice: !!window.hostDevice,
    webPrintRoute,
  });
}

/** The print route of the page at `pageUrl` (the web app's own document). */
export function webPrintUrl(pageUrl: string): string {
  const url = new URL(pageUrl, window.location.href);
  url.hash = "/print";
  return url.toString();
}

/**
 * Opens the print window for the song stored with {@link storePrintData}: the
 * Electron window where there is one, else a tab of the web app at `pageUrl`.
 */
export async function openPrintWindow(pageUrl: string = window.location.href): Promise<void> {
  const openWebWindow = () => {
    window.open(webPrintUrl(pageUrl), "_blank", "noopener,noreferrer");
  };
  if (window.electronAPI?.print?.openWindow) {
    try {
      await window.electronAPI.print.openWindow();
      return;
    } catch {
      /* fall back to a browser tab */
    }
  }
  openWebWindow();
}
