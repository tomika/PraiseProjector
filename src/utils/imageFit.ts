import type { Settings } from "../types";

/** How a picture of the image library fills the projection (pure). */
export type ImageFit = "touchInner" | "touchOuter" | "stretch";

export const IMAGE_FITS: readonly ImageFit[] = ["touchInner", "touchOuter", "stretch"];

/** A picture's own fit goes before the projection's; whether it stays inside the margins is always up to the projection. */
export function projectedImageFit(projection: Settings["backgroundImageFit"], own: ImageFit | undefined): Settings["backgroundImageFit"] {
  if (!own) return projection;
  return projection.endsWith("Margins") ? `${own}Margins` : own;
}

/**
 * The size a picture is stored with: always the whole picture in its own proportions, as large as the
 * screen needs it with this fit. Cropping, bars or stretching are left to the projection, since a
 * picture changed by them could not be recognized on another device (common/image-fingerprint.ts).
 */
export function storedImageSize(
  image: { width: number; height: number },
  screen: { width: number; height: number },
  fit: ImageFit,
  scalable = false
): { width: number; height: number } {
  const across = screen.width / image.width;
  const down = screen.height / image.height;
  const scale = fit === "touchInner" ? Math.min(across, down) : Math.max(across, down);
  // Enlarging adds nothing, except to a vector image
  const used = scalable ? scale : Math.min(1, scale);
  return { width: Math.max(1, Math.round(image.width * used)), height: Math.max(1, Math.round(image.height * used)) };
}
