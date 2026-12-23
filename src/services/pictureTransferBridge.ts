// Opens the one window that takes background pictures and messages to another device, from any part
// of the app. <PictureTransferHost> (mounted once in App) renders it and registers itself here.

export interface PictureTransferRequest {
  /** What is ticked when the window opens; everything is offered from everywhere. */
  readonly take: "playlist" | "messages" | "library";
  /** With "library": the images selected there, if any. */
  readonly images?: readonly string[];
}

type Opener = (request: PictureTransferRequest) => Promise<void>;

let opener: Opener | null = null;

export function registerPictureTransferOpener(next: Opener): () => void {
  opener = next;
  return () => {
    if (opener === next) opener = null;
  };
}

/** Resolves when the window has been closed. */
export function openPictureTransfer(request: PictureTransferRequest): Promise<void> {
  return opener?.(request) ?? Promise.resolve();
}
