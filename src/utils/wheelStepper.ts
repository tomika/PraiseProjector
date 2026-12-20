/** The parts of a wheel event the stepper reads. */
export interface WheelLike {
  deltaY: number;
  /** 0 = pixels, 1 = lines, 2 = pages (WheelEvent.deltaMode). */
  deltaMode: number;
  ctrlKey: boolean;
}

/** One notch of a mouse wheel reports 100 pixel units (3 lines in line mode). */
const UNITS_PER_STEP = 100;
const UNITS_PER_LINE = 34;
const UNITS_PER_PAGE = 300;

/**
 * Turns wheel events into whole steps: one per mouse wheel notch, and one per 100 units
 * collected from a touchpad's many small events. Wheel up gives positive steps. The returned
 * function answers whether it used the event (the caller then prevents the page scroll);
 * Ctrl + wheel is the browser's zoom and is left alone.
 */
export function createWheelStepper(onStep: (steps: number) => void): (event: WheelLike) => boolean {
  let pending = 0;
  return (event) => {
    if (event.ctrlKey || event.deltaY === 0) return false;
    const delta = event.deltaMode === 1 ? event.deltaY * UNITS_PER_LINE : event.deltaMode === 2 ? event.deltaY * UNITS_PER_PAGE : event.deltaY;
    // Turning the wheel back drops what was collected the other way
    if (pending !== 0 && Math.sign(pending) !== Math.sign(delta)) pending = 0;
    pending += delta;
    const whole = Math.trunc(Math.abs(pending) / UNITS_PER_STEP);
    if (whole > 0) {
      const sign = Math.sign(pending);
      pending -= sign * whole * UNITS_PER_STEP;
      onStep(-sign * whole);
    }
    return true;
  };
}
