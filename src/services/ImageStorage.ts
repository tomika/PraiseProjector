import localforage from "localforage";
import { imageFingerprints } from "../../common/image-fingerprint";
import { storedImageSize, type ImageFit } from "../utils/imageFit";

/**
 * ImageStorage service - stores imported images in IndexedDB using localForage.
 * Images are stored as base64 data URLs for easy display.
 */

export interface StoredImage {
  id: string;
  name: string;
  dataUrl: string; // base64 data URL
  width: number;
  height: number;
  size: number; // file size in bytes
  mimeType: string;
  dateAdded: number; // timestamp
  /** The picture's own fit on the projection; absent = the projection's (`projectedImageFit`). */
  fit?: ImageFit;
  /** What the picture is recognized by on other devices, once it was needed: read it through `fingerprintsOfImage`. */
  fingerprints?: string[];
}

export interface ImageImportOptions {
  convertToJpeg?: boolean;
  resizeImages?: boolean;
  resolutionWidth?: number;
  resolutionHeight?: number;
  /** Kept beside a resized picture and applied by the projection. */
  fit?: ImageFit;
  quality?: number; // 1-100
  onProgress?: (progress: ImageImportProgress) => void;
}

export interface ImageImportProgress {
  processed: number;
  total: number;
  imported: number;
  failed: number;
  currentFileName?: string;
}

// Configure localForage to use IndexedDB for images
const imageStorage = localforage.createInstance({
  name: "PraiseProjector",
  storeName: "images",
  description: "PraiseProjector background images storage",
});

/**
 * Generate a unique ID for an image
 */
