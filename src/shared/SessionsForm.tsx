/**
 * SessionsForm — the single, shared session-discovery/host panel used by BOTH the
 * Electron desktop GUI and the client-view (mirrors the <InstructionsEditor>
 * pattern).
 *
 * It owns the presentation: the discovered-session list (each row carries a
 * connect/plug action), the always-visible scan-address picker (an editable combo
 * box), the scan-in-progress indicator and the session feature toggles.
 * Everything data-shaped is injected via props so each host supplies its own
 * wiring:
 *   - `variant` selects the CSS skin ("desktop" base look vs the "cv" reskin
 *     applied through the `.sessions-form--cv` modifier);
 *   - the session list, per-row connect handler and scan-address state are passed
 *     in — the desktop wrapper feeds them from cloudApi/hostDevicePpd, the
 *     client-view wrapper from its ClientApi store.
 *
 * IMPORTANT: this component must stay free of Electron imports so the client-view
 * bundle served by the webserver can include it. Localization is injected via
 * props rather than imported.
 */

import { QRCodeSVG } from "qrcode.react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import "./SessionsForm.css";
import { useBackLayer } from "../utils/useBackLayer";

/** The three discovered-session kinds shown in the type column. */
export type SessionKind = "ppd" | "webclient" | "online";

/** Type-column glyph per kind: nearby PPD broadcast, a LAN web client, the cloud. */
export const KIND_ICON: Record<SessionKind, string> = {
  ppd: "🛜",
  webclient: "💻",
  online: "🌐",
};

/**
 * Classify an online-list entry by its `localUrl`, mirroring the legacy
 * sessionType switch: no localUrl → a cloud (online) session; an nrb://|udp:// URL
 * → a nearby PPD peer; any other (http(s)) URL → a LAN web client.
 */
export function classifyOnlineSession(localUrl?: string): SessionKind {
  if (!localUrl) return "online";
  if (localUrl.startsWith("nrb://") || localUrl.startsWith("udp://")) return "ppd";
  return "webclient";
}

export interface SessionRow {
  id: string;
  name: string;
  kind: SessionKind;
  /** Optional runtime-resolved icon for the type column. Falls back to the legacy glyph. */
  icon?: string;
}

export interface SessionsFormToggle {
  id: string;
  title: string;
  description: string;
  icon: string;
  /** URL encoded into the optional QR flip shown over the icon when enabled. */
  qrUrl?: string | null;
  /** Accessible/display label for the optional QR popup. Defaults to title. */
  qrLabel?: string;
  showText?: boolean;
  /** Whether the represented session feature is switched on. */
  isFeatureEnabled: boolean;
  /** Whether the toggle control itself cannot be used, usually because its backend is unavailable. */
  isControlDisabled?: boolean;
  statusText?: string;
  statusTone?: "progress" | "success" | "error";
  onToggle: (nextFeatureEnabled: boolean) => void;
}

export interface SessionsFormDetails {
  addressLabel: string;
  resetLabel: string;
  address: string;
  addressError: boolean;
  /** Selectable scan addresses ({ value, label }) for the picker dropdown. */
  addressOptions: { value: string; label: string }[];
  /** Placeholder shown in the picker when the typed address isn't one of the options. */
  pickLabel: string;
  onAddressChange: (value: string) => void;
  onResetAddress: () => void;
}

export interface SessionsFormProps {
  /** Selects the CSS skin: desktop base styling or the client-view reskin. */
  variant: "desktop" | "cv";
  /** Controlled dark flag (cv passes its own; desktop derives it from data-theme
   *  so it may leave this unset). */
  isDark?: boolean;
  /** Accessible name for the dialog (no visible title bar is rendered). */
  title: string;
  emptyLabel: string;
  /** Heading of the upper part: the sessions of others to connect to. */
  connectHeading: string;
  /** Heading of the lower part: the ways of sharing the own session. */
  shareHeading: string;

  sessions: SessionRow[];
  /** Per-row connect/attach action (the plug button at the end of each row). */
  onConnect: (id: string) => void;
  /** Accessible label/tooltip for the per-row connect button. */
  connectLabel: string;

