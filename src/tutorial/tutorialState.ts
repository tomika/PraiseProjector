import type { TutorialBranch, TutorialCursor, TutorialDefinition, TutorialStep } from "./tutorialTypes";

export interface ResolvedTutorialStep {
  primary: TutorialStep;
  step: TutorialStep;
  primaryIndex: number;
  /** Index among the shown step's siblings: the primary's details, a branch's
   *  steps or the parent detail's details. Null for the primary step itself. */
  detailIndex: number | null;
  branch: TutorialBranch | null;
  /** The primary's detail whose own details the shown step belongs to. */
  parentDetail: TutorialStep | null;
  parentDetailIndex: number | null;
}

export function initialTutorialCursor(definition: TutorialDefinition): TutorialCursor | null {
  const first = definition.steps[0];
  return first ? { primaryId: first.id } : null;
}

export function resolveTutorialCursor(definition: TutorialDefinition, cursor: TutorialCursor): ResolvedTutorialStep | null {
  const primaryIndex = definition.steps.findIndex((step) => step.id === cursor.primaryId);
  if (primaryIndex < 0) return null;
  const primary = definition.steps[primaryIndex];
  const base = { primary, primaryIndex, branch: null, parentDetail: null, parentDetailIndex: null };
  if (!cursor.detailId) return { ...base, step: primary, detailIndex: null };

  if (cursor.branchId) {
    const branch = primary.branches?.find((candidate) => candidate.id === cursor.branchId);
    const detailIndex = branch?.steps.findIndex((step) => step.id === cursor.detailId) ?? -1;
    if (!branch || detailIndex < 0) return null;
    return { ...base, step: branch.steps[detailIndex], detailIndex, branch };
  }

  if (cursor.parentDetailId) {
    const parentDetailIndex = primary.details?.findIndex((step) => step.id === cursor.parentDetailId) ?? -1;
    const parentDetail = primary.details?.[parentDetailIndex];
    const detailIndex = parentDetail?.details?.findIndex((step) => step.id === cursor.detailId) ?? -1;
    if (!parentDetail?.details || detailIndex < 0) return null;
    return { ...base, step: parentDetail.details[detailIndex], detailIndex, parentDetail, parentDetailIndex };
  }

  const detailIndex = primary.details?.findIndex((step) => step.id === cursor.detailId) ?? -1;
  if (detailIndex < 0 || !primary.details) return null;
  return { ...base, step: primary.details[detailIndex], detailIndex };
}

/** The steps the shown step is one of (the progress dots), or the primary steps. */
export function siblingTutorialSteps(definition: TutorialDefinition, current: ResolvedTutorialStep): readonly TutorialStep[] {
  if (current.detailIndex === null) return definition.steps;
  return current.branch?.steps ?? current.parentDetail?.details ?? current.primary.details ?? [];
}

/** The Details button's target: the first detail of the primary, or of a detail of it. */
export function firstDetailCursor(step: ResolvedTutorialStep): TutorialCursor | null {
  if (step.detailIndex === null) {
    const first = step.primary.details?.[0];
    return first ? { primaryId: step.primary.id, detailId: first.id } : null;
  }
  if (step.branch || step.parentDetail) return null;
  const first = step.step.details?.[0];
  return first ? { primaryId: step.primary.id, parentDetailId: step.step.id, detailId: first.id } : null;
}

export function firstBranchCursor(step: ResolvedTutorialStep, branchId: string): TutorialCursor | null {
  const branch = step.primary.branches?.find((candidate) => candidate.id === branchId);
  const first = branch?.steps[0];
  return first ? { primaryId: step.primary.id, branchId, detailId: first.id } : null;
}

export function nextTutorialCursor(definition: TutorialDefinition, current: ResolvedTutorialStep): TutorialCursor | null {
  if (current.parentDetail && current.detailIndex !== null && current.parentDetailIndex !== null) {
    const nextSubDetail = current.parentDetail.details?.[current.detailIndex + 1];
    if (nextSubDetail) return { primaryId: current.primary.id, parentDetailId: current.parentDetail.id, detailId: nextSubDetail.id };
    // After a detail's own details the tour goes on with the detail after it.
    const nextDetail = current.primary.details?.[current.parentDetailIndex + 1];
    if (nextDetail) return { primaryId: current.primary.id, detailId: nextDetail.id };
  } else if (current.detailIndex !== null) {
    const detailSteps = current.branch ? current.branch.steps : current.primary.details;
    const nextDetail = detailSteps?.[current.detailIndex + 1];
    if (nextDetail) {
      return { primaryId: current.primary.id, detailId: nextDetail.id, ...(current.branch ? { branchId: current.branch.id } : {}) };
    }
  }

  const nextPrimary = definition.steps[current.primaryIndex + 1];
  return nextPrimary ? { primaryId: nextPrimary.id } : null;
}

export function previousTutorialCursor(definition: TutorialDefinition, current: ResolvedTutorialStep): TutorialCursor | null {
  if (current.parentDetail && current.detailIndex !== null) {
    const previousSubDetail = current.parentDetail.details?.[current.detailIndex - 1];
    return previousSubDetail
      ? { primaryId: current.primary.id, parentDetailId: current.parentDetail.id, detailId: previousSubDetail.id }
      : { primaryId: current.primary.id, detailId: current.parentDetail.id };
  }
  if (current.detailIndex !== null) {
    const detailSteps = current.branch ? current.branch.steps : current.primary.details;
    const previousDetail = detailSteps?.[current.detailIndex - 1];
    return previousDetail
      ? { primaryId: current.primary.id, detailId: previousDetail.id, ...(current.branch ? { branchId: current.branch.id } : {}) }
      : { primaryId: current.primary.id };
  }

  const previousPrimary = definition.steps[current.primaryIndex - 1];
  return previousPrimary ? { primaryId: previousPrimary.id } : null;
}
