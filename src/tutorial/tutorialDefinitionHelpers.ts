import { shouldUsePagingLayout } from "../utils/viewLayout";
import { readPersistedSettings } from "../services/settingsStore";
import { normalizeOptionsGripTap, optionsGripTapTarget, type BlindStage } from "../shared/optionsGripTap";
import type { LocalizedTutorialLabel, LocalizedTutorialText, TutorialStep } from "./tutorialTypes";

export function tutorialText(huTitle: string, huBody: string, enTitle: string, enBody: string): LocalizedTutorialText {
  return {
    hu: { title: huTitle, body: huBody },
    en: { title: enTitle, body: enBody },
  };
}

export function tutorialLabel(hu: string, en: string): LocalizedTutorialLabel {
  return { hu, en };
}

export function tutorialStep(
  id: string,
  target: TutorialStep["target"],
  text: LocalizedTutorialText,
  options: Pick<
    TutorialStep,
    "helpIcons" | "unavailable" | "highlightTargets" | "prepare" | "detailSurface" | "details" | "branches" | "actions"
  > = {}
): TutorialStep {
  return { id, target, text, ...options };
}

function visibleElement(selector: string): HTMLElement | null {
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).find((element) => element.getClientRects().length > 0) ?? null;
}

export function clickVisible(selector: string): void {
  visibleElement(selector)?.click();
}

export function activateFullPanel(panel: "side" | "editor" | "preview"): void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(".main-paging-buttons button"));
  const index = panel === "side" ? 0 : panel === "editor" ? 1 : 2;
  const button = buttons[index];
  if (button?.getClientRects().length && !button.classList.contains("btn-primary")) button.click();
}

export function closeFullTutorialPopovers(): void {
  if (visibleElement(".sync-dropdown-menu")) clickVisible(".sync-menu-toggle");
}

export function activatePreviewTab(index: number): void {
  const tabs = Array.from(document.querySelectorAll<HTMLAnchorElement>(".projecting-tabs-row .nav-link"));
  const tab = tabs[index];
  if (tab?.getClientRects().length && !tab.classList.contains("active")) tab.click();
}

export function activateEditorTab(index: number): void {
  const id = ["wysiwyg", "meta", "chordpro"][index];
  if (!id) return;
  const tab = visibleElement(`[data-tutorial-id='full-editor-tab-${id}']`);
  if (tab && !tab.classList.contains("active")) tab.click();
}

/** The wide two-pane client layout, where the options panel sits beside the song instead of covering it. */
export function isClientSplitLayout(): boolean {
  return !shouldUsePagingLayout(window.innerWidth, window.innerHeight);
}

export function isClientOptionsOpen(): boolean {
  return !!document.querySelector<HTMLElement>("#options")?.classList.contains("open");
}

export function ensureClientOptions(open: boolean): void {
  const overlay = document.querySelector<HTMLElement>("#options");
  if (!overlay) return;
  const isOpen = overlay.classList.contains("open");
  const strip = overlay.classList.contains("strip");
  if (open ? isOpen : !isOpen && !strip) return;
  // Each click on the pull-down blind's grip advances it at once in the store
  // (rolled up → button rows → whole panel → rolled up; rolled up it may open the
  // whole panel at once, see clientViewOptionsGripTap), so the clicks are counted ahead.
  const grip = visibleElement("[data-tutorial-id='client-options-grip']");
  if (!grip) return;
  const mode = normalizeOptionsGripTap(readPersistedSettings().clientViewOptionsGripTap);
  const wide = isClientSplitLayout();
  let stage: BlindStage = isOpen ? "full" : strip ? "strip" : "closed";
  for (let i = 0; i < 3 && (open ? stage !== "full" : stage !== "closed"); i++) {
    stage = optionsGripTapTarget(stage, mode, wide);
    grip.click();
  }
}

const CLIENT_LIST_MODE_CYCLE_LENGTH = 3;
const LIST_MODE_COMMIT_MAX_IDLE_FRAMES = 8;