  /** Whether a discovery scan is currently in flight (shows the scan indicator). */
  scanning?: boolean;
  /** URL of the radar.svg indicator icon (resolved per host). */
  scanIcon: string;
  /** Tooltip of the scan indicator. */
  scanningLabel: string;
  /** Accessible label/tooltip of the QR popup's copy button. */
  copyUrlLabel: string;

  /** Shown above the list when local discovery is unavailable (e.g. web mode). */
  webModeNotice?: string | null;

  /** Always-visible broadcast-address picker. Omit to hide it (no local transport). */
  details?: SessionsFormDetails;

  /** Session hosting/discovery toggles shown at the end of the form. */
  sessionToggles?: SessionsFormToggle[];

  closeLabel: string;
  onClose: () => void;
}

const headingIconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

const CONNECT_ICON = (
  <svg {...headingIconProps}>
    <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
    <path d="M10 17l5-5-5-5" />
    <path d="M15 12H3" />
  </svg>
);

const SHARE_ICON = (
  <svg {...headingIconProps}>
    <circle cx="18" cy="5" r="3" />
    <circle cx="6" cy="12" r="3" />
    <circle cx="18" cy="19" r="3" />
    <path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" />
  </svg>
);

export function SessionsForm({
  variant,
  isDark = false,
  title,
  emptyLabel,
  connectHeading,
  shareHeading,
  sessions,
  onConnect,
  connectLabel,
  scanning = false,
  scanIcon,
  scanningLabel,
  copyUrlLabel,
  webModeNotice,
  details,
  sessionToggles,
  closeLabel,
  onClose,
}: SessionsFormProps) {
  const cvModifier = variant === "cv" ? " sessions-form--cv" : "";
  const darkClass = isDark ? " dark" : "";
  const [touchRevealedToggleId, setTouchRevealedToggleId] = useState<string | null>(null);
  const [qrPopup, setQrPopup] = useState<{ title: string; url: string } | null>(null);
  useBackLayer(onClose);
  useBackLayer(() => setQrPopup(null), { open: !!qrPopup });
  const [copiedQrUrl, setCopiedQrUrl] = useState<string | null>(null);
  const suppressNextIconClickRef = useRef<string | null>(null);

  // Address-picker dropdown. It is position:fixed (measured from the input) so it
  // escapes the dialog's overflow clipping and can spill outside the dialog. It is
  // as wide as its longest interface (at least the input), moved left as far as
  // needed to stay on the screen.
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (!pickerOpen) return;
    const measure = () => {
      const rect = pickerRef.current?.getBoundingClientRect();
      const list = listRef.current;
      if (!rect || !list) return;
      const margin = 8;
      const viewportWidth = document.documentElement.clientWidth;
      list.style.top = `${rect.bottom + 2}px`;
      list.style.minWidth = `${rect.width}px`;
      list.style.maxWidth = `${viewportWidth - 2 * margin}px`;
      list.style.left = "0px";
      list.style.left = `${Math.max(margin, Math.min(rect.left, viewportWidth - margin - list.offsetWidth))}px`;
    };
    measure();
    const onPointerDown = (event: PointerEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) setPickerOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", measure);
    // Capture phase so scrolling ANY ancestor (the dialog body) re-aligns the list.
    window.addEventListener("scroll", measure, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [pickerOpen, details?.addressOptions]);

  useEffect(() => {
    if (!qrPopup) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setQrPopup(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [qrPopup]);

  const copyQrUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedQrUrl(url);
      window.setTimeout(() => setCopiedQrUrl((current) => (current === url ? null : current)), 1600);
    } catch (error) {
      console.warn("SessionsForm", "Failed to copy QR URL", error);
    }
  };

  return (
    <div className={`sessions-modal-backdrop sessions-form${cvModifier}${darkClass}`} onClick={onClose}>
      <div className="sessions-modal-dialog" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        {/* No title bar: the close button shares its row with the upper part's heading. */}
        <div className="sessions-topbar">
          <h3 className="sessions-section-heading">
            {CONNECT_ICON}
            <span>{connectHeading}</span>
          </h3>
          <button type="button" className="sessions-close" onClick={onClose} title={closeLabel} aria-label={closeLabel}>
            <span aria-hidden="true">&times;</span>
          </button>
        </div>

        <div className="sessions-modal-body">
          {webModeNotice ? (
            <div className="alert alert-info py-2 mb-2 sessions-web-notice" role="alert">
              <small>{webModeNotice}</small>
            </div>
          ) : null}

          <div className="sessions-list-row" data-tutorial-id="sessions-results">
            <div className={`sessions-scan${scanning ? " is-scanning" : ""}`}>
              <img src={scanIcon} alt={scanningLabel} title={scanningLabel} />
            </div>
            <div className="sessions-list-container">
              <table className="table table-hover sessions-table">
                <tbody>
                  {sessions.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="text-muted text-center sessions-empty">
                        {emptyLabel}
                      </td>
                    </tr>
                  ) : (
                    sessions.map((session) => (
                      <tr
                        key={session.id}
                        className="sessions-clickable-row"
                        tabIndex={0}
                        role="button"
                        title={connectLabel}
                        onClick={() => onConnect(session.id)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            onConnect(session.id);
                          }
                        }}
                      >
                        <td className="session-type-icon" title={session.kind}>
                          {session.icon ? <img className="session-kind-image" src={session.icon} alt="" /> : KIND_ICON[session.kind]}
                        </td>
                        <td>{session.name}</td>
                        <td className="session-connect-col">
                          <button
                            type="button"
                            className="sessions-row-connect"
                            onClick={(event) => {
                              event.stopPropagation();
                              onConnect(session.id);
                            }}
                            title={connectLabel}
                            aria-label={connectLabel}
                          >
                            🔌
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {details ? (
            <div className="details-section">
              <div className="sessions-addr-row" data-tutorial-id="sessions-broadcast-address">
                <label htmlFor="broadcast-address" className="sessions-addr-label">
                  {details.addressLabel}
                </label>
                {/* Editable address (free text) with a drop button at its bottom-right
                    that opens a list of interfaces UNDER the input (a native <select>'s
                    list sits beside the field; a <datalist> hides options behind the
                    current value — both rejected for this layout). */}
                <div className="sessions-addr-combo" ref={pickerRef}>
                  <input
                    id="broadcast-address"
                    type="text"
                    className={`sessions-addr-input ${details.addressError ? "is-invalid" : ""}`}
                    value={details.address}
                    onChange={(e) => details.onAddressChange(e.target.value)}
                  />
                  <button
                    type="button"
                    className="sessions-addr-drop"
                    aria-label={details.pickLabel}
                    title={details.pickLabel}
                    disabled={details.addressOptions.length === 0}
                    onClick={() => setPickerOpen((v) => !v)}
                  >
                    <span aria-hidden="true">▾</span>
                  </button>
                  {pickerOpen ? (
                    <ul className="sessions-addr-list" ref={listRef}>
                      {details.addressOptions.map((option) => (
                        <li key={option.value}>
                          <button
                            type="button"
                            className={`sessions-addr-item ${option.value === details.address ? "is-current" : ""}`}
                            onClick={() => {
                              details.onAddressChange(option.value);
                              setPickerOpen(false);
                            }}
                          >
                            {option.label}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                <button className="sessions-reset-addr-btn" type="button" onClick={details.onResetAddress}>
                  {details.resetLabel}
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {sessionToggles && sessionToggles.length > 0 ? (
          <div className="sessions-modal-footer">
            <h3 className="sessions-section-heading sessions-share-heading">
              {SHARE_ICON}
              <span>{shareHeading}</span>
            </h3>
            <div className="session-toggle-grid" role="group" aria-label={shareHeading}>
              {sessionToggles.map((toggle) => {
                const qrUrl = toggle.qrUrl?.trim();
                const canShowQr = toggle.isFeatureEnabled && !toggle.isControlDisabled && !!qrUrl;
                const qrTitle = toggle.qrLabel || toggle.title;
                const isTouchRevealed = canShowQr && touchRevealedToggleId === toggle.id;
                return (
                  <button
                    key={toggle.id}
                    type="button"
                    data-tutorial-id={toggle.id}
                    className={`session-toggle-card${toggle.isFeatureEnabled ? " is-enabled" : ""}${toggle.statusTone === "error" ? " has-error" : ""}`}
                    aria-pressed={toggle.isFeatureEnabled}
                    disabled={toggle.isControlDisabled}
                    onClick={() => toggle.onToggle(!toggle.isFeatureEnabled)}
                  >
                    {toggle.showText === false ? null : (
                      <span className="session-toggle-copy">
                        <span className="session-toggle-title">{toggle.title}</span>
                      </span>
                    )}
                    <span
                      className={`session-toggle-image-wrap${canShowQr ? " has-qr" : ""}${isTouchRevealed ? " is-touch-revealed" : ""}`}
                      title={canShowQr ? qrTitle : undefined}
                      onPointerDown={
                        canShowQr
                          ? (event) => {
                              if (event.pointerType === "mouse") return;
                              event.stopPropagation();
                              if (touchRevealedToggleId !== toggle.id) {
                                setTouchRevealedToggleId(toggle.id);
                                suppressNextIconClickRef.current = toggle.id;
                              }
                            }
                          : undefined
                      }
                      onClick={
                        canShowQr
                          ? (event) => {
                              event.stopPropagation();
                              if (suppressNextIconClickRef.current === toggle.id) {
                                suppressNextIconClickRef.current = null;
                                return;
                              }
                              setQrPopup({ title: qrTitle, url: qrUrl ?? "" });
                            }
                          : undefined
                      }
                    >
                      <span className="session-toggle-flip-inner" aria-hidden="true">
                        <span className="session-toggle-flip-face session-toggle-flip-front">
                          <img src={toggle.icon} alt="" className="session-toggle-image" />
                        </span>
                        {canShowQr ? (
                          <span className="session-toggle-flip-face session-toggle-flip-back">
                            <QRCodeSVG value={qrUrl ?? ""} size={72} level="M" includeMargin={false} />
                          </span>
                        ) : null}
                      </span>
                    </span>
                    {toggle.showText === false ? null : (
                      <span className="session-toggle-copy">
                        <span className="session-toggle-description">{toggle.description}</span>
                        {toggle.statusText ? (
                          <span className={`session-toggle-status is-${toggle.statusTone ?? "progress"}`}>{toggle.statusText}</span>
                        ) : null}
                      </span>
                    )}
                    {toggle.showText === false && toggle.statusText ? (
                      <span className={`session-toggle-status is-compact is-${toggle.statusTone ?? "progress"}`}>{toggle.statusText}</span>
                    ) : null}
                    <span className="session-toggle-state" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
      {qrPopup ? (
        <div
          className="sessions-qr-popup-backdrop"
          role="presentation"
          onClick={(event) => {
            event.stopPropagation();
            setQrPopup(null);
          }}
        >
          <div className="sessions-qr-popup" role="dialog" aria-modal="true" aria-label={qrPopup.title} onClick={(event) => event.stopPropagation()}>
            <div className="sessions-qr-popup-head">
              <div className="sessions-qr-popup-title">{qrPopup.title}</div>
              <button type="button" className="sessions-qr-popup-close" aria-label={closeLabel} title={closeLabel} onClick={() => setQrPopup(null)}>
                <span aria-hidden="true">&times;</span>
              </button>
            </div>
            <div className="sessions-qr-popup-code">
              <QRCodeSVG value={qrPopup.url} size={260} level="M" includeMargin />
            </div>
            <div className="sessions-qr-popup-link-row">
              <a className="sessions-qr-popup-link" href={qrPopup.url} target="_blank" rel="noopener noreferrer" title={qrPopup.url}>
                {qrPopup.url}
              </a>
              <button
                type="button"
                className="sessions-qr-popup-copy"
                aria-label={copyUrlLabel}
                title={copyUrlLabel}
                onClick={() => {
                  void copyQrUrl(qrPopup.url);
                }}
              >
                <span aria-hidden="true">{copiedQrUrl === qrPopup.url ? "✓" : "📋"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default SessionsForm;
