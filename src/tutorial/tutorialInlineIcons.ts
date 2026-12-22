/**
 * Icons inside a tutorial text: `{icon:images/<file>.svg}` (an application
 * picture) or `{icon:fa fa-<name>}` stands where the text names the icon, so a
 * step shows the picture instead of describing it. The in-app tutorial draws
 * them, the web help (scripts/build-help.js) too; the plain text of the MCP help
 * names the picture in brackets. Pure: no DOM.
 */

const INLINE_ICON = /\{icon:((?:images\/[\w.-]+\.(?:svg|png))|(?:fa fa-[\w-]+))\}/g;

export type TutorialTextPart = { text: string } | { icon: string };

/** The text and its icons in order. */
export function splitInlineIcons(text: string): TutorialTextPart[] {
  const parts: TutorialTextPart[] = [];
  let at = 0;
  for (const match of text.matchAll(INLINE_ICON)) {
    if (match.index > at) parts.push({ text: text.slice(at, match.index) });
    parts.push({ icon: match[1] });
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

/** The text with each icon named in brackets ("[song-private-version]"). */
export function inlineIconsAsText(text: string): string {
  return text.replace(
    INLINE_ICON,
    (_, icon: string) =>
      `[${icon
        .replace(/^images\//, "")
        .replace(/^fa fa-/, "")
        .replace(/\.\w+$/, "")}]`
  );
}

/** Replaces each icon of `text` with `render(icon)`, the text between by `escape(text)`. */
export function renderInlineIcons(text: string, render: (icon: string) => string, escape: (text: string) => string): string {
  return splitInlineIcons(text)
    .map((part) => ("icon" in part ? render(part.icon) : escape(part.text)))
    .join("");
}
