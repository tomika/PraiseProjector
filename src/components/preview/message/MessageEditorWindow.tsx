import React, { useEffect, useRef, useState } from "react";
import "../../DialogChrome.css";
import { useLocalization } from "../../../localization/LocalizationContext";
import { dragDialogFrame, fitDialogFrame, readDialogFrame, type DialogDrag, type DialogFrame } from "../../../utils/dialogFrame";

interface MessageEditorWindowProps {
  titleId: string;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

const STORAGE_KEY = "pp-message-editor-window";
const MINIMUM = { width: 420, height: 380 };
/** Narrower, the dialog shows one pane at a time. */
const TWO_PANES_WIDTH = 860;
/** Lower, the app window has no room to spare around the dialog. */
const ROOMY_HEIGHT = 520;

interface WindowState {
  /** null: the default size, centred. */
  frame: DialogFrame | null;
  maximized: boolean;
}

function readWindowState(): WindowState {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<WindowState> | null;
    return { frame: readDialogFrame(stored?.frame), maximized: stored?.maximized === true };
  } catch {
    return { frame: null, maximized: false };
  }
}

function storeWindowState(state: WindowState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // The size then holds only until the dialog is closed
  }
}

const viewportSize = () => ({ width: window.innerWidth, height: window.innerHeight });

function defaultFrame(viewport: ReturnType<typeof viewportSize>): DialogFrame {
  const width = Math.min(1180, viewport.width - 32);
  const height = Math.min(780, viewport.height - 56);
  return { left: (viewport.width - width) / 2, top: (viewport.height - height) / 2, width, height };
}

/**
 * The message editor's frame, behaving like the Settings dialog: moved by its header, resized around its
 * centre at the lower right corner, or filling the app's window.
 * A small app window it always fills, in a low one without its header. The place and size are kept on this device.
 */
export const MessageEditorWindow: React.FC<MessageEditorWindowProps> = ({ titleId, title, onClose, children }) => {
  const { t } = useLocalization();
  const [state, setState] = useState(readWindowState);
  const [viewport, setViewport] = useState(viewportSize);
  const drag = useRef<{ kind: DialogDrag; x: number; y: number; from: DialogFrame; to?: DialogFrame; pointer: number } | null>(null);

  useEffect(() => {
    const update = () => setViewport(viewportSize());
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const low = viewport.height < ROOMY_HEIGHT;
  const small = viewport.width < TWO_PANES_WIDTH || low;
  const full = small || state.maximized;
  // The stored frame stays as the user left it, for a larger window
  const frame = state.frame ? fitDialogFrame(state.frame, viewport, MINIMUM) : defaultFrame(viewport);

  const change = (next: WindowState) => {
    setState(next);
    storeWindowState(next);
  };
  const toggleMaximized = () => change({ ...state, maximized: !state.maximized });

  const dragHandlers = (kind: DialogDrag) => ({
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (full || drag.current || event.button !== 0 || (event.target as Element).closest("button")) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { kind, x: event.clientX, y: event.clientY, from: frame, pointer: event.pointerId };
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      const current = drag.current;
      if (current?.pointer !== event.pointerId) return;
      const dx = event.clientX - current.x;
      const dy = event.clientY - current.y;
      // A click, also the first of a double-click, moves nothing
      if (!state.frame && dx === 0 && dy === 0) return;
      current.to = dragDialogFrame(current.from, current.kind, dx, dy, viewport, MINIMUM);
      setState({ maximized: false, frame: current.to });
    },
    onLostPointerCapture: (event: React.PointerEvent<HTMLElement>) => {
      const current = drag.current;
      if (current?.pointer !== event.pointerId) return;
      drag.current = null;
      if (current.to) storeWindowState({ maximized: false, frame: current.to });
    },
  });

  return (
    <div
      className="modal-dialog message-editor-dialog"
      data-full={full || undefined}
      data-low={low || undefined}
      data-narrow={(full ? viewport.width : frame.width) < TWO_PANES_WIDTH || undefined}
      style={full ? { left: 0, top: 0, width: "100%", height: "100%" } : frame}
    >
      <div className="modal-content">
        <div
          className="modal-header"
          {...dragHandlers("move")}
          onDoubleClick={(event) => {
            if (!small && !(event.target as Element).closest("button")) toggleMaximized();
          }}
        >
          <h5 className="modal-title" id={titleId}>
            {title}
          </h5>
          <div className="message-window-buttons">
            {!small && (
              <button
                type="button"
                className={`btn-header-maximize${state.maximized ? " active" : ""}`}
                data-tutorial-id="message-window-maximize"
                title={t(state.maximized ? "RestoreWindow" : "MaximizeWindow")}
                aria-label={t(state.maximized ? "RestoreWindow" : "MaximizeWindow")}
                onClick={toggleMaximized}
              >
                <i className={`fa ${state.maximized ? "fa-window-restore" : "fa-window-maximize"}`} />
              </button>
            )}
            <button type="button" className="btn-close" aria-label={t("Close")} onClick={onClose} />
          </div>
        </div>
        {children}
        {!full && <div className="dialog-resize-handle" data-tutorial-id="message-window-resize" {...dragHandlers("resize")} />}
      </div>
    </div>
  );
};
