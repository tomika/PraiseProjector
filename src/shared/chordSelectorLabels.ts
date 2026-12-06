import { translate, type StringKey } from "../localization/LocalizationContext";

/**
 * The chord selector is static HTML (chordpro/chord_selector.ts binds to its ids), so
 * its labels are marked with `data-pp-label` (cell text) or `data-pp-label-aria`
 * (accessible name) string keys and filled in the UI language here.
 */
export function localizeChordSelectorLabels(root: ParentNode, t: (key: StringKey) => string = translate): void {
  root.querySelectorAll<HTMLElement>("[data-pp-label]").forEach((cell) => {
    cell.textContent = t(cell.dataset.ppLabel as StringKey).replace(/ /g, " ");
  });
  root.querySelectorAll<HTMLElement>("[data-pp-label-aria]").forEach((element) => {
    element.setAttribute("aria-label", t(element.dataset.ppLabelAria as StringKey));
  });
}
