import { normalizePrintData, PRINT_DATA_KEY, type PrintData } from "./printData";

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

/**
 * The channel on which an open print window follows the song selected in the full
 * view: the full view announces every change, and a print window that opens (or
 * reloads) asks for the current song.
 */
const PRINT_FOLLOW_CHANNEL = "pp-print-follow";
/** Changes within this time (typing in the editor) are announced once. */
const ANNOUNCE_DELAY_MS = 300;

type PrintFollowMessage = { type: "song"; data: PrintData } | { type: "request" };

const openChannel = (): BroadcastChannel | null => {
  try {
    return typeof BroadcastChannel === "function" ? new BroadcastChannel(PRINT_FOLLOW_CHANNEL) : null;
  } catch {
    return null;
  }
};

/**
 * The full view's side: `current` gives the selected song as print data (null:
 * none, nothing is announced). `announce` sends it after a short delay unless it
 * is the one sent last.
 */
export function startPrintSongFeed(current: () => PrintData | null): { announce: () => void; close: () => void } {
  const channel = openChannel();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSent = "";
  const send = (force: boolean) => {
    const data = current();
    if (!channel || !data) return;
    const text = JSON.stringify(data);
    if (!force && text === lastSent) return;
    lastSent = text;
    channel.postMessage({ type: "song", data } satisfies PrintFollowMessage);
  };
  if (channel) {
    channel.onmessage = (event: MessageEvent<PrintFollowMessage>) => {
      if (event.data?.type === "request") send(true);
    };
  }
  return {
    announce: () => {
      if (!channel) return;
      clearTimeout(timer);
      timer = setTimeout(() => send(false), ANNOUNCE_DELAY_MS);
    },
    close: () => {
      clearTimeout(timer);
      channel?.close();
    },
  };
}

/** The print window's side: `onSong` gets every song the full view selects, the current one first. */
export function followSelectedSong(onSong: (data: PrintData) => void): () => void {
  const channel = openChannel();
  if (!channel) return () => undefined;
  channel.onmessage = (event: MessageEvent<PrintFollowMessage>) => {
    if (event.data?.type !== "song") return;
    const data = normalizePrintData(event.data.data);
    if (data) onSong(data);
  };
  channel.postMessage({ type: "request" } satisfies PrintFollowMessage);
  return () => channel.close();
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
