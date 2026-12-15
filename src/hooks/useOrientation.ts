import { useState, useEffect } from "react";
import { createOrientationResizeTracker, orientationOf, softKeyboardLikely, type Orientation } from "../utils/viewLayout";

export type { Orientation };

export const useOrientation = (): Orientation => {
  const [orientation, setOrientation] = useState<Orientation>(orientationOf(window.innerWidth, window.innerHeight));

  useEffect(() => {
    const track = createOrientationResizeTracker(window.innerWidth);
    const handleResize = () => {
      setOrientation(track(window.innerWidth, window.innerHeight, softKeyboardLikely()));
    };

    window.addEventListener("resize", handleResize);
    window.addEventListener("orientationchange", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("orientationchange", handleResize);
    };
  }, []);

  return orientation;
};