export function ensureClientListMode(mode: "database" | "playlist" | "leaderlists"): () => void {
  let frame: number | null = null;
  let cancelled = false;
  let clicksRemaining = CLIENT_LIST_MODE_CYCLE_LENGTH;
  let idleFrames = 0;
  let awaitingChangeFrom: string | null = null;

  const applyMode = () => {
    frame = null;
    if (cancelled) return;
    const current = document.querySelector<HTMLElement>("#options")?.dataset.listMode;
    if (!current || current === mode) return;
    const toggle = visibleElement("#listModeToggle");
    if (!toggle || clicksRemaining <= 0) return;

    // React has not committed the previous click yet. Wait for the DOM state to
    // change instead of clicking the same mode again and overshooting the cycle.
    if (awaitingChangeFrom === current) {
      idleFrames += 1;
      if (idleFrames > LIST_MODE_COMMIT_MAX_IDLE_FRAMES) return;
      frame = requestAnimationFrame(applyMode);
      return;
    }

    idleFrames = 0;
    awaitingChangeFrom = current;
    clicksRemaining -= 1;
    toggle.click();
    frame = requestAnimationFrame(applyMode);
  };

  frame = requestAnimationFrame(applyMode);
  return () => {
    cancelled = true;
    if (frame !== null) cancelAnimationFrame(frame);
  };
}

export function openClientZoomPanel(): void {
  if (visibleElement(".cv-zoom-panel")) return;
  const button = visibleElement(".cv-zoom-btn");
  button?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, view: window }));
}

/** Frames to wait for the zoom panel to mount before unfolding its metadata layout block. */
const META_LAYOUT_UNFOLD_MAX_FRAMES = 30;

/**
 * Opens the zoom panel and unfolds its metadata layout block (the gear on the
 * "Other meta" tile). The block stays open for the following steps, so the
 * controls under it do not move while the tour shows them.
 */
export function openClientMetaLayoutPanel(): () => void {
  openClientZoomPanel();
  let frame: number | null = null;
  let frames = 0;
  const unfold = () => {
    frame = null;
    const gear = visibleElement("[data-tutorial-id='client-zoom-meta-layout-toggle']");
    if (gear) {
      if (gear.getAttribute("aria-expanded") === "false") gear.click();
      return;
    }
    frames += 1;
    if (frames <= META_LAYOUT_UNFOLD_MAX_FRAMES) frame = requestAnimationFrame(unfold);
  };
  unfold();
  return () => {
    if (frame !== null) cancelAnimationFrame(frame);
  };
}

/** The preparations that show the zoom panel's controls, so the display options keep the panel open for them. */
export function preparesClientZoomPanel(prepare: unknown): boolean {
  return prepare === openClientZoomPanel || prepare === openClientMetaLayoutPanel;
}

export function closeClientZoomPanel(): void {
  if (!visibleElement(".cv-zoom-panel")) return;
  const outside = visibleElement("#filterRow") ?? visibleElement("#options");
  if (outside && typeof PointerEvent !== "undefined") {
    outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "mouse" }));
  }
}

/** The open Transpose/Capo picker: the wheel or the drop-down list (Settings → Client view). */
const VALUE_PICKER = "[data-tutorial-id='cv-value-picker']";

export function openClientTutorialValuePicker(): () => void {
  if (!visibleElement(VALUE_PICKER)) clickVisible("#transpose");
  return () => {
    if (!visibleElement(VALUE_PICKER)) return;
    // Follow the picker's normal outside-dismiss path: restore its opening value,
    // run onClose and consume the synthetic closing interaction.
    //
    // CAUTION: this dismissal arms the pickers' armPostCloseEventFence(), a
    // document-level CAPTURE fence that swallows every pointer/mouse/touch/click
    // event for POST_CLOSE_EVENT_FENCE_MS (500 ms) — synthetic .click() calls
    // included. TutorialHost runs this cleanup immediately before the next step's
    // prepare(), so a prepare that clicks (ensureClientOptions, openClientMoreMenu,
    // ensureClientListMode, activatePreviewTab, …) would silently do nothing when
    // it follows this step closely. Harmless today because the steps around
    // `toolbar-picker` share the `toolbar` primary, whose prepare is a no-op with
    // the options panel already closed. If a clicking prepare ever lands next to
    // this step, dismiss the wheel with Escape instead (no fence) rather than
    // adding a delay.
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
  };
}

export function openClientMoreMenu(): void {
  if (!visibleElement(".cv-more-menu")) clickVisible(".cv-more-btn");
}

export function closeClientTutorialPopovers(): void {
  if (visibleElement(".cv-more-menu")) clickVisible(".cv-more-btn");
}
