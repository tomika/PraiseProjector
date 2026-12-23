import { useEffect, useState } from "react";
import { loadPicture, lookUpPicture, PICTURE_LOOKUPS_CHANGED, type LoadedPicture, type PictureLookup } from "../services/plannedPictures";

export interface PlannedPictureState {
  readonly lookup: PictureLookup;
  /** The picture itself, loaded and ready to draw. */
  readonly picture?: LoadedPicture & {
    readonly image: HTMLImageElement;
    /** A small copy for a list. */
    readonly thumbnail: string;
  };
}

const NONE: ReadonlyMap<string, PlannedPictureState> = new Map();

const THUMBNAIL_WIDTH = 480;

function thumbnailOf(image: HTMLImageElement): string {
  const scale = Math.min(1, THUMBNAIL_WIDTH / image.naturalWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/webp", 0.8);
}

async function readyPicture(id: string): Promise<PlannedPictureState["picture"]> {
  const picture = await loadPicture(id);
  if (!picture) return;
  const image = new Image();
  image.src = picture.dataUrl;
  await image.decode();
  return { ...picture, image, thumbnail: thumbnailOf(image) };
}

/**
 * What the references mean on this device, by reference; one still being looked up is left out.
 * With `load` the pictures found are read too, so that they appear at once when their turn comes.
 */
export function usePlannedPictures(references: readonly string[], load: boolean): ReadonlyMap<string, PlannedPictureState> {
  const key = [...new Set(references)].sort().join(" ");
  const [states, setStates] = useState(NONE);

  useEffect(() => {
    let run = 0;
    const read = () => {
      const current = ++run;
      const wanted = key ? key.split(" ") : [];
      // What is shown now stays until its new state is known
      setStates((states) => (states.size ? new Map([...states].filter(([reference]) => wanted.includes(reference))) : states));
      for (const reference of wanted) {
        void (async () => {
          const lookup = await lookUpPicture(reference);
          const picture = load && lookup.status === "found" ? await readyPicture(lookup.id).catch(() => undefined) : undefined;
          if (current === run) setStates((states) => new Map(states).set(reference, { lookup, picture }));
        })();
      }
    };
    read();
    window.addEventListener(PICTURE_LOOKUPS_CHANGED, read);
    return () => {
      run = -1;
      window.removeEventListener(PICTURE_LOOKUPS_CHANGED, read);
    };
  }, [key, load]);

  return states;
}
