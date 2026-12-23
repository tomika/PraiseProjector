import type { Language } from "../localization/LocalizationContext";
import type { IconType } from "../services/IconService";

export type TutorialView = "full" | "client";
export type TutorialDetailSurface = "sessions" | "message-editor";

export interface TutorialText {
  title: string;
  body: string;
}

export type LocalizedTutorialText = Record<Language, TutorialText>;

export type LocalizedTutorialLabel = Record<Language, string>;

export type HelpIcon = IconType | `images/${string}.${"svg" | "png"}` | `fa fa-${string}` | { label: string };

export type TutorialCommand = "sync-now" | "switch-client" | "switch-full";

export interface TutorialAction {
  id: string;
  label: LocalizedTutorialLabel;
  command: TutorialCommand;
}

export interface TutorialBranch {
  id: string;
  label: LocalizedTutorialLabel;
  steps: readonly TutorialStep[];
}

export interface TutorialStep {
  id: string;
  /** Introductory text can stand alone, without highlighting a control. */
  target: string | readonly string[] | null;
  text: LocalizedTutorialText;
  /** Application icons or visible control symbols shown beside this step in the web help. */
  helpIcons?: readonly HelpIcon[];
  /**
   * When the control can be absent, says why. The tour shows it in place of the
   * generic note if no target is visible. A function names the reason that holds
   * right now, or returns undefined for the generic note.
   */
  unavailable?: LocalizedTutorialLabel | (() => LocalizedTutorialLabel | undefined);
  /** Additional targets that share one tutorial spotlight with the primary target. */
  highlightTargets?: readonly string[];
  /**
   * Brings the application into the state the step needs. A step's preparation
   * also runs for each of its details (and a detail's for its own details);
   * `activeStep` is the step being shown, so an outer step can leave alone what
   * the shown step is about to open.
   */
  prepare?: (activeStep: TutorialStep) => void | TutorialCleanup;
  /** Application surface kept open while visiting this step's details; also on a detail with details of its own. */
  detailSurface?: TutorialDetailSurface;
  /** Further steps behind the Details button: allowed on primary steps and on their details. */
  details?: readonly TutorialStep[];
  branches?: readonly TutorialBranch[];
  actions?: readonly TutorialAction[];
}

export interface TutorialDefinition {
  view: TutorialView;
  version: number;
  steps: readonly TutorialStep[];
  cleanup?: () => void;
}

export interface TutorialCursor {
  primaryId: string;
  detailId?: string;
  branchId?: string;
  /** The primary's detail whose own details `detailId` belongs to. */
  parentDetailId?: string;
}

export interface TutorialProgress {
  version: number;
  cursor: TutorialCursor;
}

export type TutorialCleanup = () => void;
export type TutorialBeforeStartResult = void | false | TutorialCleanup;
