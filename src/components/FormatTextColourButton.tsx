/**
 * The Format panel's text colour disc. A click opens the system colour picker for
 * the projection's text colour; a long press or a right click switches whether
 * the projection uses the song's and the instructions' own colours
 * (`projectionUseSongColours`). While it does, the disc has a rainbow rim.
 */

import { useRef } from "react";
import { useTooltips } from "../localization/TooltipContext";
import { useLongPress } from "../client-view/ui/useLongPress";

interface FormatTextColourButtonProps {
  readonly colour: string;
  readonly onColour: (colour: string) => void;
  readonly useSongColours: boolean;
  readonly onUseSongColours: (use: boolean) => void;
}

/** A long press's click comes this long after the press at most; a later one is a new click. */
const SUPPRESS_CLICK_MS = 3000;

export function FormatTextColourButton({ colour, onColour, useSongColours, onUseSongColours }: FormatTextColourButtonProps) {
  const { tt, tl } = useTooltips();
  // Until this time the click that ends a long press must not open the picker.
  const suppressClickUntil = useRef(0);
  // The label's own click opens the picker, so a short press does nothing here.
  const press = useLongPress(
    () => undefined,
    () => {
      suppressClickUntil.current = performance.now() + SUPPRESS_CLICK_MS;
      onUseSongColours(!useSongColours);
    }
  );

  return (
    <label
      className={`btn btn-light font-color-btn${useSongColours ? " song-colours" : ""}`}
      title={tt("format_text_color")}
      data-tutorial-id="format-text-colour"
      {...press}
      onPointerDown={(event) => {
        suppressClickUntil.current = 0;
        press.onPointerDown(event);
      }}
      // A keyboard click (Enter, Space) follows no long press either.
      onKeyDown={() => {
        suppressClickUntil.current = 0;
      }}
      onClick={(event) => {
        if (performance.now() >= suppressClickUntil.current) return;
        suppressClickUntil.current = 0;
        event.preventDefault();
      }}
    >
      <input
        type="color"
        className="font-color-picker-hidden"
        value={colour}
        onChange={(event) => onColour(event.target.value)}
        title={tt("format_text_color")}
        aria-label={tl("format_text_color")}
      />
      <span className="font-color-swatch" style={{ backgroundColor: colour }} />
    </label>
  );
}