function generateImageId(): string {
  return `img_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
}

/**
 * Convert a File to a base64 data URL
 */
async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function sanitizePositiveInt(value: number | undefined, fallback: number): number {
  const n = Number.isFinite(value) ? Math.round(value as number) : fallback;
  return Math.max(1, n);
}

function clampQualityPercent(value: number | undefined): number {
  if (!Number.isFinite(value)) {
    return 85;
  }
  return Math.max(1, Math.min(100, Math.round(value as number)));
}

function dataUrlSizeInBytes(dataUrl: string): number {
  const parts = dataUrl.split(",");
  if (parts.length < 2) {
    return 0;
  }
  const base64 = parts[1];
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, (base64.length * 3) / 4 - padding);
}

async function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = dataUrl;
  });
}

function fileNameWithoutExtension(name: string): string {
  return name.replace(/\.[^.]+$/, "");
}

function extensionForMimeType(mimeType: string): string {
  switch (mimeType) {
    case "image/jpeg":
      return ".jpg";
    case "image/png":
      return ".png";
    case "image/webp":
      return ".webp";
    default:
      return "";
  }
}

/** The picture as a JPEG and / or in a smaller size; always the whole of it (see `storedImageSize`). */
function convertImage(
  file: File,
  sourceImage: HTMLImageElement,
  { convertToJpeg, resizeTo, quality }: { convertToJpeg: boolean; resizeTo: { width: number; height: number; fit: ImageFit } | null; quality: number }
): { dataUrl: string; width: number; height: number; size: number; mimeType: string; name: string } {
  const { width, height } = resizeTo ? storedImageSize(sourceImage, resizeTo, resizeTo.fit, file.type === "image/svg+xml") : sourceImage;
  const outputMimeType = convertToJpeg ? "image/jpeg" : file.type || "image/png";

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not create canvas context for image conversion");
  }
  if (convertToJpeg) {
    // A JPEG has no transparency
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(sourceImage, 0, 0, width, height);

  const dataUrl = canvas.toDataURL(outputMimeType, convertToJpeg ? quality / 100 : undefined);
  // A format the browser cannot write becomes a PNG
  const mimeType = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? outputMimeType;
  return {
    dataUrl,
    width,
    height,
    size: dataUrlSizeInBytes(dataUrl),
    mimeType,
    name: `${fileNameWithoutExtension(file.name)}${extensionForMimeType(mimeType)}`,
  };
}

/** Large enough for the fingerprint, small enough for the canvas and memory of any device. */
const FINGERPRINT_SIDE = 2048;

function computeFingerprints(image: HTMLImageElement): string[] {
  const { width, height } = storedImageSize(image, { width: FINGERPRINT_SIDE, height: FINGERPRINT_SIDE }, "touchInner");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Could not create canvas context for the fingerprint");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);
  return imageFingerprints(ctx.getImageData(0, 0, width, height));
}

/**
 * Dispatch event to notify components that image storage has changed
 */
export function notifyImagesChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("pp-images-changed"));
  }
}

/**
 * Import an image file into storage
 */
export async function importImage(file: File, options?: ImageImportOptions): Promise<StoredImage> {
  try {
    const convertToJpeg = options?.convertToJpeg === true;
    const resizeImages = options?.resizeImages === true;
    const fit = options?.fit ?? "touchInner";
    const sourceDataUrl = await fileToDataUrl(file);
    const sourceImage = await loadImageFromDataUrl(sourceDataUrl);
    const stored =
      convertToJpeg || resizeImages
        ? convertImage(file, sourceImage, {
            convertToJpeg,
            resizeTo: resizeImages
              ? {
                  width: sanitizePositiveInt(options?.resolutionWidth, 1920),
                  height: sanitizePositiveInt(options?.resolutionHeight, 1080),
                  fit,
                }
              : null,
            quality: clampQualityPercent(options?.quality),
          })
        : {
            dataUrl: sourceDataUrl,
            width: sourceImage.width,
            height: sourceImage.height,
            size: file.size,
            mimeType: file.type,
            name: file.name,
          };

    const image: StoredImage = {
      id: generateImageId(),
      ...stored,
      dateAdded: Date.now(),
      ...(resizeImages && { fit }),
    };

    await imageStorage.setItem(image.id, image);
    console.info("ImageStorage", `Imported image: ${image.name} (${image.id})`);

    notifyImagesChanged();

    return image;
  } catch (error) {
    console.error("ImageStorage", `Failed to import image: ${file.name}`, error);
    throw error;
  }
}

/** Keeps a picture as it is, for an importer of its own that calls `notifyImagesChanged` at the end. Throws when it cannot be shown or stored. */
export async function storeImage(picture: Omit<StoredImage, "id" | "width" | "height">): Promise<StoredImage> {
  const { width, height } = await loadImageFromDataUrl(picture.dataUrl);
  const image: StoredImage = { ...picture, id: generateImageId(), width, height };
  await imageStorage.setItem(image.id, image);
  return image;
}

/**
 * Import multiple image files into storage
 */
export async function importImages(files: FileList | File[], options?: ImageImportOptions): Promise<StoredImage[]> {
  const images: StoredImage[] = [];
  const fileArray = Array.from(files);
  const imageFiles = fileArray.filter((file) => file.type.startsWith("image/"));
  const total = imageFiles.length;
  let processed = 0;
  let imported = 0;
  let failed = 0;

  options?.onProgress?.({ processed, total, imported, failed });

  for (const file of imageFiles) {
    try {
      const image = await importImage(file, options);
      images.push(image);
      imported++;
    } catch (error) {
      failed++;
      console.warn("ImageStorage", `Skipping file: ${file.name}`, error);
    }

    processed++;
    options?.onProgress?.({ processed, total, imported, failed, currentFileName: file.name });
  }

  return images;
}

/**
 * Get all stored images
 */
export async function getAllImages(): Promise<StoredImage[]> {
  try {
    const images: StoredImage[] = [];
    await imageStorage.iterate<StoredImage, void>((value) => {
      images.push(value);
    });
    // Sort by date added (newest first)
    images.sort((a, b) => b.dateAdded - a.dateAdded);
    return images;
  } catch (error) {
    console.error("ImageStorage", "Failed to get all images", error);
    return [];
  }
}

/** What is known of the stored images without the pictures themselves. */
export async function listImages(): Promise<Pick<StoredImage, "id" | "name" | "size" | "mimeType" | "dateAdded">[]> {
  const list: Pick<StoredImage, "id" | "name" | "size" | "mimeType" | "dateAdded">[] = [];
  await imageStorage.iterate<StoredImage, void>(({ id, name, size, mimeType, dateAdded }) => {
    list.push({ id, name, size, mimeType, dateAdded });
  });
  return list.sort((a, b) => b.dateAdded - a.dateAdded);
}

/**
 * Get a single image by ID
 */
export async function getImage(id: string): Promise<StoredImage | null> {
  try {
    return await imageStorage.getItem<StoredImage>(id);
  } catch (error) {
    console.error("ImageStorage", `Failed to get image: ${id}`, error);
    return null;
  }
}

/** `fingerprintsOfImage` for a picture that is not in the library; empty when it cannot be read. */
export async function fingerprintsOfDataUrl(dataUrl: string): Promise<string[]> {
  try {
    return computeFingerprints(await loadImageFromDataUrl(dataUrl));
  } catch (error) {
    console.warn("ImageStorage", "No fingerprint for a picture", error);
    return [];
  }
}

/**
 * What a picture is recognized by on other devices (common/image-fingerprint.ts), the first one to
 * refer to it with. Made when first asked for, then kept with the picture; empty when it cannot be read.
 */
export async function fingerprintsOfImage(image: StoredImage): Promise<string[]> {
  if (image.fingerprints) return image.fingerprints;
  try {
    const fingerprints = computeFingerprints(await loadImageFromDataUrl(image.dataUrl));
    // Read again: the picture may have been changed or deleted meanwhile
    const stored = await imageStorage.getItem<StoredImage>(image.id);
    if (stored) await imageStorage.setItem<StoredImage>(image.id, { ...stored, fingerprints });
    return fingerprints;
  } catch (error) {
    console.warn("ImageStorage", `No fingerprint for the image: ${image.name}`, error);
    return [];
  }
}

/** Gives pictures a fit of their own, or with undefined the projection's again. */
export async function setImagesFit(ids: readonly string[], fit: ImageFit | undefined): Promise<void> {
  try {
    for (const id of ids) {
      const image = await imageStorage.getItem<StoredImage>(id);
      if (!image) continue;
      const { fit: _fit, ...rest } = image;
      await imageStorage.setItem<StoredImage>(id, fit ? { ...rest, fit } : rest);
    }
  } finally {
    notifyImagesChanged();
  }
}

/**
 * Delete an image by ID
 */
export async function deleteImage(id: string): Promise<void> {
  try {
    await imageStorage.removeItem(id);
    console.info("ImageStorage", `Deleted image: ${id}`);
    notifyImagesChanged();
  } catch (error) {
    console.error("ImageStorage", `Failed to delete image: ${id}`, error);
    throw error;
  }
}

/**
 * Delete multiple images by IDs
 */
export async function deleteImages(ids: string[]): Promise<void> {
  for (const id of ids) {
    await deleteImage(id);
  }
}

/**
 * Clear all stored images
 */
export async function clearAllImages(): Promise<void> {
  try {
    await imageStorage.clear();
    console.info("ImageStorage", "Cleared all images");
    notifyImagesChanged();
  } catch (error) {
    console.error("ImageStorage", "Failed to clear all images", error);
    throw error;
  }
}

/**
 * Get the total storage used by images (in bytes)
 */
export async function getStorageUsage(): Promise<number> {
  try {
    let totalSize = 0;
    await imageStorage.iterate<StoredImage, void>((value) => {
      totalSize += value.size;
    });
    return totalSize;
  } catch (error) {
    console.error("ImageStorage", "Failed to calculate storage usage", error);
    return 0;
  }
}

/**
 * Get count of stored images
 */
export async function getImageCount(): Promise<number> {
  try {
    return await imageStorage.length();
  } catch (error) {
    console.error("ImageStorage", "Failed to get image count", error);
    return 0;
  }
}

/**
 * Format bytes to human-readable string
 */
export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

export const imageStorageService = {
  importImage,
  importImages,
  getAllImages,
  getImage,
  fingerprintsOfImage,
  setImagesFit,
  deleteImage,
  deleteImages,
  clearAllImages,
  getStorageUsage,
  getImageCount,
  formatBytes,
};

export default imageStorageService;
