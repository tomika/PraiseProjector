/**
 * What the app uses and an Android System WebView that is no longer updated lacks.
 * Imported first by every entry point.
 */

type ParentNodeClass = { prototype: ParentNode & Node };

// Chrome 86
for (const type of [Element, Document, DocumentFragment] as unknown as ParentNodeClass[]) {
  if (typeof type.prototype.replaceChildren === "function") continue;
  Object.defineProperty(type.prototype, "replaceChildren", {
    configurable: true,
    writable: true,
    value: function (this: ParentNode & Node, ...nodes: (Node | string)[]) {
      while (this.lastChild) this.removeChild(this.lastChild);
      this.append(...nodes);
    },
  });
}

function define(name: "at" | "findLast", value: unknown): void {
  if (name in Array.prototype) return;
  Object.defineProperty(Array.prototype, name, { configurable: true, writable: true, value });
}

// Chrome 92
define("at", function (this: unknown[], index: number) {
  const place = Math.trunc(index) || 0;
  return this[place < 0 ? this.length + place : place];
});

// Chrome 97
define("findLast", function (this: unknown[], matches: (item: unknown, index: number, list: unknown[]) => unknown, self?: unknown) {
  for (let index = this.length - 1; index >= 0; index--) {
    if (matches.call(self, this[index], index, this)) return this[index];
  }
  return undefined;
});

export {};
