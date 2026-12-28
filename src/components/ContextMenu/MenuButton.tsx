import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBackLayer } from "../../utils/useBackLayer";
import { useMenuViewportFit, type MenuAnchor } from "./menuPlacement";
import { menuKeyTarget } from "./menuKeys";
import "./ContextMenu.css";

export interface MenuButtonItem {
  value: string;
  label: string;
  /** The choice in effect, in a menu that has one. */
  checked?: boolean;
  /** Set apart from the ones before it. */
  separated?: boolean;
}

interface MenuButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onSelect"> {
  items: readonly MenuButtonItem[];
  /** Stands over the items, and names the menu. */
  heading?: string;
  onSelect: (value: string) => void;
}

/** Under the button, or over it where there is no room below. */
function anchorAt(button: HTMLElement): MenuAnchor {
  const { left, right, top, bottom } = button.getBoundingClientRect();
  return { x: left, flipX: right, y: bottom + 2, flipY: top - 2 };
}

/**
 * A button with a menu. Nothing happens before an item is chosen: moving among them, Escape or a press
 * elsewhere choose none (a system list chooses the last one passed when Escape closes it on Windows).
 */
export const MenuButton: React.FC<MenuButtonProps> = ({ items, heading, onSelect, children, ...button }) => {
  const toggle = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  /** Opened by a key: the first item, or the one in effect, is ready to be chosen. */
  const [byKey, setByKey] = useState(false);
  const open = (key: boolean) => {
    if (!toggle.current) return;
    setByKey(key);
    setAnchor(anchorAt(toggle.current));
  };
  const close = (refocus: boolean) => {
    setAnchor(null);
    if (refocus) toggle.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <button
        {...button}
        ref={toggle}
        type="button"
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        // A click made by Enter or Space has no count
        onClick={(event) => (anchor ? close(true) : open(event.detail === 0))}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          open(true);
        }}
      >
        {children}
      </button>
      {anchor && (
        <Menu
          anchor={anchor}
          toggle={toggle}
          items={items}
          heading={heading}
          byKey={byKey}
          onMoved={() => toggle.current && setAnchor(anchorAt(toggle.current))}
          onClose={close}
          onSelect={(value) => {
            // The focus is back first: what opens now returns it there
            close(true);
            onSelect(value);
          }}
        />
      )}
    </>
  );
};

interface MenuProps extends Pick<MenuButtonProps, "items" | "heading" | "onSelect"> {
  anchor: MenuAnchor;
  toggle: React.RefObject<HTMLElement | null>;
  byKey: boolean;
  /** The button may stand elsewhere now. */
  onMoved: () => void;
  onClose: (refocus: boolean) => void;
}

const itemsOf = (menu: HTMLElement) => [...menu.querySelectorAll<HTMLElement>("[data-menu-value]")];

const Menu: React.FC<MenuProps> = ({ anchor, toggle, items, heading, byKey, onMoved, onClose, onSelect }) => {
  const { ref, style } = useMenuViewportFit<HTMLDivElement>(anchor, { maxWidth: 360 });
  useBackLayer(() => onClose(true));
  const latest = useRef({ onMoved, onClose });
  useEffect(() => {
    latest.current = { onMoved, onClose };
  });
  useEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const start = menu.querySelector<HTMLElement>('[aria-checked="true"]') ?? itemsOf(menu).at(0);
    (byKey ? start : menu)?.focus({ preventScroll: true });
    start?.scrollIntoView({ block: "nearest" });
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.contains(target) && !toggle.current?.contains(target)) latest.current.onClose(false);
    };
    const onScroll = (event: Event) => {
      if (event.target !== menu) latest.current.onMoved();
    };
    const onResize = () => latest.current.onMoved();
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [ref, toggle, byKey]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    // The window around the button has keys of its own
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      // Tab goes on from the button
      onClose(true);
      return;
    }
    if (!ref.current || event.ctrlKey || event.metaKey || event.altKey) return;
    const rows = itemsOf(ref.current);
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const next = menuKeyTarget(
      event.key,
      items.map(({ label }) => label),
      at
    );
    if (next === undefined) return;
    event.preventDefault();
    rows[next]?.focus();
  };

  return createPortal(
    <div
      ref={ref}
      className="context-menu menu-button-list"
      style={style}
      role="menu"
      aria-label={heading}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      // Not a press on the window the button is in
      onClick={(event) => event.stopPropagation()}
    >
      {heading && (
        <div className="context-menu-heading" aria-hidden="true">
          {heading}
        </div>
      )}
      {items.map(({ value, label, checked, separated }) => (
        <React.Fragment key={value}>
          {separated && <div className="context-menu-separator" role="separator" />}
          <button
            type="button"
            className="context-menu-item"
            role={checked === undefined ? "menuitem" : "menuitemradio"}
            aria-checked={checked}
            tabIndex={-1}
            data-menu-value={value}
            onClick={() => onSelect(value)}
          >
            {checked !== undefined && <i className={`context-menu-icon fa${checked ? " fa-check" : ""}`} aria-hidden="true" />}
            <span className="context-menu-label">{label}</span>
          </button>
        </React.Fragment>
      ))}
    </div>,
    document.body
  );
};
